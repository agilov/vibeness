import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Page } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { EMPTY, replay, statusOf, type Chat, type JournalLine } from '../src/base/chat.ts';
import { Core, type CoreOptions } from '../src/base/core.ts';
import type { FeatureInfo } from '../src/base/features.ts';
import { bunBuild } from '../src/platform/bun-build.ts';
import { AgentProcesses } from '../src/program/agents.ts';
import { PROTOCOL } from '../src/program/messages.ts';

export const AGENT = { command: 'node', args: [path.join(import.meta.dir, 'fake-agent.mjs')] };

// The page of features asks the agents who is signed in. In a test, these are never the real ones of whoever runs it.
/**
 * Bun 1.3.11 closes the pipes behind the first three of a process once more when it forgets the process, long after they were closed. By then
 * their numbers belong to something else, such as the port of a core, which is gone without a word. Playwright starts browsers with such pipes,
 * so those processes are not forgotten. Vibeness itself has none.
 */
const kept: unknown[] = [];
const spawn = Bun.spawn as (...args: any[]) => any;
Bun.spawn = ((...args: any[]) => {
  const child = spawn(...args);
  if ((args[0]?.stdio ?? args[1]?.stdio)?.length > 3) kept.push(child);
  return child;
}) as typeof Bun.spawn;

const FAKES = path.join(import.meta.dir, 'fake-bin');
// Nobody is there: no test asks the internet for the catalogue of models.
process.env.VIBENESS_MODELS ??= 'http://127.0.0.1:9/';
if (process.env.NODE_ENV === 'test') process.env.PATH = `${FAKES}${path.delimiter}${process.env.PATH}`;
// The same for the older Vibeness, which could be imported.
const PICK = (process.env.FAKE_PICK = path.join(os.tmpdir(), `vibeness-pick-${process.pid}`));
/** What the user chooses in the dialog for folders. '' closes it, and 'none' stands for a computer without one. */
export const willPick = (folder: string): void => writeFileSync(PICK, folder);
/** The keychain of `fake-bin/security`. A suite may have one of its own. */
const KEYS = (process.env.FAKE_KEYCHAIN ??= path.join(os.tmpdir(), `vibeness-keychain-${process.pid}`));
process.on('exit', () => [PICK, KEYS].forEach((file) => rmSync(file, { force: true })));
/** For tests that look at what a shell says. */
export const PLAIN_SHELL = path.join(FAKES, 'plain-shell');

export const temp = () => mkdtempSync(path.join(os.tmpdir(), 'vibeness-'));
export const drop = (folder: string) => rmSync(folder, { recursive: true, force: true });

export async function freePort(): Promise<number> {
  const server = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as net.AddressInfo;
  await new Promise((r) => server.close(r));
  return port;
}

/** Two releases that differ in their version. */
export async function releases(folder: string): Promise<{ one: string; two: string }> {
  const one = await buildRelease(path.join(folder, '1'), '1');
  const two = path.join(folder, '2');
  cpSync(one, two, { recursive: true });
  writeFileSync(path.join(two, 'release.json'), JSON.stringify({ version: '2', protocol: PROTOCOL }));
  return { one, two };
}

export async function until<T>(what: string, look: () => T | Promise<T>, ms = 8_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    let trouble = '';
    const found = await Promise.resolve().then(look).catch((error) => void (trouble = String(error)));
    if (found) return found as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Timed out: ${what}${trouble && ` (${trouble})`}`);
    await Bun.sleep(10);
  }
}

export const git = (folder: string, ...args: string[]) => execFileSync('git', args, { cwd: folder, env: process.env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** A project with one commit on `main`. From here on, git knows nothing of the user of this computer. */
export function repository(folder: string, files: Record<string, string> = { 'README.md': 'hello\n' }): string {
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'Ann', GIT_AUTHOR_EMAIL: 'ann@example.com', GIT_COMMITTER_NAME: 'Ann', GIT_COMMITTER_EMAIL: 'ann@example.com' });
  mkdirSync(folder, { recursive: true });
  git(folder, 'init', '-q', '-b', 'main');
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    writeFileSync(path.join(folder, name), text);
  }
  git(folder, 'add', '-A');
  git(folder, 'commit', '-q', '-m', 'first');
  return realpathSync(folder);
}

/** A client without a window. */
export class Remote {
  constructor(readonly url: string, readonly token: string) {}
  async call<T = any>(action: string, args: unknown = {}, profile?: string): Promise<T> {
    const response = await fetch(`${this.url}/call`, { method: 'POST', headers: { 'x-token': this.token }, body: JSON.stringify({ action, args, profile }) });
    const { result, error } = (await response.json()) as { result: T; error?: string };
    if (error) throw new Error(error);
    return result;
  }
  /** Everything the core tells at the start. States of the first profile go by their plain name, those of others end with `@<profile>`. */
  async states(): Promise<Record<string, any>> {
    const stop = new AbortController();
    const response = await fetch(`${this.url}/events?token=${this.token}`, { signal: stop.signal });
    if (!response.ok) throw new Error(`${response.status}`);
    const states: Record<string, any> = {};
    let text = '';
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      text += new TextDecoder().decode(chunk);
      if (text.includes('"type":"ready"')) break;
    }
    stop.abort();
    for (const [, data] of text.matchAll(/^data: (.*)$/gm)) {
      const message = JSON.parse(data!);
      if (message.type === 'state') states[message.name.replace(/@default$/, '')] = message.value;
      if (message.type === 'hello') states.hello = message;
    }
    return states;
  }
}

export const chatFile = (home: string, id: string) => path.join(home, 'data', 'chats', `${id}.jsonl`);
export const linesOf = (home: string, id: string) =>
  readFileSync(chatFile(home, id), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as JournalLine);
export const chatOf = (home: string, id: string): Chat => linesOf(home, id).reduce(replay, EMPTY);
export const statusIn = (home: string, id: string) => statusOf(chatOf(home, id));
export const textOf = (chat: Chat, at = -1) => (chat.messages.at(at)?.parts ?? []).map((p) => (p.type === 'text' ? p.text : '')).join('');

export function writeFeature(folder: string, id: string, files: Record<string, string>, manifest: object = {}): string {
  const at = path.join(folder, id);
  mkdirSync(at, { recursive: true });
  if (!existsSync(path.join(at, 'feature.json')))
    writeFileSync(path.join(at, 'feature.json'), JSON.stringify({ id, name: id, description: '', api: 1, ...manifest }));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(at, name), text);
  return at;
}

export const DESKTOP = JSON.parse(readFileSync(path.join(import.meta.dir, '../products.json'), 'utf8')).desktop as string[];

/** A core in this process, without a program. */
export async function startCore({ release, home, ...options }: { release: string; home: string } & Partial<CoreOptions>) {
  const port = await freePort();
  const agents = new AgentProcesses();
  const url = `http://127.0.0.1:${port}`;
  const core = new Core({ release, version: '1', home, product: DESKTOP, token: 'owner', address: url, agents, agent: AGENT, build: bunBuild, ...options });
  await core.prepare();
  await core.start();
  const server = http.createServer(async (req, res) => {
    if (await core.handle(req, res)) return;
    res.writeHead(200, { 'content-type': 'text/html' }).end(readFileSync(path.join(release, 'window', 'index.html')));
  });
  server.listen(port, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const stop = async () => {
    await core.stop();
    server.closeAllConnections();
    server.close();
    // Whatever begins next in this process must not get the numbers of pipes that are still being closed.
    await agents.stopAll();
  };
  const owner = new Remote(url, 'owner');
  const say = async (text: string, chat?: string) => {
    const id = chat ?? (await owner.call<string>('chats.create', { folder: home, title: text }));
    const before = chatOf(home, id).messages.length;
    await owner.call('chats.send', { chat: id, text });
    await until(`an answer to ${text}`, () => chatOf(home, id).messages.length >= before + 2 && statusOf(chatOf(home, id)) === 'idle');
    return { id, answer: textOf(chatOf(home, id)) };
  };
  return { core, owner, url, stop, info: (id: string) => infoOf(owner, id), say };
}

export const infoOf = async (owner: Remote, id: string) => ((await owner.states())['base.features'] as FeatureInfo[]).find((f) => f.id === id);

/** Another login for an agent, which becomes the main one of the profile. Without a folder, Vibeness keeps it. */
export async function newLogin(owner: Remote, feature: string, { profile = 'default', name = 'Another', folder }: { profile?: string; name?: string; folder?: string } = {}): Promise<string> {
  const id = await owner.call<string>('base.logins.add', { feature, name, folder });
  await owner.call('base.logins.use', { id, profile, as: 'main' });
  return id;
}

/** What the button does: approves the version that the window shows. */
export async function accept(owner: Remote, id: string): Promise<void> {
  const { origin, offered } = await until(`${id} to be offered`, () => infoOf(owner, id));
  await owner.call('features.accept', { id, origin, hash: offered });
}

/** A feature with one tool, `<id>_say`. */
export const saying = (expression: string, imports = '') => ({
  'core.ts': `import { AgentTool, feature } from '@vibeness/sdk';\n${imports}\nexport default feature((v) => v.add(AgentTool, { description: '', input: {}, run: () => String(${expression}) }, { name: 'say' }));\n`,
});

/** Everything a client gets to see of a chat, as text. */
export async function journalText(client: Remote, chat: string, lines: number): Promise<string> {
  const stop = new AbortController();
  const response = await fetch(`${client.url}/journal?chat=${chat}&token=${client.token}`, { signal: stop.signal });
  let text = '';
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    text += new TextDecoder().decode(chunk);
    if (text.includes(`id: ${lines}\n`) && text.endsWith('\n\n')) break;
  }
  stop.abort();
  return text;
}

/** Opens a page of the settings, from wherever the window is. */
export async function openSettings(page: Page, name: string): Promise<void> {
  const pages = page.getByRole('navigation', { name: 'Settings' });
  // At the very beginning there are none yet, and the button does nothing.
  await until('the settings', async () => {
    if (await pages.isVisible()) return true;
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    return pages.isVisible();
  });
  await pages.getByRole('button', { name, exact: true }).click();
}
/** Opens a panel beside the chat. Its button may have the number of what waits. */
export async function openPanel(page: Page, name: string): Promise<void> {
  const choose = page.getByRole('button', { name: 'Choose a panel' });
  if (await choose.isVisible()) await choose.click();
  else await page.getByRole('button', { name: /^Show the panels/ }).click();
  const own = new RegExp(`^${name}(, \\d+)?$`);
  await page.getByRole('region', { name: 'Panels' }).getByRole('button', { name: own }).or(page.getByRole('menuitem', { name: own })).click();
}
export async function pickProfile(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: /^Profile: / }).click();
  await page.getByRole('menuitemradio', { name, exact: true }).click();
}
