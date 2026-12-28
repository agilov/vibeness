/**
 * How a website and Vibeness find each other without the user copying anything back, as with `npx vibeness <address>`:
 *
 *   GET  <address>            -> { "relay": "wss://…", "mcp": { "url": "https://…", "headers": {…} } }
 *   POST <address> { "link" } -> any 2xx; the website hands the link to the page that is waiting
 */
import { readUpTo } from './read.ts';
import type { SiteMcp } from './types.ts';

export interface Offer {
  origin: string;
  address: string;
  relay: string;
  mcp: SiteMcp;
}

const WITHIN_MS = 15_000;
const MOST_BYTES = 100_000;

const isLocal = ({ hostname }: URL) => /(^|\.)localhost$/.test(hostname) || hostname === '127.0.0.1';

/** Throws for a website that cannot be told from others on the way. */
export function originOf(input: string): string {
  const text = input.trim();
  const whole = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  if (!text || !URL.canParse(whole)) throw new Error('Enter the address of the website, for example https://example.com');
  const url = new URL(whole);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal(url))) throw new Error('The website must use https');
  return url.origin;
}

export function relayOf(input: unknown): string {
  if (typeof input !== 'string' || !URL.canParse(input.trim())) throw new Error('Enter the address of a relay, for example wss://relay.example.com');
  const url = new URL(input.trim());
  if (url.protocol !== 'wss:' && !(url.protocol === 'ws:' && isLocal(url))) throw new Error('The relay must use wss');
  return url.href;
}

/** Everything in it must belong to the website of the address: that is all the user has seen. */
export function readOffer(address: string, data: unknown): Offer {
  const origin = originOf(address);
  const { relay, mcp } = (data ?? {}) as { relay?: unknown; mcp?: { url?: unknown; headers?: unknown } };
  if (typeof relay !== 'string') throw new Error('The website named no relay');
  if (typeof mcp?.url !== 'string' || !URL.canParse(mcp.url)) throw new Error('The website offers no tools');
  if (new URL(mcp.url).origin !== origin) throw new Error('The tools must be on the same website');
  const at = relayOf(relay);
  // Vibeness goes where the website says, and that may not be a program of the user.
  if (isLocal(new URL(at)) && !isLocal(new URL(origin))) throw new Error('The relay of the website must not be on this computer');
  const headers = mcp.headers ?? {};
  if (typeof headers !== 'object' || Array.isArray(headers) || Object.values(headers).some((value) => typeof value !== 'string')) throw new Error('The headers for the tools are not valid');
  return { origin, address, relay: at, mcp: { url: mcp.url, headers: headers as Record<string, string> } };
}

/** `address` may be the whole command that a website shows. */
export async function fetchOffer(input: string): Promise<Offer> {
  const [, asked = ''] = /^(?:npx\s+(?:-y\s+)?vibeness\s+)?(\S+)/.exec(input.trim()) ?? [];
  const origin = originOf(asked);
  const address = new URL(asked.includes('://') ? asked : `https://${asked}`).href;
  const response = await call(address, { headers: { accept: 'application/json' } });
  let data: unknown;
  try {
    let text = '';
    for await (const part of readUpTo(response, MOST_BYTES)) text += part;
    data = JSON.parse(text);
  } catch {
    // As below.
  }
  if (!data) throw new Error(`${origin} shows nothing at this address that Vibeness knows`);
  return readOffer(address, data);
}

export const sendLink = ({ address }: Offer, link: string): Promise<unknown> =>
  call(address, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ link }) });

async function call(address: string, init: RequestInit): Promise<Response> {
  const { host } = new URL(address);
  // Sent on to another website, that one would get the link.
  const response = await fetch(address, { ...init, redirect: 'error', signal: AbortSignal.timeout(WITHIN_MS) }).catch(() => null);
  if (!response) throw new Error(`${host} does not answer`);
  if (response.status === 404 || response.status === 410) throw new Error(`${host} does not know this address any more. Get a new one on the website.`);
  if (!response.ok) throw new Error(`${host} answered with an error (${response.status})`);
  return response;
}
