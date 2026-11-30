import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";

export const normalizeDomain = (rawInput = "") => {
  try {
    let val = String(rawInput || "").trim().toLowerCase();
    if (!val) return "";
    if (!val.startsWith("http://") && !val.startsWith("https://")) {
      val = `https://${val}`;
    }
    const parsed = new URL(val);
    return parsed.hostname.replace(/^www\./, "").replace(/\.$/, "");
  } catch {
    return String(rawInput || "")
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0]
      .split(":")[0]
      .replace(/\.$/, "");
  }
};

// Always extract the main/registrable domain so DB rules stay consistent
export const getMainDomain = (rawInput = "") => {
  const host = normalizeDomain(rawInput);
  if (!host) return "";
  const parts = host.split(".").filter(Boolean);
  if (parts.length <= 2) return host;

  const lastTwo = parts.slice(-2).join(".");
  const twoPartTlds = new Set([
    "co.uk",
    "org.uk",
    "gov.uk",
    "ac.uk",
    "com.bd",
    "org.bd",
    "gov.bd",
    "edu.bd",
    "com.au",
    "co.in",
  ]);
  if (twoPartTlds.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join(".");
  }
  return lastTwo;
};

export const isBlockedByParentPolicy = (domain, blockedDomains = []) => {
  const target = normalizeDomain(domain);
  if (!target || !Array.isArray(blockedDomains) || blockedDomains.length === 0) {
    return false;
  }
  const targetMain = getMainDomain(target);

  return blockedDomains.some((rawBlocked) => {
    const blocked = getMainDomain(rawBlocked);
    if (!blocked) return false;
    return (
      target === blocked ||
      target.endsWith(`.${blocked}`) ||
      targetMain === blocked
    );
  });
};

const buildDnsWireQuery = (domain) => {
  const header = Buffer.from("000101000001000000000000", "hex");
  const labelBuffers = [];
  for (const label of String(domain || "").split(".")) {
    if (!label) continue;
    const buf = Buffer.from(label, "utf8");
    if (buf.length > 63) continue;
    labelBuffers.push(Buffer.from([buf.length]), buf);
  }
  const tail = Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01]);
  return Buffer.concat([header, ...labelBuffers, tail]);
};

const parseDnsName = (buf, startOffset) => {
  const labels = [];
  let offset = startOffset;
  let jumped = false;
  let nextOffset = startOffset;
  let steps = 0;

  while (offset < buf.length && steps < 64) {
    steps += 1;
    const len = buf[offset];
    if (len === 0) {
      if (!jumped) nextOffset = offset + 1;
      break;
    }
    if ((len & 0xc0) === 0xc0) {
      if (offset + 1 >= buf.length) break;
      if (!jumped) nextOffset = offset + 2;
      offset = ((len & 0x3f) << 8) | buf[offset + 1];
      jumped = true;
      continue;
    }
    offset += 1;
    if (offset + len > buf.length) break;
    labels.push(buf.subarray(offset, offset + len).toString("utf8"));
    offset += len;
    if (!jumped) nextOffset = offset;
  }

  return { name: labels.join(".").toLowerCase(), nextOffset };
};

const isSinkholeValue = (value = "") => {
  const v = String(value || "").trim().toLowerCase().replace(/\.$/, "");
  if (!v) return false;
  if (v === "0.0.0.0" || v === "127.0.0.1" || v === "::" || v === "::1") {
    return true;
  }
  return (
    /^(?:block|blocked|sinkhole|rpz)\./i.test(v) ||
    /\.(?:block|blocked|sinkhole)\./i.test(v)
  );
};

const isWireDnsBlocked = (buf) => {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  const rcode = buf.readUInt16BE(2) & 0x0f;
  if (rcode === 3 || rcode === 5) return true;

  const qdCount = buf.readUInt16BE(4);
  const anCount = buf.readUInt16BE(6);
  let offset = 12;

  for (let i = 0; i < qdCount && offset < buf.length; i += 1) {
    const q = parseDnsName(buf, offset);
    offset = q.nextOffset + 4;
  }

  for (let i = 0; i < anCount && offset + 10 <= buf.length; i += 1) {
    const nameRes = parseDnsName(buf, offset);
    offset = nameRes.nextOffset;
    if (offset + 10 > buf.length) break;

    const rrType = buf.readUInt16BE(offset);
    const rdLength = buf.readUInt16BE(offset + 8);
    const rdataStart = offset + 10;
    const rdataEnd = rdataStart + rdLength;
    if (rdataEnd > buf.length) break;

    if (rrType === 1 && rdLength === 4) {
      const ip = `${buf[rdataStart]}.${buf[rdataStart + 1]}.${buf[rdataStart + 2]}.${buf[rdataStart + 3]}`;
      if (isSinkholeValue(ip)) return true;
    } else if (rrType === 5) {
      const cname = parseDnsName(buf, rdataStart).name;
      if (isSinkholeValue(cname)) return true;
    } else if (rrType === 28 && rdLength === 16) {
      const isZero = buf.subarray(rdataStart, rdataEnd).every((b) => b === 0);
      if (isZero) return true;
    }

    offset = rdataEnd;
  }

  return false;
};

const queryDohBlockStatus = async (dohEndpoint, domain) => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const dohUrl = `${dohEndpoint}?name=${encodeURIComponent(domain)}&type=A`;
    let dohRes = await fetch(dohUrl, {
      headers: { Accept: "application/dns-json" },
      signal: controller.signal,
    });

    if (dohRes.ok) {
      const contentType = dohRes.headers.get("content-type") || "";
      if (contentType.includes("json")) {
        const dohData = await dohRes.json();
        return (
          dohData?.Status === 3 ||
          dohData?.Status === 5 ||
          (Array.isArray(dohData?.Answer) &&
            dohData.Answer.some((a) => isSinkholeValue(a?.data)))
        );
      }
    }

    if (!dohRes.ok && (dohRes.status === 400 || dohRes.status === 415)) {
      const wireQuery = buildDnsWireQuery(domain);
      dohRes = await fetch(dohEndpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/dns-message",
          Accept: "application/dns-message",
        },
        body: wireQuery,
        signal: controller.signal,
      });
      if (dohRes.ok) {
        const buf = Buffer.from(await dohRes.arrayBuffer());
        return isWireDnsBlocked(buf);
      }
    }

    return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
};

export const buildSafeBrowsingPolicyPayload = async (childDeviceId) => {
  let config = await prisma.safeBrowsingConfig.findUnique({
    where: { childDeviceId },
  });
  if (!config) {
    config = await prisma.safeBrowsingConfig.create({
      data: { childDeviceId },
    });
  }

  const now = new Date();
  const allActiveRules = await prisma.websiteRule.findMany({
    where: { childDeviceId, isActive: true },
    orderBy: { createdAt: "desc" },
  });
  const activeRules = allActiveRules.filter(
    (r) => !r.expiresAt || new Date(r.expiresAt) > now,
  );

  const normalizedRules = activeRules.map((r) => ({
    ...r,
    domain: getMainDomain(r.domain) || normalizeDomain(r.domain),
    ruleType: r.ruleType === "ALLOW" ? "ALLOW" : "BLOCK",
  }));

  const blockedDomains = Array.from(
    new Set(
      normalizedRules
        .filter((r) => r.ruleType === "BLOCK")
        .map((r) => r.domain)
        .filter(Boolean),
    ),
  );

  const allowedDomains = Array.from(
    new Set(
      normalizedRules
        .filter((r) => r.ruleType === "ALLOW")
        .map((r) => r.domain)
        .filter((d) => d && !isBlockedByParentPolicy(d, blockedDomains)),
    ),
  );

  const pendingWebRequests = await prisma.permissionRequest.findMany({
    where: {
      childDeviceId,
      type: "WEBSITE_ACCESS",
      status: "PENDING",
    },
    select: {
      id: true,
      packageName: true,
      appName: true,
      reason: true,
      status: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
  });

  return {
    config,
    rules: normalizedRules,
    blockedDomains,
    allowedDomains,
    activeCategoryKeywords: [],
    pendingDomains: pendingWebRequests
      .map((r) => getMainDomain(r.packageName || r.appName || ""))
      .filter(Boolean),
    pendingRequests: pendingWebRequests,
  };
};

export const broadcastSafeBrowsingPolicy = async (req, childDevice) => {
  try {
    const io = req.app.get("io") || getIO();
    const policy = await buildSafeBrowsingPolicyPayload(childDevice.id);
    const payload = {
      deviceId: childDevice.id,
      hardwareId: childDevice.hardwareId,
      ...policy,
    };

    io.to(`child:${childDevice.hardwareId}`).emit(
      "safe_browsing:policy_updated",
      payload,
    );
    io.to(`child_${childDevice.hardwareId}`).emit(
      "safe_browsing:policy_updated",
      payload,
    );
    io.to(`safebrowser:${childDevice.hardwareId}`).emit(
      "safe_browsing:policy_updated",
      payload,
    );

    if (childDevice.parentId) {
      const parentSummary = {
        deviceId: childDevice.id,
        safeSearchEnabled: Boolean(policy.config?.safeSearchEnabled ?? true),
        externalBrowserProtection: Boolean(
          policy.config?.externalBrowserProtection ?? true,
        ),
        blockExternalBrowsers: Boolean(
          policy.config?.blockExternalBrowsers ?? false,
        ),
        blockIncognitoAndDoh: Boolean(
          policy.config?.blockIncognitoAndDoh ?? true,
        ),
        blockVpnsAndProxies: Boolean(
          policy.config?.blockVpnsAndProxies ?? true,
        ),
        dohConfigured: Boolean(policy.config?.dohEndpoint),
        dotConfigured: Boolean(policy.config?.dotHostname),
        blockedDomainsCount: policy.blockedDomains.length,
        allowedDomainsCount: policy.allowedDomains.length,
        pendingRequestsCount: policy.pendingDomains.length,
      };
      io.to(`parent:${childDevice.parentId}`).emit(
        "parent:safe_browsing_updated",
        parentSummary,
      );
      io.to(`parent_${childDevice.parentId}`).emit(
        "parent:safe_browsing_updated",
        parentSummary,
      );
    }
  } catch (err) {
    console.warn("[SAFE BROWSING SOCKET WARN]:", err.message);
  }
};

export const getChildSafeBrowsingPolicy = async (req, res, next) => {
  try {
    const { hardwareId } = req.params;
    const child = await prisma.childDevice.findUnique({
      where: { hardwareId },
      select: { id: true, hardwareId: true, deviceName: true, parentId: true },
    });

    if (!child) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    const policy = await buildSafeBrowsingPolicyPayload(child.id);
    return res.status(200).json({
      success: true,
      data: {
        deviceId: child.id,
        hardwareId: child.hardwareId,
        deviceName: child.deviceName,
        ...policy,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const getParentSafeBrowsingPolicy = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const parentId = req.parent?.id || req.user?.id;

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
      select: { id: true, hardwareId: true, deviceName: true },
    });
    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found or unauthorized.",
      });
    }

    const policy = await buildSafeBrowsingPolicyPayload(device.id);
    return res.status(200).json({
      success: true,
      data: {
        device,
        ...policy,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const updateSafeBrowsingConfig = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const parentId = req.parent?.id || req.user?.id;

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
    });
    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found or unauthorized.",
      });
    }

    const allowedFields = [
      "safeSearchEnabled",
      "blockAdult",
      "blockGambling",
      "blockMalware",
      "blockPhishing",
      "blockSocialMedia",
      "externalBrowserProtection",
      "blockExternalBrowsers",
      "blockIncognitoAndDoh",
      "blockVpnsAndProxies",
      "dnsProvider",
      "dohEndpoint",
      "dotHostname",
    ];
    const updateData = {};
    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        updateData[field] = req.body[field];
      }
    }

    if (updateData.dohEndpoint !== undefined) {
      const rawDoh = String(updateData.dohEndpoint ?? "").trim();
      if (!rawDoh) {
        updateData.dohEndpoint = null;
      } else {
        try {
          const parsed = new URL(
            /^https?:\/\//i.test(rawDoh) ? rawDoh : `https://${rawDoh}`,
          );
          if (!["http:", "https:"].includes(parsed.protocol)) {
            return res.status(400).json({
              success: false,
              message: "DoH endpoint must use http:// or https://.",
            });
          }
          updateData.dohEndpoint = parsed.toString();
        } catch {
          return res.status(400).json({
            success: false,
            message: "Invalid DoH endpoint URL.",
          });
        }
      }
    }

    if (updateData.dotHostname !== undefined) {
      const rawDot = String(updateData.dotHostname ?? "")
        .trim()
        .replace(/^https?:\/\//i, "")
        .split("/")[0]
        .split(":")[0]
        .trim();
      updateData.dotHostname = rawDot || null;
    }

    const config = await prisma.safeBrowsingConfig.upsert({
      where: { childDeviceId: device.id },
      update: updateData,
      create: {
        childDeviceId: device.id,
        ...updateData,
      },
    });

    await broadcastSafeBrowsingPolicy(req, device);

    return res.status(200).json({
      success: true,
      message: "Safe Browsing configuration updated.",
      data: config,
    });
  } catch (error) {
    next(error);
  }
};

// Always persists MAIN DOMAIN in DB
export const upsertWebsiteRule = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const parentId = req.parent?.id || req.user?.id;
    const { domain, url, ruleType = "BLOCK", historyId } = req.body;

    const mainDomain = getMainDomain(domain || url);
    if (!mainDomain || !mainDomain.includes(".")) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid domain (e.g., example.com).",
      });
    }

    const normalizedRuleType = ruleType === "ALLOW" ? "ALLOW" : "BLOCK";
    const normalizedCategory = "CUSTOM";

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
    });
    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found or unauthorized.",
      });
    }

    const existingRules = await prisma.websiteRule.findMany({
      where: { childDeviceId: device.id },
    });
    const duplicateIds = existingRules
      .filter((r) => {
        const norm = normalizeDomain(r.domain);
        return (
          norm !== mainDomain &&
          (getMainDomain(norm) === mainDomain || norm.endsWith(`.${mainDomain}`))
        );
      })
      .map((r) => r.id);

    if (duplicateIds.length > 0) {
      await prisma.websiteRule.deleteMany({
        where: { id: { in: duplicateIds }, childDeviceId: device.id },
      });
    }

    const rule = await prisma.websiteRule.upsert({
      where: {
        childDeviceId_domain: {
          childDeviceId: device.id,
          domain: mainDomain,
        },
      },
      update: {
        ruleType: normalizedRuleType,
        category: normalizedCategory,
        isActive: true,
      },
      create: {
        childDeviceId: device.id,
        domain: mainDomain,
        ruleType: normalizedRuleType,
        category: normalizedCategory,
        isActive: true,
      },
    });

    const nextHistoryAction =
      normalizedRuleType === "ALLOW" ? "ALLOWED" : "BLOCKED";

    if (historyId) {
      await prisma.browsingHistory.updateMany({
        where: { id: String(historyId), childDeviceId: device.id },
        data: { action: nextHistoryAction, category: normalizedCategory },
      });
    }

    await prisma.browsingHistory.updateMany({
      where: {
        childDeviceId: device.id,
        OR: [
          { domain: mainDomain },
          { domain: { endsWith: `.${mainDomain}` } },
        ],
      },
      data: { action: nextHistoryAction, category: normalizedCategory },
    });

    await broadcastSafeBrowsingPolicy(req, device);

    return res.status(200).json({
      success: true,
      message: `${mainDomain} marked as ${rule.ruleType}.`,
      data: rule,
    });
  } catch (error) {
    next(error);
  }
};

export const deleteWebsiteRule = async (req, res, next) => {
  try {
    const { deviceId, ruleId } = req.params;
    const parentId = req.parent?.id || req.user?.id;

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
    });
    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found or unauthorized.",
      });
    }

    await prisma.websiteRule.deleteMany({
      where: { id: ruleId, childDeviceId: device.id },
    });

    await broadcastSafeBrowsingPolicy(req, device);

    return res.status(200).json({
      success: true,
      message: "Website rule removed.",
    });
  } catch (error) {
    next(error);
  }
};

export const logBrowsingHistory = async (req, res, next) => {
  try {
    const {
      hardwareId,
      childDeviceId,
      url,
      title,
      browserApp = "com.safebrowser",
      action = "ALLOWED",
    } = req.body;

    if (!url || (!hardwareId && !childDeviceId)) {
      return res.status(400).json({
        success: false,
        message: "url and hardwareId (or childDeviceId) are required.",
      });
    }

    const child = await prisma.childDevice.findFirst({
      where: hardwareId ? { hardwareId } : { id: childDeviceId },
      select: { id: true, hardwareId: true, deviceName: true, parentId: true },
    });
    if (!child) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    const domain = getMainDomain(url) || normalizeDomain(url) || "unknown";
    const validAction = action === "BLOCKED" ? "BLOCKED" : "ALLOWED";

    const entry = await prisma.browsingHistory.create({
      data: {
        childDeviceId: child.id,
        url: String(url).slice(0, 1000),
        domain,
        title: title ? String(title).slice(0, 200) : domain,
        browserApp,
        action: validAction,
        category: "CUSTOM",
      },
    });

    try {
      const io = req.app.get("io") || getIO();
      const eventPayload = {
        deviceId: child.id,
        deviceName: child.deviceName,
        entry,
      };
      io.to(`parent:${child.parentId}`).emit(
        "safe_browsing:history_logged",
        eventPayload,
      );
      io.to(`parent_${child.parentId}`).emit(
        "safe_browsing:history_logged",
        eventPayload,
      );

      if (validAction === "BLOCKED") {
        io.to(`parent:${child.parentId}`).emit(
          "safe_browsing:website_alert",
          eventPayload,
        );
        io.to(`parent_${child.parentId}`).emit(
          "safe_browsing:website_alert",
          eventPayload,
        );
      }
    } catch { }

    return res.status(201).json({
      success: true,
      data: entry,
    });
  } catch (error) {
    next(error);
  }
};

export const getBrowsingHistory = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const { action, search, limit = "100" } = req.query;
    const parentId = req.parent?.id || req.user?.id;

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
      select: { id: true, deviceName: true },
    });
    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found or unauthorized.",
      });
    }

    const where = { childDeviceId: device.id };
    if (action && ["ALLOWED", "BLOCKED"].includes(String(action))) {
      where.action = String(action);
    }
    if (search && String(search).trim()) {
      const q = String(search).trim();
      where.OR = [
        { domain: { contains: q, mode: "insensitive" } },
        { url: { contains: q, mode: "insensitive" } },
        { title: { contains: q, mode: "insensitive" } },
      ];
    }

    const history = await prisma.browsingHistory.findMany({
      where,
      orderBy: { visitedAt: "desc" },
      take: Math.min(200, Math.max(10, Number(limit) || 100)),
    });

    return res.status(200).json({
      success: true,
      data: history,
    });
  } catch (error) {
    next(error);
  }
};

// Parent block first -> explicit allow -> DNS last
export const checkDnsAndUrlPolicy = async (req, res, next) => {
  try {
    const { hardwareId, url } = req.body;
    const domain = normalizeDomain(url);
    if (!hardwareId || !domain) {
      return res.status(400).json({
        success: false,
        message: "hardwareId and valid url/domain are required.",
      });
    }

    const child = await prisma.childDevice.findUnique({
      where: { hardwareId },
      select: { id: true },
    });
    if (!child) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    const policy = await buildSafeBrowsingPolicyPayload(child.id);
    const { config, blockedDomains, allowedDomains } = policy;

    if (isBlockedByParentPolicy(domain, blockedDomains)) {
      return res.status(200).json({
        success: true,
        allowed: false,
        domain: getMainDomain(domain) || domain,
        category: "CUSTOM_BLOCK",
        reason: "Blocked by Parent Website Restrictions",
        dnsProvider: config.dnsProvider,
      });
    }

    const isExplicitlyAllowed = allowedDomains.some((d) => {
      const mainD = getMainDomain(d);
      return domain === mainD || domain.endsWith(`.${mainD}`);
    });
    if (isExplicitlyAllowed) {
      return res.status(200).json({
        success: true,
        allowed: true,
        domain,
        reason: "Explicitly allowed by Parent",
        dnsProvider: config.dnsProvider,
      });
    }

    if (config.dohEndpoint) {
      const isBlocked = await queryDohBlockStatus(config.dohEndpoint, domain);
      if (isBlocked) {
        return res.status(200).json({
          success: true,
          allowed: false,
          domain,
          category: "POWERDNS_RPZ",
          reason: "Blocked at DNS layer by ISP PowerDNS",
          dnsProvider: config.dnsProvider,
        });
      }
    }

    return res.status(200).json({
      success: true,
      allowed: true,
      domain,
      category: "GENERAL",
      dnsProvider: config.dnsProvider,
    });
  } catch (error) {
    next(error);
  }
};

export const testPowerDnsConnection = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const { dohEndpoint } = req.body;
    const parentId = req.parent?.id || req.user?.id;

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
      select: { id: true },
    });
    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found.",
      });
    }

    const endpoint = String(dohEndpoint || "").trim();
    if (!endpoint || !/^https?:\/\//i.test(endpoint)) {
      return res.status(400).json({
        success: false,
        message: "Valid DoH endpoint URL (https://...) is required.",
      });
    }

    const startedAt = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const testUrl = `${endpoint}?name=example.com&type=A`;
      let dohRes = await fetch(testUrl, {
        headers: { Accept: "application/dns-json" },
        signal: controller.signal,
      });

      if (!dohRes.ok && (dohRes.status === 400 || dohRes.status === 415)) {
        const wireQuery = Buffer.from(
          "000101000001000000000000076578616d706c6503636f6d0000010001",
          "hex",
        );
        dohRes = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/dns-message",
            Accept: "application/dns-message",
          },
          body: wireQuery,
          signal: controller.signal,
        });
      }

      clearTimeout(timeout);
      const latencyMs = Date.now() - startedAt;

      if (!dohRes.ok) {
        return res.status(200).json({
          success: false,
          connected: false,
          statusCode: dohRes.status,
          latencyMs,
          message: `PowerDNS DoH responded with HTTP ${dohRes.status}`,
        });
      }

      const contentType = dohRes.headers.get("content-type") || "";
      const data = contentType.includes("json")
        ? await dohRes.json().catch(() => null)
        : null;
      return res.status(200).json({
        success: true,
        connected: true,
        latencyMs,
        dnsStatus: data?.Status ?? null,
        message: `Connected to PowerDNS DoH (${latencyMs}ms)`,
      });
    } catch (err) {
      clearTimeout(timeout);
      const causeDetail = err?.cause?.code || err?.cause?.message;
      const fallbackMsg = err?.message || "Could not reach PowerDNS DoH endpoint.";
      return res.status(200).json({
        success: false,
        connected: false,
        message:
          err?.name === "AbortError"
            ? "Connection timed out after 4 seconds."
            : causeDetail && !fallbackMsg.includes(causeDetail)
              ? `${fallbackMsg} (${causeDetail})`
              : fallbackMsg,
      });
    }
  } catch (error) {
    next(error);
  }
};