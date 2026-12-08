const RULES_CACHE_KEY = 'pc_admin_sb_rules_cache';
const LOGS_CACHE_KEY = 'pc_admin_sb_logs_cache';

const IPV4_REGEX = /^(\d{1,3}\.){3}\d{1,3}$/;

export function saveOfflineCache(type, payload) {
  try {
    const key = type === 'rules' ? RULES_CACHE_KEY : LOGS_CACHE_KEY;
    localStorage.setItem(
      key,
      JSON.stringify({
        savedAt: new Date().toISOString(),
        data: payload,
      }),
    );
  } catch {
    // Ignore quota errors
  }
}

export function loadOfflineCache(type) {
  try {
    const key = type === 'rules' ? RULES_CACHE_KEY : LOGS_CACHE_KEY;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function enforceSafeSearchUrl(parsedUrl) {
  const host = parsedUrl.hostname.toLowerCase();
  const next = new URL(parsedUrl.toString());
  let engine = null;

  if (host === 'google.com' || host.endsWith('.google.com')) {
    next.searchParams.set('safe', 'active');
    engine = 'Google SafeSearch (safe=active)';
  } else if (host === 'bing.com' || host.endsWith('.bing.com')) {
    next.searchParams.set('adlt', 'strict');
    engine = 'Bing SafeSearch (adlt=strict)';
  } else if (host === 'duckduckgo.com' || host.endsWith('.duckduckgo.com')) {
    next.searchParams.set('kp', '1');
    engine = 'DuckDuckGo SafeSearch (kp=1)';
  }

  return { rewrittenUrl: next.toString(), engine };
}

export function evaluateUrlPolicy(rawUrl, { rules = [], safeSearchEnabled = true } = {}) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return {
      allowed: false,
      reason: 'EMPTY_URL',
      message: 'Please enter a URL to evaluate.',
      finalUrl: '',
      safeSearchEngine: null,
    };
  }

  let parsed;
  try {
    parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
  } catch {
    return {
      allowed: false,
      reason: 'INVALID_URL',
      message: 'Malformed URL format.',
      finalUrl: trimmed,
      safeSearchEngine: null,
    };
  }

  // 1. Non-HTTP/HTTPS scheme check
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      allowed: false,
      reason: 'NON_HTTP_SCHEME',
      message: `Blocked non-HTTP/HTTPS scheme (${parsed.protocol})`,
      finalUrl: parsed.toString(),
      safeSearchEngine: null,
    };
  }

  const host = parsed.hostname.toLowerCase();

  // 2. Raw IP address check (IPv4 or bracketed IPv6)
  if (IPV4_REGEX.test(host) || host.startsWith('[') || host.includes(':')) {
    return {
      allowed: false,
      reason: 'RAW_IP_BLOCKED',
      message: `Direct IP address access (${host}) is blocked by policy.`,
      finalUrl: parsed.toString(),
      safeSearchEngine: null,
    };
  }

  const activeRules = rules.filter((r) => r.isActive);

  // 3. Explicit Allowlist override
  const allowMatch = activeRules.find(
    (r) =>
      r.ruleType === 'ALLOW' &&
      r.category !== 'KEYWORD' &&
      (host === r.domain || host.endsWith(`.${r.domain}`)),
  );
  if (allowMatch) {
    const safeResult = safeSearchEnabled
      ? enforceSafeSearchUrl(parsed)
      : { rewrittenUrl: parsed.toString(), engine: null };
    return {
      allowed: true,
      reason: 'ALLOWLIST_MATCH',
      message: `Allowed by explicit allowlist rule (${allowMatch.domain}).`,
      finalUrl: safeResult.rewrittenUrl,
      safeSearchEngine: safeResult.engine,
    };
  }

  // 4. Blacklisted domain check
  const blockDomainMatch = activeRules.find(
    (r) =>
      r.ruleType === 'BLOCK' &&
      r.category !== 'KEYWORD' &&
      (host === r.domain || host.endsWith(`.${r.domain}`)),
  );
  if (blockDomainMatch) {
    return {
      allowed: false,
      reason: 'DOMAIN_BLACKLISTED',
      message: `Domain "${host}" matches blocked rule "${blockDomainMatch.domain}".`,
      finalUrl: parsed.toString(),
      safeSearchEngine: null,
    };
  }

  // 5. Blocked keyword check in full URL / query
  const fullLower = parsed.toString().toLowerCase();
  const blockKeywordMatch = activeRules.find(
    (r) => r.ruleType === 'BLOCK' && r.category === 'KEYWORD' && fullLower.includes(r.domain.toLowerCase()),
  );
  if (blockKeywordMatch) {
    return {
      allowed: false,
      reason: 'KEYWORD_BLOCKED',
      message: `URL contains blocked keyword "${blockKeywordMatch.domain}".`,
      finalUrl: parsed.toString(),
      safeSearchEngine: null,
    };
  }

  // 6. Enforce SafeSearch if enabled
  const safeResult = safeSearchEnabled
    ? enforceSafeSearchUrl(parsed)
    : { rewrittenUrl: parsed.toString(), engine: null };

  return {
    allowed: true,
    reason: 'ALLOWED',
    message: safeResult.engine
      ? `Allowed with ${safeResult.engine} enforced.`
      : 'URL passed all active parental control checks.',
    finalUrl: safeResult.rewrittenUrl,
    safeSearchEngine: safeResult.engine,
  };
}
