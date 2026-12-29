/**
 * Vibeness for whoever works on it, with Web DevTools in it: `bun run dev [--window] [--port <n>] [--home <folder>] [--agent "<command>"]`.
 *
 * A change in the code becomes a new release, and the core is changed under the open window and the agents. The home is
 * `~/.vibeness-dev`, so the application can be open beside it. Web DevTools run a release of their own, built at the start: a mistake in the
 * code does not take away the chat in which it is put right. The tool "Development" takes the new one, and opens a sandbox.
 * `--window` opens the window of the application instead of leaving that to a browser.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, watch, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hashOf } from '../src/platform/builder.ts';
import { watchFolder } from '../src/platform/watch.ts';
import { Program } from '../src/program/program.ts';
import { lockHome } from '../src/platform/lock.ts';
import { startProxy } from '../src/devtools/proxy.ts';
import { siteOf } from './dev/site.ts';
import { openWindow } from './dev/window.ts';

const ROOT = path.join(import.meta.dir, '..');
const REPO = path.join(ROOT, '..');
const option = (name: string) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : undefined);
const port = Number(option('port') ?? 1520);
/** Of this one alone: a second one on another port, such as that of the tests, takes nothing away from it. */
const DEV = path.join(ROOT, 'dist', 'dev', String(port));
const home = path.resolve(option('home') ?? path.join(os.homedir(), '.vibeness-dev'));
/** One more beside the real ones, here and in Web DevTools. */
const [command, ...args] = option('agent')?.split(' ') ?? [];
const more = command ? { command, args } : undefined;
/** What Web DevTools and the application use. */
const usual = process.env.VIBENESS_HOME ?? path.join(os.homedir(), '.vibeness');

let count = 0;
let trouble: string | null = null;
let toolsTrouble: string | null = null;
/** Of the code that is on its way into the window. */
let version = '';
/** In its own process: this one would keep the modules it has read before. */
async function build(kind: 'app' | 'devtools'): Promise<string | null> {
  const name = `dev-${++count}`;
  const out = path.join(DEV, 'releases', `${Date.now()}-${count}`);
  const child = Bun.spawn(['bun', path.join(ROOT, 'scripts/release.ts'), '--out', out, '--version', name, ...(kind === 'app' ? ['--dev'] : [])], { stdout: 'ignore', stderr: 'pipe' });
  const [said, code] = await Promise.all([new Response(child.stderr).text(), child.exited]);
  const wrong = code === 0 ? null : said.trim().split('\n').slice(0, 30).join('\n').slice(0, 3_000);
  if (wrong) console.error(wrong);
  if (kind === 'app') [trouble, version] = [wrong, name];
  else toolsTrouble = wrong;
  return wrong ? null : out;
}

// Before anything is deleted: another one may be at work here.
mkdirSync(home, { recursive: true, mode: 0o700 });
try {
  lockHome(home)();
  Bun.listen({ hostname: '127.0.0.1', port, socket: { data() {} } }).stop(true);
} catch (error) {
  console.error(/^Another/.test((error as Error).message) ? (error as Error).message : `Port ${port} is taken. Is another \`bun run dev\` running?`);
  process.exit(1);
}
rmSync(DEV, { recursive: true, force: true });
const [release, tools] = await Promise.all([build('app'), build('devtools')]);
if (!release || !tools) process.exit(1);

// A chat goes from one to another through this folder: from here to Web DevTools, and to the application.
mkdirSync(path.join(usual, 'moves'), { recursive: true, mode: 0o700 });
// The program would go on with the release of the last time, if that is still there.
rmSync(path.join(home, 'release.json'), { force: true });
const meets = path.join(home, 'moves');
if (lstatSync(meets, { throwIfNoEntry: false })?.isSymbolicLink()) rmSync(meets);
if (!existsSync(meets)) symlinkSync(path.join(usual, 'moves'), meets);

const programOf = (at: string, on: number, agent?: { command: string; args: string[] }) => new Program({ release: current, home: at, port: on, agent, token: 'dev', unsigned: true, log: (text) => console.error(`[program] ${text}`) });
let current = release;
const free = () => {
  const server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
  server.stop(true);
  return server.port;
};
const program = programOf(home, free(), more);
await program.start();

let going = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let turn = Promise.resolve();
const site = siteOf((at) => fetch(program.url + at.split('?')[0], { headers: { 'x-token': program.token } }).then((r) => (r.ok ? r.text() : '')), () => going > 0 || timer !== undefined, () => trouble);
const proxy = await startProxy({ target: program.url, port, project: REPO, trust: true, trustPage: true, release: tools, site, agent: more });
const address = `http://127.0.0.1:${port}/#${program.token}`;

/** Nobody may wait for it for ever: what does not start is told, and the last good one stays. */
const inTurn = (work: () => Promise<unknown>) => {
  going++;
  turn = turn.then(work).then(() => {}, (error) => console.error(error)).finally(() => void going--);
  return turn;
};
const watched = [path.join(ROOT, 'src'), path.join(ROOT, 'features'), path.join(REPO, 'packages/ui/src')];
/** The disk also tells of what was changed before, or was only touched. */
const codeNow = () => hashOf(readFileSync(path.join(ROOT, 'products.json'), 'utf8'), ...watched.flatMap((folder) => [...new Bun.Glob('**/*').scanSync(folder)].sort().flatMap((file) => [file, readFileSync(path.join(folder, file), 'latin1')])));
let code = codeNow();
const changed = () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    void inTurn(async () => {
      const now = codeNow();
      if (now === code) return;
      code = now;
      const next = await build('app');
      if (!next) return;
      if (!(await program.use(next))) {
        trouble = 'It was built, and the new core did not start. The terminal of `bun run dev` says why.';
        return;
      }
      if (sandbox) await sandbox.program.use(next);
      rmSync(current, { recursive: true, force: true });
      current = next;
      site.changed();
      console.log(`Changed to ${version}`);
    });
  }, 150);
};
for (const folder of watched) watchFolder(folder, changed);
watch(path.join(ROOT, 'products.json'), changed);

// ── A place to try things, with an agent that does what a message says ──

let sandbox: { program: Program; url: string; stop(): Promise<void> } | null = null;
async function openSandbox(anew: boolean): Promise<string> {
  if (sandbox && !anew) return sandbox.url;
  await sandbox?.stop();
  sandbox = null;
  const at = path.join(DEV, 'sandbox');
  rmSync(at, { recursive: true, force: true });
  const shop = path.join(at, 'acme-shop');
  mkdirSync(path.join(shop, 'src'), { recursive: true });
  writeFileSync(path.join(shop, 'README.md'), '# Acme shop\n');
  writeFileSync(path.join(shop, 'src/cart.ts'), 'export const total = (prices: number[]) => prices.reduce((sum, price) => sum + price, 0);\n');
  await Bun.spawn(['git', 'init', '-q', '-b', 'main'], { cwd: shop }).exited;
  const own = programOf(path.join(at, 'home'), free(), { command: 'node', args: [path.join(ROOT, 'test/fake-agent.mjs'), '--offers', 'config'] });
  await own.start();
  const front = await startProxy({ target: own.url, port: 0, project: REPO, trust: true, trustPage: true, release: toolsNow, site, agent: more });
  const call = (action: string, args: object) => fetch(`${own.url}/call`, { method: 'POST', headers: { 'x-token': own.token }, body: JSON.stringify({ action, args }) }).then(async (r) => ((await r.json()) as { result: string }).result);
  for (const [title, text] of [['Explain the cart', 'edit src/cart.ts'], ['A team at work', 'team'], ['Run the tests', 'permit command'], ['Change the cart', `permit edit ${path.join(shop, 'src/cart.ts')}`]] as const)
    await call('chats.send', { chat: await call('chats.create', { folder: shop, title, agent: 'base.custom' }), text });
  sandbox = { program: own, url: front.url.replace('localhost', '127.0.0.1') + `#${own.token}`, stop: async () => (await front.stop(), await own.stop()) };
  return sandbox.url;
}

// ── For the tool in `.vibeness/features/dev` ──

let toolsNow = tools;
export interface Dev {
  state(): { code: 'current' | 'waiting' | 'broken'; version: string; trouble: string | null; sandbox: string | null };
  restart(): Promise<void>;
  renew(): void;
  sandbox(anew: boolean): Promise<string>;
}
const dev: Dev = {
  state: () => ({ code: going > 0 || timer ? 'waiting' : trouble ? 'broken' : 'current', version, trouble: trouble ?? (toolsTrouble && `Web DevTools:\n${toolsTrouble}`), sandbox: sandbox?.url ?? null }),
  restart: () => inTurn(async () => void (await program.use(current))),
  /** Not waited for: whoever asks ends with it. */
  renew: () =>
    void inTurn(async () => {
      const next = await build('devtools');
      if (!next) return;
      toolsNow = next;
      // The one before stays on the disk until the end: the panel may still load from it.
      await proxy.renew(next);
    }),
  sandbox: async (anew) => {
    let url = '';
    let wrong: unknown = null;
    // One after the other, also with the changes of the code.
    await inTurn(async () => {
      url = await openSandbox(anew).catch((error) => ((wrong = error), ''));
    });
    if (wrong) throw wrong;
    return url;
  },
};
(globalThis as Record<symbol, unknown>)[Symbol.for('vibeness.dev')] = dev;

console.log(`\n  ${address}\n  Your data of development is in ${home}\n`);
let ending = false;
const end = async () => {
  if (ending) process.exit(1);
  ending = true;
  window?.kill();
  await Promise.allSettled([sandbox?.stop(), proxy.stop()]);
  await program.stop();
  rmSync(DEV, { recursive: true, force: true });
  process.exit(0);
};
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void end());
let window: Bun.Subprocess | undefined;
if (process.argv.includes('--window')) {
  window = await openWindow(address);
  // Closed by hand: a dev server that nobody sees any more would only stay by mistake.
  void window.exited.then(end);
}
