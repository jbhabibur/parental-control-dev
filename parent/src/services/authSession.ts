// ==========================================
// Global session-expiry bus
// ------------------------------------------
// Kept dependency-free on purpose so that both the API client and the
// socket service can import it without creating circular imports.
// The navigator registers a single handler that shows the loading overlay,
// clears credentials and resets the stack to SignIn.
// ==========================================

export type SessionExpiryReason = 'API_401' | 'SOCKET_AUTH' | 'TOKEN_EXPIRED';

/**
 * Returns true when the expiry was accepted (logout flow started or already
 * running), false when it should be ignored (e.g. user is already on an auth
 * screen or navigation is not ready yet).
 */
type SessionExpiredHandler = (reason: SessionExpiryReason) => boolean;

let handler: SessionExpiredHandler | null = null;

export const setSessionExpiredHandler = (
  fn: SessionExpiredHandler | null,
): void => {
  handler = fn;
};

export const triggerSessionExpired = (reason: SessionExpiryReason): boolean => {
  if (!handler) return false;
  try {
    return handler(reason);
  } catch {
    return false;
  }
};

// Socket.IO middleware error messages that mean the parent token is no longer valid
const SOCKET_AUTH_ERRORS = [
  'access token expired',
  'invalid access token',
  'invalid parent token payload',
  'parent account not found',
  'session revoked by newer login',
  'parent session has ended',
];

export const isSocketAuthError = (message?: string): boolean => {
  const msg = (message || '').toLowerCase();
  return SOCKET_AUTH_ERRORS.some(e => msg.includes(e));
};

// ==========================================
// JWT expiry helper (no external dependency)
// ==========================================
const B64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/* eslint-disable no-bitwise -- bit ops are required for base64 decoding */
const decodeBase64Url = (input: string): string => {
  const str = input.replace(/-/g, '+').replace(/_/g, '/');
  let output = '';
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < str.length; i++) {
    const idx = B64_CHARS.indexOf(str[i]);
    if (idx === -1) continue; // skip padding / invalid chars
    buffer = (buffer << 6) | idx;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output += String.fromCharCode((buffer >> bits) & 0xff);
    }
  }
  return output;
};
/* eslint-enable no-bitwise */

/** Returns the token expiry as epoch ms, or null if it cannot be determined. */
export const getTokenExpiryMs = (token?: string | null): number | null => {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(decodeBase64Url(parts[1]));
    return typeof payload?.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
};

export const isTokenExpired = (token?: string | null): boolean => {
  const exp = getTokenExpiryMs(token);
  return exp !== null && Date.now() >= exp;
};

/** Returns the session id (`sid`) claim from a JWT token, or null. */
export const getTokenSessionId = (token?: string | null): string | null => {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(decodeBase64Url(parts[1]));
    return typeof payload?.sid === 'string' ? payload.sid : null;
  } catch {
    return null;
  }
};
