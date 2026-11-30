import apiClient from '../api/client';

export interface SafeBrowsingPolicyData {
  deviceId: string;
  hardwareId: string;
  deviceName: string;
  config: {
    safeSearchEnabled: boolean;
    blockAdult: boolean;
    blockGambling: boolean;
    blockMalware: boolean;
    blockPhishing: boolean;
    blockSocialMedia: boolean;
    externalBrowserProtection: boolean;
    blockExternalBrowsers?: boolean;
    blockIncognitoAndDoh?: boolean;
    blockVpnsAndProxies?: boolean;
    dnsProvider: string;
    dohEndpoint?: string | null;
    dotHostname?: string | null;
  };
  blockedDomains: string[];
  allowedDomains: string[];
  activeCategoryKeywords: string[];
  pendingDomains: string[];
}

export interface FilterResult {
  allowed: boolean;
  domain: string;
  category?: string;
  reason?: string;
  matchedParentRule?: boolean;
}

export const normalizeDomain = (rawInput: string): string => {
  try {
    let val = rawInput.trim().toLowerCase();
    if (!val) return '';
    if (!val.startsWith('http://') && !val.startsWith('https://')) {
      val = `https://${val}`;
    }
    const parsed = new URL(val);
    return parsed.hostname.replace(/^www\./, '').replace(/\.$/, '');
  } catch {
    return rawInput
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0]
      .split(':')[0]
      .replace(/\.$/, '');
  }
};

export const getMainDomain = (rawInput: string): string => {
  const host = normalizeDomain(rawInput);
  if (!host) return '';
  const parts = host.split('.').filter(Boolean);
  if (parts.length <= 2) return host;

  const lastTwo = parts.slice(-2).join('.');
  const twoPartTlds = new Set([
    'co.uk',
    'org.uk',
    'gov.uk',
    'ac.uk',
    'com.bd',
    'org.bd',
    'gov.bd',
    'edu.bd',
    'com.au',
    'co.in',
  ]);
  if (twoPartTlds.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
};

export const isParentBlocked = (
  domain: string,
  blockedDomains: string[] = [],
): boolean => {
  const target = normalizeDomain(domain);
  if (!target || !Array.isArray(blockedDomains) || blockedDomains.length === 0) {
    return false;
  }
  const targetMain = getMainDomain(target);
  return blockedDomains.some(rawBlocked => {
    const blocked = getMainDomain(rawBlocked);
    if (!blocked) return false;
    return (
      target === blocked ||
      target.endsWith(`.${blocked}`) ||
      targetMain === blocked
    );
  });
};

export const isParentAllowed = (
  domain: string,
  allowedDomains: string[] = [],
): boolean => {
  const target = normalizeDomain(domain);
  if (!target || !Array.isArray(allowedDomains) || allowedDomains.length === 0) {
    return false;
  }
  const targetMain = getMainDomain(target);
  return allowedDomains.some(rawAllowed => {
    const allowedMain = getMainDomain(rawAllowed);
    if (!allowedMain) return false;
    return (
      target === allowedMain ||
      target.endsWith(`.${allowedMain}`) ||
      targetMain === allowedMain
    );
  });
};

export const buildSafeUrlFromInput = (
  rawInput: string,
  safeSearchEnabled: boolean,
): string => {
  const trimmed = rawInput.trim();
  if (!trimmed) return 'https://www.google.com/?safe=active';

  const looksLikeUrl =
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    (trimmed.includes('.') && !trimmed.includes(' '));

  let targetUrl = looksLikeUrl
    ? trimmed.startsWith('http://') || trimmed.startsWith('https://')
      ? trimmed.replace(/^http:\/\//i, 'https://')
      : `https://${trimmed}`
    : `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;

  if (safeSearchEnabled) {
    targetUrl = enforceSafeSearchOnUrl(targetUrl);
  }
  return targetUrl;
};

export const enforceSafeSearchOnUrl = (url: string): string => {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host.includes('google.')) {
      u.searchParams.set('safe', 'active');
    } else if (host.includes('bing.com')) {
      u.searchParams.set('adlt', 'strict');
    } else if (host.includes('duckduckgo.com')) {
      u.searchParams.set('kp', '1');
    } else if (host.includes('youtube.com')) {
      u.searchParams.set('restrict_mode', '1');
    }
    return u.toString();
  } catch {
    return url;
  }
};

// No pre-blocked domains by default; only parent rules or DNS policy block traffic
const BYPASS_PROXY_DOMAINS: string[] = [];

export const evaluateUrlLocally = (
  url: string,
  policy: SafeBrowsingPolicyData | null,
): FilterResult => {
  const lower = url.toLowerCase().trim();
  if (lower.startsWith('blob:') || lower.startsWith('data:')) {
    return { allowed: true, domain: '' };
  }
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('file:') ||
    lower.startsWith('view-source:') ||
    lower.startsWith('intent:') ||
    lower.startsWith('vnd.youtube:')
  ) {
    return {
      allowed: false,
      domain: 'unsafe-scheme',
      category: 'NETWORK_PROTECTION',
      reason: 'External app / unsafe URL scheme blocked.',
      matchedParentRule: true,
    };
  }

  const domain = normalizeDomain(url);
  if (!domain) return { allowed: true, domain: '' };
  const mainDomain = getMainDomain(domain) || domain;

  // 1. HIGHEST PRIORITY: Parent BLOCK rule on main domain / subdomain
  if (policy && isParentBlocked(domain, policy.blockedDomains)) {
    return {
      allowed: false,
      domain: mainDomain,
      category: 'CUSTOM_BLOCK',
      reason: `${mainDomain} is blocked by Parent Website Restrictions.`,
      matchedParentRule: true,
    };
  }

  if (!policy) return { allowed: true, domain };

  // 2. Parent ALLOW rule on main domain / subdomain
  if (isParentAllowed(domain, policy.allowedDomains)) {
    return {
      allowed: true,
      domain: mainDomain,
      category: 'CUSTOM_ALLOW',
      matchedParentRule: true,
    };
  }

  if (
    BYPASS_PROXY_DOMAINS.some(
      p => domain === p || domain.endsWith(`.${p}`),
    )
  ) {
    return {
      allowed: false,
      domain: mainDomain,
      category: 'CUSTOM_BLOCK',
      reason: `${mainDomain} is blocked.`,
      matchedParentRule: true,
    };
  }

  return { allowed: true, domain: mainDomain, matchedParentRule: false };
};

// 3. DNS / PowerDNS runs strictly LAST when no parent rule matched
export const verifyWithPowerDnsBackend = async (
  hardwareId: string,
  url: string,
  policy?: SafeBrowsingPolicyData | null,
): Promise<FilterResult> => {
  const domain = normalizeDomain(url);
  const mainDomain = getMainDomain(domain) || domain;

  if (!policy?.config?.dohEndpoint) {
    return { allowed: true, domain: mainDomain };
  }

  try {
    const res = await apiClient.post('/safe-browsing/dns-check', {
      hardwareId,
      url,
    });
    if (res.data?.success) {
      return {
        allowed: Boolean(res.data.allowed),
        domain: getMainDomain(res.data.domain || domain) || mainDomain,
        category: res.data.category,
        reason: res.data.reason,
      };
    }
  } catch { }
  return { allowed: true, domain: mainDomain };
};