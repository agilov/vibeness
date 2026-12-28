/** What a server shows, to be entered in a desktop. Whoever has it can come in once. */
import { isKey, isNode } from './identity.ts';

export interface PairingLink {
  /** `cloud`: through the relay, if the desktop is signed in to the same account. */
  mode: 'direct' | 'cloud';
  /** For `direct`. */
  url?: string;
  node: string;
  /** Whoever cannot use the other half is not this host. */
  key: string;
  secret: string;
  name: string;
}

const PREFIX = 'vb2:';

export const linkText = (link: PairingLink): string => PREFIX + Buffer.from(JSON.stringify(link)).toString('base64url');

export function readLink(text: string): PairingLink {
  const [, body] = /^vb2:([\w-]+)$/.exec(text.trim()) ?? [];
  if (!body) throw new Error(text.trim().startsWith('vb1:') ? 'This link is of an older Vibeness. Get a new one from the server' : `This is not a link of a server. It begins with ${PREFIX}`);
  let link: PairingLink;
  try {
    link = JSON.parse(Buffer.from(body, 'base64url').toString()) as PairingLink;
  } catch {
    throw new Error('This link is not whole. Copy it again');
  }
  const { mode, url, node, key, secret, name } = link;
  if ((mode !== 'direct' && mode !== 'cloud') || (mode === 'direct' && typeof url !== 'string') || !isNode(node) || !isKey(key) || typeof secret !== 'string') throw new Error('This link is not whole. Copy it again');
  return { mode, node, key, secret, name: String(name ?? ''), ...(mode === 'direct' && { url }) };
}
