/** `pair`, `devices` and `revoke`: a second terminal on a server asks the program that runs there. */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const fileIn = (home: string) => path.join(home, 'server.json');

/** Lets them find it. Whoever can read this file is the user of this home already. */
export function announce(home: string, url: string, token: string): () => void {
  rmSync(fileIn(home), { force: true });
  writeFileSync(fileIn(home), JSON.stringify({ url, token }), { mode: 0o600 });
  return () => rmSync(fileIn(home), { force: true });
}

async function ask<T>(home: string, action: string, args: object = {}): Promise<T> {
  if (!existsSync(fileIn(home))) throw new Error(`No server runs with the home ${home}. Start one with --serve`);
  const { url, token } = JSON.parse(readFileSync(fileIn(home), 'utf8')) as { url: string; token: string };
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

const COMMANDS: Record<string, (home: string, option: string | undefined) => Promise<string>> = {
  pair: async (home, by) => {
    const { link, until } = await ask<{ link: string; until: number }>(home, 'devices.link', { by });
    return `${link}\n\nEnter this link under Settings → Remote hosts in Vibeness. Whoever has it can run commands on this computer.\nIt works once, until ${new Date(until).toLocaleTimeString()}, and is not shown again.`;
  },
  devices: async (home) => (await list(home)).map(({ id, name, seenAt, online }) => `${id}  ${online ? 'connected' : `last here ${new Date(seenAt).toLocaleString()}`}  ${name}`).join('\n') || 'No device may connect. Let one in with: pair',
  revoke: async (home, id) => {
    if (!id) throw new Error('Say which one: revoke <device>. `devices` lists them');
    await ask(home, 'devices.revoke', { id });
    return `${id} may not connect any more`;
  },
};

export const isCommand = (name: string | undefined): name is string => name !== undefined && Object.hasOwn(COMMANDS, name);
export const run = (name: string, home: string, option?: string): Promise<string> => COMMANDS[name]!(home, option);
/** The first start shows a link by itself. */
export const firstLink = async (home: string): Promise<string | null> => ((await list(home)).length === 0 ? run('pair', home) : null);
