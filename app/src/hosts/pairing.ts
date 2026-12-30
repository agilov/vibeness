/** What a server shows, to be entered in a desktop. Whoever has it can come in once. */
import { isRelayKey } from '../relay/pass.ts';
import { isKey, isNode } from './identity.ts';

export interface PairingLink {
  /** All that it takes: a desktop that has no relay gets there with this, too. */
  mode: 'direct' | 'relay';
  /** Of the host, or of the relay. */
  url: string;
  /** Of the relay. */
  pass?: string;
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
  const { mode, url, pass, node, key, secret, name } = link;
  if ((mode as string) === 'cloud') throw new Error('This link is of an older Vibeness, which had Vibeness Cloud. Update it on the server');
  if (!(mode === 'direct' || (mode === 'relay' && isRelayKey(pass))) || typeof url !== 'string' || !isNode(node) || !isKey(key) || typeof secret !== 'string') throw new Error('This link is not whole. Copy it again');
  return { mode, node, key, secret, name: String(name ?? ''), url, ...(mode === 'relay' && { pass }) };
}
