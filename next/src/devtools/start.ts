/** What a dev server and the proxy have in common: a core for one project, the panel, and who may come near them. */
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import http, { type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Core, type CoreOptions } from '../base/core.ts';
import type { Build } from '../platform/builder.ts';
import { lockHome } from '../platform/lock.ts';
import { AgentProcesses } from '../program/agents.ts';
import type { Site } from '../sdk/internal.ts';

export const BASE = '/__vibeness';
/** What the page needs to load the script with the frame. */
export const SCRIPT = { src: `${BASE}/assets/inject.js`, 'data-panel': `${BASE}/panel` };

export interface DevtoolsOptions {
  /** One more than features bring, and the first. */
  agent?: CoreOptions['agent'];
  /**
   * Let the panel answer the agent, and the agent start in its usual mode. Then every script on the page, also one from
   * elsewhere, can do whatever the agent can.
   */
  trustPage?: boolean;
  /** Where chats are kept. Without it, a folder for this project in `~/.vibeness-next/devtools`. */
  home?: string;
  release?: string;
}

export interface Start extends DevtoolsOptions {
  project: string;
  /** Tools of the project run without a question. A dev server runs the code of its project anyway. */
  trustProject?: boolean;
  build: Build;
  say(text: string): void;
  /** Of the page around the panel, which decides what may be in it. */
  headers?: OutgoingHttpHeaders;
  /** What is known of the dev server. The home is not part of the project, wherever it is. */
  site?(home: string): Site;
}

interface Running {
  agents: AgentProcesses;
  /** Of the owner, of the panel, and of the frame with questions. They stay, so an open panel goes on after a change. */
  tokens: [string, string, string];
  home: string;
  unlock(): void;
  side: Side;
  core: Core;
  /** Ends its core and leaves the agents alone. */
  leave(): Promise<void>;
}
/** Vite reads this file again with its config, so this is kept once for all copies. By project: what runs, and how many servers use it. */
const kept = ((globalThis as any)[Symbol.for('vibeness.devtools')] ??= { all: new Map(), users: new Map(), live: new Set(), isWatched: false }) as { all: Map<string, Promise<Running>>; users: Map<string, number>; live: Set<Running>; isWatched: boolean };

export interface Devtools {
  /** Answers what is for DevTools. False for everything else. */
  handle(req: IncomingMessage, res: ServerResponse): Promise<boolean>;
  stop(): Promise<void>;
}

/** Begins at once and lets nobody wait: what arrives before the core is there waits for it. */
export function startDevtools(options: Start): Devtools {
  const { project } = options;
  let isOver = false;
  const own = begin(options, kept.all.get(project));
  kept.all.set(project, own);
  kept.users.set(project, (kept.users.get(project) ?? 0) + 1);
  own.catch((error) => options.say(`Vibeness could not start: ${error instanceof Error ? error.message : error}`));
  const page = own.then(({ tokens }) => panelPage(options, tokens[1])).catch(() => '');
  let told = false;
  return {
    async handle(req, res) {
      const at = req.url?.split('?')[0] ?? '';
      if (!at.startsWith(`${BASE}/`)) return false;
      // The dev server may say that every page on this computer can read what comes from it. Not this.
      for (const name of res.getHeaderNames()) if (name.startsWith('access-control-')) res.removeHeader(name);
      const no = refusal(req);
      if (no) {
        if (!told) options.say(`Vibeness is only for this computer, so it did not answer: ${no}`);
        told = true;
        res.writeHead(403, { 'content-type': 'text/plain' }).end(no);
        return true;
      }
      let core: Core;
      try {
        // Another server of the same project may have begun since: a framework can have two, and a changed config makes a new one.
        ({ core } = await (kept.all.get(project) ?? own));
      } catch {
        res.writeHead(503, { 'content-type': 'text/plain' }).end('Vibeness could not start. The dev server says why.');
        return true;
      }
      if (at === `${BASE}/panel`) {
        res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store', 'content-security-policy': HERE, ...pick(options.headers ?? {}, ['cross-origin-embedder-policy', 'cross-origin-resource-policy']) });
        res.end(await page);
      } else if (!(await core.handle(req, res, BASE))) res.writeHead(404).end();
      return true;
    },
    async stop() {
      if (isOver) return;
      isOver = true;
      const users = (kept.users.get(project) ?? 1) - 1;
      kept.users.set(project, users);
      // Another one uses it, or has taken over.
      if (users > 0) return;
      kept.users.delete(project);
      const last = kept.all.get(project);
      kept.all.delete(project);
      const mine = await last?.catch(() => null);
      if (!mine) return;
      await mine.leave();
      kept.live.delete(mine);
      mine.side.close();
      await mine.agents.stopAll();
      mine.unlock();
    },
  };
}

async function begin({ agent, trustPage = false, home: asked, release = fileURLToPath(new URL('..', import.meta.url)), project, trustProject = true, build, say, site }: Start, earlier: Promise<Running> | undefined): Promise<Running> {
  // After a change of its config, Vite begins anew before the server before is gone. Two cores would write the same
  // journals, so this one waits for that one, and takes over its agents.
  const before = await earlier?.catch(() => null);
  // Agents ask the next one.
  before?.side.pause();
  await before?.leave();
  if (before) kept.live.delete(before);
  const read = (file: string) => JSON.parse(readFileSync(path.join(release, file), 'utf8'));
  const { home, unlock } = before ?? (await findHome(asked, project, say));
  const side = before?.side ?? (await openSide());
  const agents = before?.agents ?? new AgentProcesses();
  const tokens = before?.tokens ?? (Array.from({ length: 3 }, () => randomBytes(24).toString('hex')) as Running['tokens']);
  const core = new Core({
    release,
    version: read('release.json').version,
    home,
    product: read('products.json').panel,
    project,
    trustProject,
    token: tokens[0],
    // Not that of the dev server: it may have another port than it was told, a certificate, or no port at all.
    address: side.url,
    agents,
    agent,
    moves: path.join(ofUser(), 'moves'),
    build,
    site: site?.(home),
  });
  let left: Promise<void> | null = null;
  const own: Running = {
    agents, tokens, home, unlock, side, core,
    leave: () =>
      (left ??= (async () => {
        await core.finishCalls(5_000);
        await core.stop();
      })()),
  };
  try {
    await core.prepare();
    await core.start();
  } catch (error) {
    side.close();
    await agents.stopAll();
    unlock();
    throw error;
  }
  // The page can get at this key, so it opens nothing but this project.
  core.admit({ kind: 'project', folder: project, answers: trustPage, askAt: trustPage ? undefined : `${side.url}/` }, tokens[1]);
  if (!trustPage) core.admit({ kind: 'project', folder: project, answers: true }, tokens[2]);
  side.serve(core, trustPage ? null : askPage(release, tokens[2]));
  kept.live.add(own);
  watchOver();
  return own;
}

// ── Where chats are kept ──

/** What the desktop of the user has, too: there, cores meet to hand over a chat. */
const ofUser = () => process.env.VIBENESS_NEXT_HOME ?? path.join(os.homedir(), '.vibeness-next');

/**
 * Not in the project: a dev server or another one may serve all that is there, and what was said to an agent is nobody's
 * business. There it could also be committed, or copied into an image.
 */
export function homeOf(project: string): string {
  const at = realpathSync(project);
  const name = path.basename(at).replace(/[^\w.-]+/g, '-') || 'project';
  return path.join(ofUser(), 'devtools', `${name}-${createHash('sha256').update(at).digest('hex').slice(0, 10)}`);
}

const trustedFile = () => path.join(ofUser(), 'devtools', 'trusted.json');
const trusted = (): string[] => {
  try {
    const all = JSON.parse(readFileSync(trustedFile(), 'utf8'));
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
};
/** Whether the user has said that the tools of this project may run without a dev server that runs its code anyway. */
export const isTrusted = (project: string): boolean => trusted().includes(realpathSync(project));
export function trust(project: string): void {
  mkdirSync(path.dirname(trustedFile()), { recursive: true });
  writeFileSync(trustedFile(), JSON.stringify([...new Set([...trusted(), realpathSync(project)])], null, 2), { mode: 0o600 });
}

/** Two never write in one home. A dev server that is just ending gets a moment; one that stays has the chats, and this one others. */
async function findHome(asked: string | undefined, project: string, say: Start['say']): Promise<Pick<Running, 'home' | 'unlock'>> {
  const first = path.resolve(project, asked ?? homeOf(project));
  for (let end = Date.now() + 2_500; ; await new Promise((r) => setTimeout(r, 100))) {
    try {
      return { home: first, unlock: lockHome(first) };
    } catch (error) {
      if (!/^Another Vibeness/.test((error as Error).message)) throw error;
      if (Date.now() > end) break;
    }
  }
  for (let n = 2; ; n++) {
    const home = `${first}-${n}`;
    try {
      const unlock = lockHome(home);
      say('Another dev server of this project is running, so Vibeness has other chats here than there.');
      return { home, unlock };
    } catch (error) {
      if (n === 20) throw error;
    }
  }
}

// ── Who may come near ──

/** Pages on this computer. Others could lead the user into clicking on what they cannot see. */
const HERE = "frame-ancestors 'self' http://localhost:* http://*.localhost:* http://127.0.0.1:* https://localhost:* https://*.localhost:* https://127.0.0.1:*";

/**
 * Why a request is not answered, or null. The panel comes with a key, so it is for browsers on this computer: not for the
 * network, when the dev server is open to it, and not for a website that leads its own name here.
 */
function refusal(req: IncomingMessage): string | null {
  const from = req.socket.remoteAddress ?? '';
  if (!/^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/.test(from)) return `a request from ${from}`;
  const host = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
  if (!isHere(host)) return `a page under the name ${host}`;
  // Another port is another site: whatever runs there has no business with the chats of this project.
  if (['cross-site', 'same-site'].includes(String(req.headers['sec-fetch-site'])) || (req.headers.origin && hostOf(req.headers.origin) !== req.headers.host)) return 'a request of another website';
  // A tunnel comes from this computer, and brings whoever has its address. One that does not say so cannot be told.
  const { forwarded, 'x-forwarded-for': by, 'x-forwarded-host': as } = req.headers;
  const names = [...[by, as].flatMap((v) => String(v ?? '').split(',')), ...[...String(forwarded ?? '').matchAll(/(?:for|host)="?([^;,"]+)/gi)].map((m) => m[1]!)].map((n) => n.trim()).filter(Boolean);
  const far = names.find((n) => !isHere(n.replace(/^::ffff:/, '').replace(/^::1$/, '[::1]').replace(/(?<!:):\d+$/, '').toLowerCase()));
  return far ? `a request that was passed on from ${far}` : null;
}

export const isHere = (host: string): boolean => /^(([\w-]+\.)*localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(host);
const hostOf = (origin: string): string | null => (URL.canParse(origin) ? new URL(origin).host : null);

const pick = (headers: OutgoingHttpHeaders, names: string[]) => Object.fromEntries(Object.entries(headers).filter(([name]) => names.includes(name.toLowerCase())));

/** For a script in a page: a `<` could end it. */
const asScript = (name: string, value: unknown) => `<script>window.${name} = ${JSON.stringify(value).replaceAll('<', '\\u003c')}</script>`;

const panelPage = ({ release = fileURLToPath(new URL('..', import.meta.url)), project }: Start, token: string) =>
  readFileSync(path.join(release, 'window', 'index.html'), 'utf8')
    .replaceAll('"/assets/', `"${BASE}/assets/`)
    .replace('<body>', () => `<body>${asScript('__VIBENESS__', { base: BASE, token, folder: project })}`);

/** Where the user answers the agent. The browser keeps scripts of the page out of there. It is for this project like the panel, and may answer. */
const askPage = (release: string, token: string) =>
  `<!doctype html><html lang="en" data-theme="vibeness" data-mode="dark"><head><meta charset="utf-8"><title>Vibeness asks</title><style>${readFileSync(path.join(release, 'window', 'window.css'), 'utf8')}</style></head><body>${asScript('__ASK__', { token })}<script src="/assets/ask.js"></script></body></html>`;

interface Side {
  url: string;
  serve(core: Core, ask: string | null): void;
  /** Until the next core is there, everybody waits. */
  pause(): void;
  close(): void;
}

/** An address of its own, for agents and for their questions. It stays while cores change. */
async function openSide(): Promise<Side> {
  let host = '';
  let core: Core | null = null;
  let ask: string | null = null;
  let go = () => {};
  let ready = Promise.resolve();
  const server = http.createServer(async (req, res) => {
    // A website could lead its own name here.
    if (req.headers.host !== host) return void res.writeHead(403).end();
    await ready;
    if (ask && req.method === 'GET' && req.url?.startsWith('/?')) {
      res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store', 'content-security-policy': HERE, 'cross-origin-embedder-policy': 'require-corp', 'cross-origin-resource-policy': 'cross-origin' });
      return void res.end(ask);
    }
    if (!(await core?.handle(req, res))) res.writeHead(404).end();
  });
  await new Promise<void>((resolve, reject) => void server.once('error', reject).listen(0, '127.0.0.1', resolve));
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: `http://${host}`,
    serve: (next, page) => {
      core = next;
      ask = page;
      go();
    },
    pause: () => {
      ready = new Promise((r) => (go = r));
    },
    close: () => {
      go();
      server.close();
      server.closeAllConnections();
    },
  };
}

// ── A process that belongs to somebody else ──

/** An error in a feature must not end the dev server, and its agents must not outlive it. Everything else is as it would be without us. */
function watchOver(): void {
  if (kept.isWatched) return;
  kept.isWatched = true;
  process.on('exit', () => {
    for (const { agents } of kept.live) void agents.stopAll();
  });
  for (const event of ['uncaughtException', 'unhandledRejection'] as const)
    process.on(event, (error: unknown) => {
      if ([...kept.live].some(({ core }) => core.blame(error)) || process.listenerCount(event) > 1) return;
      console.error(error);
      process.exit(1);
    });
}
