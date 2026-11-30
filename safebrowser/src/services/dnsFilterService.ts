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
}

export const normalizeDomain = (rawInput: string): string => {
  try {
    let val = rawInput.trim().toLowerCase();
    if (!val) return '';
    if (!val.startsWith('http://') && !val.startsWith('https://')) {
      val = `https://${val}`;
    }
    const parsed = new URL(val);
    return parsed.hostname.replace(/^www\./, '');
  } catch {
    return rawInput
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0]
      .split(':')[0];
  }
};

/**
 * Browser Engine + Network Protection:
 * Converts raw user input (search query or URL) into a SafeSearch-enforced HTTPS URL.
 */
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
      ? trimmed.replace(/^http:\/\//i, 'https://') // HTTPS-first Network Protection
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

const BYPASS_PROXY_DOMAINS = [
  'translate.google.com',
  'translate.goog',
  'webcache.googleusercontent.com',
  'web.archive.org',
  'archive.ph',
  'archive.today',
  '12ft.io',
  'croxyproxy.com',
  'proxysite.com',
  'hidemyass.com',
  'kproxy.com',
  'blockaway.net',
  'plainproxy.com',
  'whoer.net',
  'proxify.com',
];

/**
 * Layer 1 (Local Instant URL Filter) + Layer 2 (Network Protection IP/Scheme/Proxy/AMP Guard)
 */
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
      reason: 'External app / unsafe URL scheme blocked by Network Protection.',
    };
  }

  const domain = normalizeDomain(url);
  if (!domain) return { allowed: true, domain: '' };

  const blockProxies = policy?.config?.blockVpnsAndProxies !== false;

  if (blockProxies) {
    // Block raw IPv4 & IPv6 literal browsing
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(domain) || domain.startsWith('[')) {
      return {
        allowed: false,
        domain,
        category: 'NETWORK_PROTECTION',
        reason: 'Direct IP address browsing is blocked by Network Protection.',
      };
    }

    // Block web proxies, translation proxies & cache bypasses
    if (
      BYPASS_PROXY_DOMAINS.some(
        p => domain === p || domain.endsWith(`.${p}`),
      )
    ) {
      return {
        allowed: false,
        domain,
        category: 'NETWORK_PROTECTION',
        reason: `Proxy / Cache bypass site (${domain}) is blocked by Parent.`,
      };
    }

    // Inspect Google AMP / ampproject embedded target domain
    const ampMatch = url.match(
      /(?:\/amp\/s\/|cdn\.ampproject\.org\/c\/s\/)([^/?#\s]+)/i,
    );
    if (ampMatch && ampMatch[1]) {
      const innerDomain = normalizeDomain(ampMatch[1]);
      if (innerDomain && innerDomain !== domain) {
        const innerCheck = evaluateUrlLocally(`https://${innerDomain}`, policy);
        if (!innerCheck.allowed) {
          return innerCheck;
        }
      }
    }
  }

  if (!policy) return { allowed: true, domain };

  // ─── BLOCK CHECK MUST RUN FIRST ───
  // A specific block rule must always override a broader allow rule.
  // e.g., if "example.com" is ALLOWED but "bad.example.com" is BLOCKED,
  // the block must win. Check blocked BEFORE allowed.
  if (
    policy.blockedDomains.some(d => domain === d || domain.endsWith(`.${d}`))
  ) {
    return {
      allowed: false,
      domain,
      category: 'CUSTOM_BLOCK',
      reason: `${domain} is blocked by Parent Website Restrictions.`,
    };
  }

  // ─── ALLOW CHECK AFTER BLOCK ───
  const isYouTubeAllowed = policy.allowedDomains.some(
    d => d === 'youtube.com' || d.endsWith('.youtube.com'),
  );
  const youtubeCompanionDomains = [
    'youtu.be',
    'youtube-nocookie.com',
    'googlevideo.com',
    'ytimg.com',
    'ggpht.com',
  ];

  if (
    policy.allowedDomains.some(d => domain === d || domain.endsWith(`.${d}`)) ||
    (isYouTubeAllowed &&
      youtubeCompanionDomains.some(
        d => domain === d || domain.endsWith(`.${d}`),
      ))
  ) {
    return { allowed: true, domain };
  }

  const matchedKw = policy.activeCategoryKeywords.find(
    kw => domain.includes(kw) || lower.includes(kw),
  );
  if (matchedKw) {
    return {
      allowed: false,
      domain,
      category: 'PROHIBITED_CATEGORY',
      reason: `Blocked prohibited content category (${domain}).`,
    };
  }

  return { allowed: true, domain };
};

/**
 * Layer 3: PowerDNS / DoH Backend Verification
 */
export const verifyWithPowerDnsBackend = async (
  hardwareId: string,
  url: string,
): Promise<FilterResult> => {
  const domain = normalizeDomain(url);
  try {
    const res = await apiClient.post('/safe-browsing/dns-check', {
      hardwareId,
      url,
    });
    if (res.data?.success) {
      return {
        allowed: Boolean(res.data.allowed),
        domain: res.data.domain || domain,
        category: res.data.category,
        reason: res.data.reason,
      };
    }
  } catch {
    // Graceful offline fallback handled by evaluateUrlLocally
  }
  return { allowed: true, domain };
};
