import { prisma } from "../config/database.js";
import { getIO } from "../config/socket.js";

const CATEGORY_PATTERNS = {
  ADULT: [
    "porn",
    "xxx",
    "xvideos",
    "xnxx",
    "pornhub",
    "redtube",
    "onlyfans",
    "brazzers",
    "hentai",
    "nsfw",
    "adult",
  ],
  GAMBLING: [
    "bet365",
    "1xbet",
    "melbet",
    "mostbet",
    "betway",
    "casino",
    "poker",
    "gambling",
    "slot",
    "jackpot",
    "baji",
    "jeebuzz",
  ],
  MALWARE: [
    "malware",
    "crack-apk",
    "modapk",
    "keygen",
    "ransomware",
    "trojan",
    "exploit",
  ],
  PHISHING: [
    "phish",
    "login-verify",
    "account-suspended",
    "free-robux",
    "free-diamonds",
    "prize-claim",
  ],
  SOCIAL: [
    "facebook.com",
    "instagram.com",
    "tiktok.com",
    "snapchat.com",
    "twitter.com",
    "x.com",
    "reddit.com",
  ],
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

export const detectDomainCategory = (domain, fullUrl = "") => {
  const hay = `${domain} ${fullUrl}`.toLowerCase();
  for (const [cat, patterns] of Object.entries(CATEGORY_PATTERNS)) {
    if (patterns.some((kw) => hay.includes(kw))) {
      return cat;
    }
  }
  return "GENERAL";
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

  const rules = await prisma.websiteRule.findMany({
    where: { childDeviceId, isActive: true },
    orderBy: { createdAt: "desc" },
  });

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
    select: { packageName: true },
  });

  // Default prohibited categories are ALWAYS blocked by default (cannot be bypassed)
  const activeCategoryKeywords = [
    ...CATEGORY_PATTERNS.ADULT,
    ...CATEGORY_PATTERNS.GAMBLING,
    ...CATEGORY_PATTERNS.MALWARE,
    ...CATEGORY_PATTERNS.PHISHING,
  ];
  if (config.blockSocialMedia)
    activeCategoryKeywords.push(...CATEGORY_PATTERNS.SOCIAL);

  return {
    config,
    rules,
    blockedDomains,
    allowedDomains,
    activeCategoryKeywords,
    pendingDomains: pendingWebRequests
      .map((r) => r.packageName)
      .filter(Boolean),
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

// POST /api/safe-browsing/:deviceId/rules (Parent Auth)
export const upsertWebsiteRule = async (req, res, next) => {
  try {
    const { deviceId } = req.params;
    const parentId = req.parent?.id || req.user?.id;
    const { domain, ruleType = "BLOCK", category = "CUSTOM" } = req.body;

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

    const rule = await prisma.websiteRule.upsert({
      where: {
        childDeviceId_domain: {
          childDeviceId: device.id,
          domain: cleanDomain,
        },
      },
      update: {
        ruleType: ruleType === "ALLOW" ? "ALLOW" : "BLOCK",
        category,
        isActive: true,
      },
      create: {
        childDeviceId: device.id,
        domain: cleanDomain,
        ruleType: ruleType === "ALLOW" ? "ALLOW" : "BLOCK",
        category,
        isActive: true,
      },
    });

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
    const resolvedCategory = category || detectDomainCategory(domain, url);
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
    } catch {}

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
    const { config, blockedDomains, allowedDomains, activeCategoryKeywords } =
      policy;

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

    const detectedCat = detectDomainCategory(domain, url);
    const matchedKeyword = activeCategoryKeywords.some(
      (kw) => domain.includes(kw) || String(url).toLowerCase().includes(kw),
    );

    if (matchedKeyword) {
      return res.status(200).json({
        success: true,
        allowed: false,
        domain,
        category: detectedCat,
        reason: `Blocked category: ${detectedCat}`,
        dnsProvider: config.dnsProvider,
      });
    }

    // Optional ISP PowerDNS DoH query if dohEndpoint is configured
    if (config.dohEndpoint) {
      try {
        const dohUrl = `${config.dohEndpoint}?name=${encodeURIComponent(domain)}&type=A`;
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 2000);
        const dohRes = await fetch(dohUrl, {
          headers: { Accept: "application/dns-json" },
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (dohRes.ok) {
          const dohData = await dohRes.json();
          // PowerDNS RPZ / sinkhole check: NXDOMAIN (Status 3) or 0.0.0.0 sinkhole
          const isSinkholed =
            dohData?.Status === 3 ||
            (Array.isArray(dohData?.Answer) &&
              dohData.Answer.some((a) => a?.data === "0.0.0.0"));
          if (isSinkholed) {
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
      } catch {
        // Graceful fallback if local/ISP DoH endpoint is unreachable in dev
      }
    }

    return res.status(200).json({
      success: true,
      allowed: true,
      domain,
      category: detectedCat,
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
