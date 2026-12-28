/** `login`, `logout`, `pair`, `devices` and `revoke`: a second terminal on a server asks the program that runs there. */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import type { CloudState } from '../hosts/cloud.ts';
import type { Ask } from '../hosts/devices.ts';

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


const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const say = (text: string) => console.log(text);

async function link(home: string, by?: string): Promise<string> {
  const { link, until } = await ask<{ link: string; until: number }>(home, 'devices.link', { by });
  return `${link}\n\nEnter this link under Settings → Remote hosts in Vibeness. Whoever has it can run commands on this computer.\nIt works once, until ${new Date(until).toLocaleTimeString()}, and is not shown again.`;
}

/** Waits for a desktop of the same account that asks, and for somebody here who has seen the same code there. */
async function letIn(home: string): Promise<string> {
  say('In Vibeness on your computer, open Settings → Remote hosts, and choose this server under Vibeness Cloud. Waiting…');
  await ask(home, 'devices.begin');
  const input = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    while (true) {
      const asks = await ask<Ask | null>(home, 'devices.asks');
      if (!asks) {
        await wait(1_000);
        continue;
      }
      const answer = await input.question(`\n${asks.name} wants to connect, and could then run commands on this computer.\nIts code has to be  ${asks.code.slice(0, 3)} ${asks.code.slice(3)}\nDoes it show the same? [y/N] `);
      const allow = /^y(es)?$/i.test(answer.trim());
      const gone = await ask(home, 'devices.decide', { id: asks.id, allow }).then(() => false, () => true);
      if (gone) say('It has given up in the meantime. Choose the server there again. Waiting…');
      else if (allow) return `${asks.name} may connect. Confirm the code there, too.`;
      else say('It was not let in. If you did not ask for this yourself, look who is in your account. Waiting…');
    }
  } finally {
    input.close();
  }
}

const COMMANDS: Record<string, (home: string, option: string | undefined) => Promise<string>> = {
  login: async (home) => {
    const before = await ask<CloudState>(home, 'cloud.state');
    if (before.account === null) {
      await ask(home, 'cloud.login');
      const { pending } = await ask<CloudState>(home, 'cloud.state');
      if (pending) say(`Open this page in any browser and let this server in:\n\n  ${pending.url}\n\nThe code there has to be ${pending.code}. Waiting…`);
    }
    let state = before;
    while (state.account === null) {
      await wait(1_000);
      state = await ask<CloudState>(home, 'cloud.state');
      if (state.account === null && !state.pending) throw new Error(state.error ?? 'It was not let in');
    }
    say(`Signed in as ${state.account}.\n`);
    return process.stdin.isTTY ? letIn(home) : 'Let your desktop in with: vibeness-next pair';
  },
  logout: async (home) => {
    await ask(home, 'cloud.logout');
    return 'This server is in no account any more. Devices that reach it at an address of its own still can';
  },
  pair: async (home, by) => {
    if (by === undefined && process.stdin.isTTY && (await ask<CloudState>(home, 'cloud.state')).account !== null) return letIn(home);
    return link(home, by === 'link' ? undefined : by);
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
/** What the first start says to do. */
export async function firstStep(home: string, isDirect: boolean): Promise<string | null> {
  if ((await list(home)).length > 0) return null;
  if (isDirect) return `Let your desktop in:\n\n${await link(home)}`;
  const { account } = await ask<CloudState>(home, 'cloud.state');
  return account === null ? 'To reach it from your desktop, run in another terminal: vibeness-next login' : 'Let your desktop in with: vibeness-next pair';
}
