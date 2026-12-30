/** `relay`, `pair`, `devices` and `revoke`: a second terminal on a server asks the program that runs there. */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { RelayState } from '../hosts/own-relay.ts';

const fileIn = (home: string) => path.join(home, 'server.json');

/** Lets them find it. Whoever can read this file is the user of this home already. */
export function announce(home: string, url: string, token: string): () => void {
  rmSync(fileIn(home), { force: true });
  writeFileSync(fileIn(home), JSON.stringify({ url, token }), { mode: 0o600 });
  return () => rmSync(fileIn(home), { force: true });
}

/**
 * Another user of this computer could listen at the port of a Vibeness that has ended, and would get the token and be believed. So
 * whoever is there first shows that they know it.
 */
async function isOurs(url: string, token: string): Promise<boolean> {
  const nonce = randomBytes(24).toString('hex');
  const said = await fetch(`${url}/proof?nonce=${nonce}`, { signal: AbortSignal.timeout(8_000) }).then((r) => (r.ok ? r.text() : ''), () => '');
  const right = proofOf(token, nonce);
  return said.length === right.length && timingSafeEqual(Buffer.from(said), Buffer.from(right));
}
export const proofOf = (token: string, nonce: string): string => createHmac('sha256', token).update(`vibeness server ${nonce}`).digest('hex');

async function ask<T>(home: string, action: string, args: object = {}): Promise<T> {
  if (!existsSync(fileIn(home))) throw new Error(`No server runs with the home ${home}. Start one with --serve`);
  const { url, token } = JSON.parse(readFileSync(fileIn(home), 'utf8')) as { url: string; token: string };
  if (!(await isOurs(url, token))) throw new Error(`The server with the home ${home} does not answer`);
  const response = await fetch(`${url}/call`, { method: 'POST', headers: { 'x-token': token }, body: JSON.stringify({ action, args }) }).catch(() => {
    throw new Error(`The server with the home ${home} does not answer`);
  });
  const { result, error } = (await response.json()) as { result: T; error?: string };
  if (error) throw new Error(error);
  return result;
}

interface Known {
  id: string;
  name: string;
  seenAt: number;
  online: boolean;
}
const list = (home: string) => ask<Known[]>(home, 'devices.list');

async function link(home: string, by?: string): Promise<string> {
  if (by !== undefined && by !== 'direct' && by !== 'relay') throw new Error('Say only pair, or pair direct, or pair relay');
  const { link, until } = await ask<{ link: string; until: number }>(home, 'devices.link', { by });
  return `${link}\n\nEnter this link under Settings → Remote hosts in Vibeness. Whoever has it can run commands on this computer.\nIt works once, until ${new Date(until).toLocaleTimeString()}, and is not shown again.`;
}

const COMMANDS: Record<string, (home: string, option?: string, more?: string) => Promise<string>> = {
  relay: async (home, given, more) => {
    if (given === 'here') {
      if (more === 'off') {
        await ask(home, 'relay.nothere');
        return 'The relay does not run here any more';
      }
      if (!more) throw new Error('Say at which address this server is reached from the internet, such as: vibeness relay here http://203.0.113.7:1530');
      return `The relay runs here. Its port has to be open in the firewall. Its link, for Settings → Remote hosts in Vibeness:\n\n${await ask<string>(home, 'relay.here', { url: more })}`;
    }
    if (given === 'off') {
      await ask(home, 'relay.remove');
      return 'This server is at no relay any more. Devices that reach it at an address of its own still can';
    }
    if (given === undefined) {
      const { url, isReached, trouble } = await ask<RelayState>(home, 'relay.state');
      if (url === null) return 'This server has no relay. In Vibeness on your computer, copy its link under Settings → Remote hosts, and run here: vibeness relay <link>';
      return isReached ? `Reached through ${url}` : `The relay is ${url}. ${trouble ?? 'It is being connected'}`;
    }
    // `-`: from the input, where no other user of this computer sees it in the list of programs.
    await ask(home, 'relay.set', { link: given === '-' ? await new Response(Bun.stdin.stream()).text() : given });
    return 'This server is reached through the relay now. Let your desktop in with: vibeness pair';
  },
  pair: link,
  devices: async (home) => (await list(home)).map(({ id, name, seenAt, online }) => `${id}  ${online ? 'connected' : `last here ${new Date(seenAt).toLocaleString()}`}  ${name}`).join('\n') || 'No device may connect. Let one in with: pair',
  revoke: async (home, id) => {
    if (!id) throw new Error('Say which one: revoke <device>. `devices` lists them');
    await ask(home, 'devices.revoke', { id });
    return `${id} may not connect any more`;
  },
};

export const isCommand = (name: string | undefined): name is string => name !== undefined && Object.hasOwn(COMMANDS, name);
export const run = (name: string, home: string, ...options: string[]): Promise<string> => COMMANDS[name]!(home, ...options);
/** What the first start says to do. */
export async function firstStep(home: string, isDirect: boolean): Promise<string | null> {
  if ((await list(home)).length > 0) return null;
  if (isDirect) return `Let your desktop in:\n\n${await link(home)}`;
  const { url } = await ask<RelayState>(home, 'relay.state');
  return url === null ? 'To reach it from your desktop, give it your relay in another terminal: vibeness relay <link>' : 'Let your desktop in with: vibeness pair';
}
