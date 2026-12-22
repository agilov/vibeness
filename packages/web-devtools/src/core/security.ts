import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export const TOKEN_HEADER = 'x-vibeness-web-token';

/**
 * Generates an ephemeral per-dev-server secret token so arbitrary websites
 * opened in the user's browser cannot invoke local ACP or Node tool endpoints
 * via CSRF or DNS rebinding.
 */
export function createSessionToken(): string {
  return randomBytes(24).toString('hex');
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function isLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.localhost');
}

/**
 * Verifies that an incoming request originates from localhost/same-origin
 * and carries the valid per-server session token (via header or query param).
 */
export function verifyLocalRequest(req: IncomingMessage, expectedToken: string): boolean {
  // 1. Validate Origin header when present (browser fetch/XHR/EventSource)
  const origin = req.headers.origin;
  if (origin) {
    try {
      const parsedOrigin = new URL(origin);
      if (!isLocalHostname(parsedOrigin.hostname)) return false;
    } catch {
      return false;
    }
  }

  // 2. Reject cross-site browser requests via Fetch Metadata when present
  const fetchSite = req.headers['sec-fetch-site'];
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'same-site' && fetchSite !== 'none') {
    return false;
  }

  // 3. Validate per-server secret token (header preferred, query fallback for EventSource & MCP)
  const headerToken = req.headers[TOKEN_HEADER];
  if (typeof headerToken === 'string' && safeEqual(headerToken, expectedToken)) {
    return true;
  }

  try {
    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    const queryToken = parsedUrl.searchParams.get('token');
    if (queryToken && safeEqual(queryToken, expectedToken)) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}
