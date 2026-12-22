/**
 * How a website and `npx vibeness <address>` find each other without the user copying anything back.
 *
 *   GET  <address>            -> { "relay": "wss://…", "mcp": { "url": "https://…", "headers": {…} } }
 *   POST <address> { "link" } -> any 2xx; the site passes the link to the page that is waiting
 *
 * The address holds a one-time code and is all the trust there is, so everything in the answer must
 * belong to the same website.
 */
import type { SiteMcp } from '@vibeness/desktop/guest-session';
import { normalizeGuestOrigin } from '@vibeness/desktop/guests';

export interface SiteOffer {
  /** The website itself, e.g. `https://example.com`. */
  origin: string;
  address: string;
  relay: string;
  mcp: SiteMcp;
}

const TIMEOUT_MS = 15_000;

function isLocal(url: URL): boolean {
  return /(^|\.)localhost$/.test(url.hostname) || url.hostname === '127.0.0.1';
}

async function call(address: string, init?: RequestInit): Promise<Response> {
  const host = new URL(address).host;
  let res: Response;
  try {
    // A redirect could hand the link to another website.
    res = await fetch(address, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new Error(`${host} does not answer`);
  }
  if (res.status === 404 || res.status === 410) {
    throw new Error(`${host} does not know this code any more. Get a new command on the website.`);
  }
  if (!res.ok) throw new Error(`${host} answered with an error (${res.status})`);
  return res;
}

export function parseOffer(address: string, data: unknown): SiteOffer {
  const origin = normalizeGuestOrigin(address);
  const { relay, mcp } = (data ?? {}) as { relay?: unknown; mcp?: { url?: unknown; headers?: unknown } };

  if (typeof relay !== 'string' || !URL.canParse(relay)) throw new Error('The website named no relay');
  const relayUrl = new URL(relay);
  if (relayUrl.protocol !== 'wss:' && !(relayUrl.protocol === 'ws:' && isLocal(relayUrl))) {
    throw new Error('The relay of the website must use wss');
  }

  if (typeof mcp?.url !== 'string' || !URL.canParse(mcp.url)) {
    throw new Error('The website offers no MCP server');
  }
  // Another server might act on something the user never meant to open to this website.
  if (new URL(mcp.url).origin !== origin) throw new Error('The MCP server must be on the same website');
  const headers = mcp.headers ?? {};
  if (typeof headers !== 'object' || Object.values(headers).some((v) => typeof v !== 'string')) {
    throw new Error('The headers of the MCP server are not valid');
  }
  return {
    origin,
    address,
    relay: relayUrl.href,
    mcp: { url: mcp.url, headers: headers as Record<string, string> },
  };
}

export async function fetchOffer(input: string): Promise<SiteOffer> {
  const origin = normalizeGuestOrigin(input); // rejects anything but https
  const address = new URL(input.includes('://') ? input : `https://${input}`).href;
  const res = await call(address, { headers: { Accept: 'application/json' } });
  const data: unknown = await res.json().catch(() => {
    throw new Error(`${origin} is not a website that works with Vibeness`);
  });
  return parseOffer(address, data);
}

export async function sendLink(offer: SiteOffer, link: string): Promise<void> {
  await call(offer.address, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ link }),
  });
}
