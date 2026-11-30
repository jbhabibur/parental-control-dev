import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";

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
  if (rcode === 3 || rcode === 5) return true; // NXDOMAIN or REFUSED

  const qdCount = buf.readUInt16BE(4);
  const anCount = buf.readUInt16BE(6);
  let offset = 12;

  for (let i = 0; i < qdCount && offset < buf.length; i += 1) {
    const q = parseDnsName(buf, offset);
    offset = q.nextOffset + 4; // QTYPE (2) + QCLASS (2)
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

    // Fallback to RFC 8484 DNS wireformat if server rejects application/dns-json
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
    // Graceful fallback if local/ISP DoH endpoint is unreachable
    return false;
  } finally {
    clearTimeout(timeout);
  }
};

export const normalizeDomain = (rawInput = "") => {
  try {
    let val = String(rawInput || "").trim().toLowerCase();
    if (!val) return "";
    if (!val.startsWith("http://") && !val.startsWith("https://")) {
      val = `https://${val}`;
    }
    const parsed = new URL(val);
    return parsed.hostname.replace(/^www\./, "");
  } catch {
    return String(rawInput || "")
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0]
      .split(":")[0];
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
  const rules = allActiveRules.filter(
    (r) => !r.expiresAt || new Date(r.expiresAt) > now,
  );

  const blockedDomains = rules
    .filter((r) => r.ruleType === "BLOCK")
    .map((r) => r.domain);
  const allowedDomains = rules
    .filter((r) => r.ruleType === "ALLOW")
    .map((r) => r.domain);
  const flaggedDomains = rules
    .filter((r) => r.ruleType === "BLOCK" && r.category === "FLAGGED")
    .map((r) => r.domain);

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

  // Only custom domain rules + PowerDNS are active; keep empty array for client compatibility
  const activeCategoryKeywords = [];

  return {
    config,
    rules,
    blockedDomains,
    allowedDomains,
    flaggedDomains,
    activeCategoryKeywords,
    pendingDomains: pendingWebRequests
      .map((r) => r.packageName)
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
        externalBrowserProtection: Boolean(policy.config?.externalBrowserProtection ?? true),
        blockExternalBrowsers: Boolean(policy.config?.blockExternalBrowsers ?? false),
        blockIncognitoAndDoh: Boolean(policy.config?.blockIncognitoAndDoh ?? true),
        blockVpnsAndProxies: Boolean(policy.config?.blockVpnsAndProxies ?? true),
        dohConfigured: Boolean(policy.config?.dohEndpoint),
        dotConfigured: Boolean(policy.config?.dotHostname),
        blockedDomainsCount: policy.blockedDomains.length,
        allowedDomainsCount: policy.allowedDomains.length,
        pendingRequestsCount: policy.pendingDomains.length,
      };
      io.to(`parent:${childDevice.parentId}`).emit("parent:safe_browsing_updated", parentSummary);
      io.to(`parent_${childDevice.parentId}`).emit("parent:safe_browsing_updated", parentSummary);
    }
  } catch (err) {
    console.warn("[SAFE BROWSING SOCKET WARN]:", err.message);
  }
};

// GET /api/safe-browsing/child-policy/:hardwareId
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

// GET /api/safe-browsing/:deviceId/policy (Parent Auth)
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
    const pendingRequests = await prisma.permissionRequest.findMany({
      where: {
        childDeviceId: device.id,
        type: "WEBSITE_ACCESS",
        status: "PENDING",
      },
      orderBy: { createdAt: "desc" },
    });

    return res.status(200).json({
      success: true,
      data: {
        device,
        ...policy,
        pendingRequests,
      },
    });
  } catch (error) {
    next(error);
  }
};

// PATCH /api/safe-browsing/:deviceId/config (Parent Auth)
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

export const syncBrowsingHistoryForDomain = async (
  dbClient,
  childDeviceId,
  cleanDomain,
  action,
  category = "CUSTOM",
) => {
  if (!cleanDomain) return;
  await dbClient.browsingHistory.updateMany({
    where: {
      childDeviceId,
      OR: [
        { domain: cleanDomain },
        { domain: { endsWith: `.${cleanDomain}` } },
      ],
    },
    data: { action, category },
  });
};

// POST /api/safe-browsing/:deviceId/rules (Parent Auth)
export const upsertWebsiteRule = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const parentId = req.parent?.id || req.user?.id;
    const { domain, ruleType = "BLOCK", category = "CUSTOM", historyId } = req.body;

    const cleanDomain = normalizeDomain(domain);
    if (!cleanDomain || !cleanDomain.includes(".")) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid domain (e.g., example.com).",
      });
    }

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
    });
    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found or unauthorized.",
      });
    }

    const resolvedRuleType = ruleType === "ALLOW" ? "ALLOW" : "BLOCK";

    const rule = await prisma.websiteRule.upsert({
      where: {
        childDeviceId_domain: {
          childDeviceId: device.id,
          domain: cleanDomain,
        },
      },
      update: {
        ruleType: resolvedRuleType,
        category,
        isActive: true,
        expiresAt: null,
      },
      create: {
        childDeviceId: device.id,
        domain: cleanDomain,
        ruleType: resolvedRuleType,
        category,
        isActive: true,
      },
    });

    const nextHistoryAction =
      category === "FLAGGED"
        ? "FLAGGED"
        : resolvedRuleType === "ALLOW"
          ? "ALLOWED"
          : "BLOCKED";

    // Synchronize ALL browsing history entries for this domain & its subdomains
    await syncBrowsingHistoryForDomain(
      prisma,
      device.id,
      cleanDomain,
      nextHistoryAction,
      category,
    );

    if (historyId) {
      await prisma.browsingHistory.updateMany({
        where: { id: String(historyId), childDeviceId: device.id },
        data: { action: nextHistoryAction, category },
      });
    } else if (category === "FLAGGED") {
      const existingFlagged = await prisma.browsingHistory.findFirst({
        where: { childDeviceId: device.id, domain: cleanDomain },
      });
      if (!existingFlagged) {
        await prisma.browsingHistory.create({
          data: {
            childDeviceId: device.id,
            url: `https://${cleanDomain}`,
            domain: cleanDomain,
            title: cleanDomain,
            browserApp: "com.safebrowser",
            action: "FLAGGED",
            category: "FLAGGED",
          },
        });
      }
    }

    await broadcastSafeBrowsingPolicy(req, device);

    return res.status(200).json({
      success: true,
      message: `${cleanDomain} marked as ${rule.ruleType}.`,
      data: rule,
    });
  } catch (error) {
    next(error);
  }
};

// DELETE /api/safe-browsing/:deviceId/rules/:ruleId (Parent Auth)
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

    const existingRule = await prisma.websiteRule.findFirst({
      where: { id: ruleId, childDeviceId: device.id },
    });

    await prisma.websiteRule.deleteMany({
      where: { id: ruleId, childDeviceId: device.id },
    });

    if (existingRule?.domain) {
      await syncBrowsingHistoryForDomain(
        prisma,
        device.id,
        existingRule.domain,
        "ALLOWED",
        "CUSTOM",
      );
    }

    await broadcastSafeBrowsingPolicy(req, device);

    return res.status(200).json({
      success: true,
      message: "Website rule removed and domain unblocked.",
    });
  } catch (error) {
    next(error);
  }
};

// POST /api/safe-browsing/history (Child / SafeBrowser)
export const logBrowsingHistory = async (req, res, next) => {
  try {
    const {
      hardwareId,
      childDeviceId,
      url,
      title,
      browserApp = "com.safebrowser",
      action = "ALLOWED",
      category,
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

    const domain = normalizeDomain(url) || "unknown";
    const resolvedCategory = category || "GENERAL";
    const validAction = ["ALLOWED", "BLOCKED", "FLAGGED"].includes(action)
      ? action
      : "ALLOWED";

    const entry = await prisma.browsingHistory.create({
      data: {
        childDeviceId: child.id,
        url: String(url).slice(0, 1000),
        domain,
        title: title ? String(title).slice(0, 200) : domain,
        browserApp,
        action: validAction,
        category: resolvedCategory,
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

      if (validAction === "BLOCKED" || validAction === "FLAGGED") {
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

// GET /api/safe-browsing/:deviceId/history (Parent Auth)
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
    if (action && ["ALLOWED", "BLOCKED", "FLAGGED"].includes(String(action))) {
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

// POST /api/safe-browsing/dns-check (Child / SafeBrowser PowerDNS + Policy Evaluation)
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

    // ─── BLOCK CHECK MUST RUN FIRST ───
    // A specific block rule must always override a broader allow rule.
    // e.g., if "example.com" is ALLOWED but "bad.example.com" is BLOCKED,
    // the block must win. Check blocked BEFORE allowed.
    const isExplicitlyBlocked = blockedDomains.some(
      (d) => domain === d || domain.endsWith(`.${d}`),
    );
    if (isExplicitlyBlocked) {
      return res.status(200).json({
        success: true,
        allowed: false,
        domain,
        category: "CUSTOM_BLOCK",
        reason: "Blocked by Parent Website Restrictions",
        dnsProvider: config.dnsProvider,
      });
    }

    // ─── ALLOW CHECK AFTER BLOCK ───
    const isExplicitlyAllowed = allowedDomains.some(
      (d) => domain === d || domain.endsWith(`.${d}`),
    );
    if (isExplicitlyAllowed) {
      return res.status(200).json({
        success: true,
        allowed: true,
        domain,
        reason: "Explicitly allowed by Parent",
        dnsProvider: config.dnsProvider,
      });
    }

    // ISP PowerDNS DoH query if dohEndpoint is configured
    if (config.dohEndpoint) {
      const isBlocked = await queryDohBlockStatus(config.dohEndpoint, domain);
      if (isBlocked) {
        console.log(`[DoH] Blocked domain=${domain} endpoint=${config.dohEndpoint}`);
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

// POST /api/safe-browsing/:deviceId/test-dns (Parent Auth)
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

      // Fallback to RFC 8484 DNS wireformat if server rejects application/dns-json
      if (!dohRes.ok && (dohRes.status === 400 || dohRes.status === 415)) {
        // Minimal DNS query for example.com (type A, class IN)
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
