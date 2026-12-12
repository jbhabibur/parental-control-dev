import crypto from "crypto";
import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";

export const SAFE_BROWSER_UNBOUND_MESSAGE = "install child and bind you parent";

const SINKHOLE_IPS = new Set([
  "0.0.0.0",
  "127.0.0.1",
  "::",
  "::1",
  "14.1.103.98",
]);

const assertChildBoundForSafeBrowser = async ({ hardwareId, childDeviceId } = {}) => {
  const cleanHwId = hardwareId ? String(hardwareId).trim() : "";
  const cleanDeviceId = childDeviceId ? String(childDeviceId).trim() : "";

  if (!cleanHwId && !cleanDeviceId) {
    return {
      ok: false,
      status: 403,
      code: "CHILD_NOT_BOUND",
      message: SAFE_BROWSER_UNBOUND_MESSAGE,
      child: null,
    };
  }

  const child = await prisma.childDevice.findFirst({
    where: cleanHwId ? { hardwareId: cleanHwId } : { id: cleanDeviceId },
    select: {
      id: true,
      hardwareId: true,
      deviceName: true,
      parentId: true,
      isActive: true,
      isBound: true,
      safeBrowserToken: true,
    },
  });

  if (!child || !child.isBound || !child.parentId) {
    return {
      ok: false,
      status: 403,
      code: "CHILD_NOT_BOUND",
      message: SAFE_BROWSER_UNBOUND_MESSAGE,
      child: null,
    };
  }

  const registry = await prisma.deviceRegistry.findUnique({
    where: { hardwareId: child.hardwareId },
    select: { role: true },
  });

  if (!registry || registry.role !== "CHILD") {
    return {
      ok: false,
      status: 403,
      code: "INVALID_DEVICE_ROLE",
      message: SAFE_BROWSER_UNBOUND_MESSAGE,
      child: null,
    };
  }

  return {
    ok: true,
    child,
  };
};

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

// Always extract main/registrable domain (e.g., m.youtube.com -> youtube.com)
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

// Matches exact domain, subdomain, or same main domain against parent rules
export const matchDomainAgainstRules = (domain, ruleDomains = []) => {
  const target = normalizeDomain(domain);
  if (!target || !Array.isArray(ruleDomains) || ruleDomains.length === 0) {
    return false;
  }
  const targetMain = getMainDomain(target);

  return ruleDomains.some((rawRule) => {
    const ruleMain = getMainDomain(rawRule);
    if (!ruleMain) return false;
    return (
      target === ruleMain ||
      target.endsWith(`.${ruleMain}`) ||
      targetMain === ruleMain
    );
  });
};

export const syncBrowsingHistoryForDomain = async (
  txOrPrisma,
  childDeviceId,
  domain,
  action,
  category = "CUSTOM",
) => {
  const mainDomain = getMainDomain(domain) || normalizeDomain(domain);
  if (!mainDomain) return;
  await txOrPrisma.browsingHistory.updateMany({
    where: {
      childDeviceId,
      OR: [
        { domain: mainDomain },
        { domain: { endsWith: `.${mainDomain}` } },
      ],
    },
    data: { action, category },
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
  if (SINKHOLE_IPS.has(v)) {
    return true;
  }
  return (
    v === "block.circlenetworkbd.net" ||
    (v.endsWith(".circlenetworkbd.net") && v.startsWith("block")) ||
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
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    // 1. Primary: RFC 8484 DNS wireformat POST
    const wireQuery = buildDnsWireQuery(domain);
    const wireRes = await fetch(dohEndpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/dns-message",
        Accept: "application/dns-message",
      },
      body: wireQuery,
      signal: controller.signal,
    });

    if (wireRes.ok) {
      const buf = Buffer.from(await wireRes.arrayBuffer());
      return isWireDnsBlocked(buf);
    }

    // 2. Fallback: DNS JSON GET
    const dohUrl = `${dohEndpoint}?name=${encodeURIComponent(domain)}&type=A`;
    const jsonRes = await fetch(dohUrl, {
      headers: { Accept: "application/dns-json" },
      signal: controller.signal,
    });

    if (jsonRes.ok) {
      const contentType = jsonRes.headers.get("content-type") || "";
      if (contentType.includes("json")) {
        const dohData = await jsonRes.json();
        return (
          dohData?.Status === 3 ||
          dohData?.Status === 5 ||
          (Array.isArray(dohData?.Answer) &&
            dohData.Answer.some((a) => isSinkholeValue(a?.data)))
        );
      }
    }

    return false;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
};

// Single source of truth for policy state; no default/hardcoded blocked domains
export const buildSafeBrowsingPolicyPayload = async (childDeviceId) => {
  let config = await prisma.safeBrowsingConfig.findUnique({
    where: { childDeviceId },
  });
  if (!config) {
    config = await prisma.safeBrowsingConfig.create({
      data: { childDeviceId },
    });
  }

  console.log("[DEBUG][SAFE_BROWSING][DB_CONFIG]", {
    childDeviceId,
    configId: config.id,
    dnsProvider: config.dnsProvider,
    dohEndpoint: config.dohEndpoint,
    dotHostname: config.dotHostname,
    updatedAt: config.updatedAt,
  });

  const now = new Date();
  const allActiveRules = await prisma.websiteRule.findMany({
    where: { childDeviceId, isActive: true },
    orderBy: { createdAt: "desc" },
  });
  const activeRules = allActiveRules.filter(
    (r) => !r.expiresAt || new Date(r.expiresAt) > now,
  );

  // Deduplicate by main domain; latest active rule wins if both exist
  const ruleByMainDomain = new Map();
  for (const r of activeRules) {
    const mainDomain = getMainDomain(r.domain) || normalizeDomain(r.domain);
    if (!mainDomain) continue;
    if (!ruleByMainDomain.has(mainDomain)) {
      ruleByMainDomain.set(mainDomain, {
        ...r,
        domain: mainDomain,
        ruleType: r.ruleType === "ALLOW" ? "ALLOW" : "BLOCK",
        category: "CUSTOM",
      });
    }
  }

  const rules = Array.from(ruleByMainDomain.values());
  const blockedDomains = rules
    .filter((r) => r.ruleType === "BLOCK")
    .map((r) => r.domain);
  const allowedDomains = rules
    .filter((r) => r.ruleType === "ALLOW")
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

  return {
    config,
    rules,
    blockedDomains,
    allowedDomains,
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

// Helper to emit a newly created website access request to Parent in real time
export const emitWebsiteAccessRequest = async (req, childDevice, requestRecord) => {
  try {
    const io = req.app.get("io") || getIO();
    if (!childDevice?.parentId || !requestRecord) return;

    const payload = {
      deviceId: childDevice.id,
      hardwareId: childDevice.hardwareId,
      device: {
        id: childDevice.id,
        hardwareId: childDevice.hardwareId,
        deviceName: childDevice.deviceName,
      },
      request: requestRecord,
    };

    io.to(`parent:${childDevice.parentId}`).emit(
      "parent:permission_request",
      payload,
    );
    io.to(`parent_${childDevice.parentId}`).emit(
      "parent:permission_request",
      payload,
    );
    io.to(`parent:${childDevice.parentId}`).emit(
      "WEBSITE_ACCESS_REQUESTED",
      payload,
    );
    io.to(`parent_${childDevice.parentId}`).emit(
      "WEBSITE_ACCESS_REQUESTED",
      payload,
    );
  } catch (err) {
    console.warn("[WEBSITE REQUEST SOCKET WARN]:", err.message);
  }
};

// POST /api/safe-browsing/login & GET /api/safe-browsing/session-check (SafeBrowser Binding Gate)
export const checkSafeBrowserBindingLogin = async (req, res, next) => {
  try {
    const hardwareId =
      req.body?.hardwareId ||
      req.query?.hardwareId ||
      req.params?.hardwareId ||
      req.headers["x-hardware-id"];
    const childDeviceId = req.body?.childDeviceId || req.query?.childDeviceId;

    const guard = await assertChildBoundForSafeBrowser({
      hardwareId,
      childDeviceId,
    });

    if (!guard.ok) {
      return res.status(guard.status).json({
        success: false,
        allowed: false,
        forceLogout: true,
        code: guard.code,
        message: SAFE_BROWSER_UNBOUND_MESSAGE,
      });
    }

    let child = guard.child;
    if (!child.safeBrowserToken) {
      const generatedToken = crypto.randomBytes(32).toString("hex");
      await prisma.childDevice.updateMany({
        where: {
          id: child.id,
          isBound: true,
          safeBrowserToken: null,
        },
        data: { safeBrowserToken: generatedToken },
      });
      child = await prisma.childDevice.findFirst({
        where: {
          id: child.id,
          isBound: true,
          parentId: { not: "" },
        },
        select: {
          id: true,
          hardwareId: true,
          deviceName: true,
          parentId: true,
          isActive: true,
          isBound: true,
          safeBrowserToken: true,
        },
      });
    }

    if (!child?.safeBrowserToken) {
      return res.status(403).json({
        success: false,
        allowed: false,
        forceLogout: true,
        code: "CHILD_NOT_BOUND",
        message: SAFE_BROWSER_UNBOUND_MESSAGE,
      });
    }

    const policy = await buildSafeBrowsingPolicyPayload(child.id);

    return res.status(200).json({
      success: true,
      allowed: true,
      forceLogout: false,
      safeBrowserToken: child.safeBrowserToken,
      child: {
        id: child.id,
        hardwareId: child.hardwareId,
        deviceName: child.deviceName,
        parentId: child.parentId,
        isActive: child.isActive,
        isBound: child.isBound,
      },
      policy,
    });
  } catch (error) {
    next(error);
  }
};

export const checkSafeBrowserSession = async (req, res, next) => {
  try {
    const child = req.childDevice;
    if (!child) {
      return res.status(403).json({
        success: false,
        allowed: false,
        forceLogout: true,
        code: "CHILD_NOT_BOUND",
        message: SAFE_BROWSER_UNBOUND_MESSAGE,
      });
    }

    const policy = await buildSafeBrowsingPolicyPayload(child.id);
    return res.status(200).json({
      success: true,
      allowed: true,
      forceLogout: false,
      child,
      policy,
    });
  } catch (error) {
    next(error);
  }
};

// GET /api/safe-browsing/child-policy/:hardwareId
export const getChildSafeBrowsingPolicy = async (req, res, next) => {
  try {
    const { hardwareId } = req.params;
    const child = req.childDevice;

    if (!child || child.hardwareId !== hardwareId) {
      return res.status(403).json({
        success: false,
        allowed: false,
        forceLogout: true,
        code: "CHILD_NOT_BOUND",
        message: SAFE_BROWSER_UNBOUND_MESSAGE,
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

    console.log("[DEBUG][SAFE_BROWSING][GET_POLICY_REQ]", {
      deviceId,
      parentId,
      authUserId: req.user?.id || null,
      authParentId: req.parent?.id || null,
    });

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
      select: { id: true, hardwareId: true, deviceName: true, parentId: true },
    });

    if (!device) {
      const anyDevice = await prisma.childDevice.findUnique({
        where: { id: deviceId },
        select: { id: true, hardwareId: true, parentId: true },
      });
      console.warn("[DEBUG][SAFE_BROWSING][GET_POLICY_404]", {
        requestedDeviceId: deviceId,
        requestParentId: parentId,
        foundDeviceParentId: anyDevice?.parentId || null,
      });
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
    console.error("[DEBUG][SAFE_BROWSING][GET_POLICY_ERR]", error);
    next(error);
  }
};

// PATCH /api/safe-browsing/:deviceId/config (Parent Auth)
export const updateSafeBrowsingConfig = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const parentId = req.parent?.id || req.user?.id;

    console.log("[DEBUG][SAFE_BROWSING][UPDATE_CONFIG_REQ]", {
      deviceId,
      parentId,
      body: req.body,
    });

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
    });
    if (!device) {
      console.warn("[DEBUG][SAFE_BROWSING][UPDATE_CONFIG_404]", {
        deviceId,
        parentId,
      });
      return res.status(404).json({
        success: false,
        message: "Child device not found or unauthorized.",
      });
    }

    const allowedFields = [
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

    console.log("[DEBUG][SAFE_BROWSING][UPDATE_CONFIG_SAVED]", {
      childDeviceId: device.id,
      dohEndpoint: config.dohEndpoint,
      dotHostname: config.dotHostname,
      dnsProvider: config.dnsProvider,
    });

    await broadcastSafeBrowsingPolicy(req, device);

    return res.status(200).json({
      success: true,
      message: "Safe Browsing configuration updated.",
      data: config,
    });
  } catch (error) {
    console.error("[DEBUG][SAFE_BROWSING][UPDATE_CONFIG_ERR]", error);
    next(error);
  }
};

// POST /api/safe-browsing/:deviceId/rules (Parent Auth — Main Domain BLOCK / ALLOW)
export const upsertWebsiteRule = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const parentId = req.parent?.id || req.user?.id;
    const { domain, url, ruleType = "BLOCK", historyId } = req.body;

    const mainDomain = getMainDomain(domain || url);
    if (!mainDomain || !mainDomain.includes(".")) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid main domain (e.g., youtube.com).",
      });
    }

    const normalizedRuleType = ruleType === "ALLOW" ? "ALLOW" : "BLOCK";

    const device = await prisma.childDevice.findFirst({
      where: { id: deviceId, parentId },
    });
    if (!device) {
      return res.status(404).json({
        success: false,
        message: "Child device not found or unauthorized.",
      });
    }

    // Remove older subdomain/host entries for this same main domain so main rule is clean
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
        category: "CUSTOM",
        isActive: true,
      },
      create: {
        childDeviceId: device.id,
        domain: mainDomain,
        ruleType: normalizedRuleType,
        category: "CUSTOM",
        isActive: true,
      },
    });

    const nextHistoryAction =
      normalizedRuleType === "ALLOW" ? "ALLOWED" : "BLOCKED";

    if (historyId) {
      await prisma.browsingHistory.updateMany({
        where: { id: String(historyId), childDeviceId: device.id },
        data: { action: nextHistoryAction, category: "CUSTOM" },
      });
    }

    await syncBrowsingHistoryForDomain(
      prisma,
      device.id,
      mainDomain,
      nextHistoryAction,
      "CUSTOM",
    );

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

// DELETE /api/safe-browsing/:deviceId/rules/:ruleId (Parent Auth)
export const deleteWebsiteRule = async (req, res, next) => {
  try {
    const { deviceId, ruleId } = req.params;
    const { domain } = req.query;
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

    const mainDomain = domain ? getMainDomain(domain) || normalizeDomain(domain) : "";

    const deleted = await prisma.websiteRule.deleteMany({
      where: {
        childDeviceId: device.id,
        OR: [
          { id: ruleId },
          ...(mainDomain ? [{ domain: mainDomain }, { domain }] : []),
        ],
      },
    });

    if (deleted.count === 0) {
      return res.status(404).json({
        success: false,
        message: "Website rule not found.",
      });
    }

    await broadcastSafeBrowsingPolicy(req, device);

    return res.status(200).json({
      success: true,
      message: "Website rule removed.",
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
    } = req.body;

    if (!url || (!hardwareId && !childDeviceId)) {
      return res.status(400).json({
        success: false,
        message: "url and hardwareId (or childDeviceId) are required.",
      });
    }

    const guard = await assertChildBoundForSafeBrowser({
      hardwareId,
      childDeviceId,
    });

    if (!guard.ok) {
      return res.status(guard.status).json({
        success: false,
        allowed: false,
        forceLogout: true,
        code: guard.code,
        message: SAFE_BROWSER_UNBOUND_MESSAGE,
      });
    }

    const child = guard.child;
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

// POST /api/safe-browsing/dns-check
// 1. Check Parent Rules first (BLOCK / ALLOW on main domain)
// 2. If no parent rule matches, check DNS Power (dohEndpoint) last
export const checkDnsAndUrlPolicy = async (req, res, next) => {
  try {
    const { hardwareId, childDeviceId, url } = req.body;
    const domain = normalizeDomain(url);
    const mainDomain = getMainDomain(domain) || domain;

    if ((!hardwareId && !childDeviceId) || !domain) {
      return res.status(400).json({
        success: false,
        message: "hardwareId (or childDeviceId) and valid url/domain are required.",
      });
    }

    const guard = await assertChildBoundForSafeBrowser({
      hardwareId,
      childDeviceId,
    });

    if (!guard.ok) {
      return res.status(guard.status).json({
        success: false,
        allowed: false,
        forceLogout: true,
        code: guard.code,
        message: SAFE_BROWSER_UNBOUND_MESSAGE,
      });
    }

    const child = guard.child;
    const policy = await buildSafeBrowsingPolicyPayload(child.id);
    const { config, blockedDomains, allowedDomains } = policy;

    // Step 1A: Parent BLOCK rule
    if (matchDomainAgainstRules(domain, blockedDomains)) {
      return res.status(200).json({
        success: true,
        allowed: false,
        source: "PARENT_RULE",
        domain: mainDomain,
        category: "CUSTOM_BLOCK",
        reason: `Blocked by Parent Website Restrictions (${mainDomain})`,
        dnsProvider: config.dnsProvider,
      });
    }

    // Step 1B: Parent ALLOW rule
    if (matchDomainAgainstRules(domain, allowedDomains)) {
      return res.status(200).json({
        success: true,
        allowed: true,
        source: "PARENT_RULE",
        domain: mainDomain,
        category: "CUSTOM_ALLOW",
        reason: `Allowed by Parent Website Restrictions (${mainDomain})`,
        dnsProvider: config.dnsProvider,
      });
    }

    // Step 2: No parent rule found -> check DNS Power (DoH) last
    if (config.dohEndpoint) {
      const isDnsBlocked = await queryDohBlockStatus(config.dohEndpoint, domain);
      if (isDnsBlocked) {
        return res.status(200).json({
          success: true,
          allowed: false,
          source: "POWERDNS",
          domain: mainDomain,
          category: "POWERDNS_RPZ",
          reason: "Blocked by PowerDNS policy",
          dnsProvider: config.dnsProvider,
        });
      }
    }

    // Default: nothing blocked
    return res.status(200).json({
      success: true,
      allowed: true,
      source: config.dohEndpoint ? "POWERDNS" : "DEFAULT",
      domain: mainDomain,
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
      const wireQuery = buildDnsWireQuery("example.com");
      let dohRes = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/dns-message",
          Accept: "application/dns-message",
        },
        body: wireQuery,
        signal: controller.signal,
      });

      if (!dohRes.ok && (dohRes.status === 400 || dohRes.status === 405 || dohRes.status === 415)) {
        const testUrl = `${endpoint}?name=example.com&type=A`;
        dohRes = await fetch(testUrl, {
          headers: { Accept: "application/dns-json" },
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