/**
 * An artificial user: `bun run user <person> [--as <name of the folder>] [--browser chromium] [--model <model>] [--turns <n>] [--app <folder of an app>]`. A model gets what is on the
 * screen as text, says what the person does, and notes what is wrong or missing. Real agents work in the chats, with your logins and
 * a little of your limits.
 *
 * All of it is in `~/.vibeness-user/<person>`: a home of its own without your chats, settings, instructions and connected services.
 * Agents may only do there what `rules.ts` lets the user allow. Claude is also kept from writing elsewhere by the system.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statfsSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, webkit } from 'playwright';
import { statusOf, type Chat } from '../../src/base/chat.ts';
import { chatOf, freePort } from '../help.ts';
import { look, settled, type Seen } from './eyes.ts';
import { PEOPLE } from './people.ts';
import { refusesAsk, refusesCommand } from './rules.ts';

const option = (name: string) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : undefined);
const person = PEOPLE.find((p) => p.id === process.argv[2]);
if (!person) throw new Error(`Who? ${PEOPLE.map((p) => p.id).join(', ')}`);
const model = option('model') ?? 'gemini-4-neon-medium';
const turns = Number(option('turns') ?? person.turns);
const given = path.resolve(option('app') ?? path.join(import.meta.dir, '../../dist/app/Vibeness Next.app'));
const REAL = os.homedir();
const ALL = path.join(REAL, '.vibeness-user');
const root = path.join(ALL, option('as') ?? person.id);
// A copy, outside of the folders that the agents may not see, and nobody builds another one there meanwhile.
const app = path.join(ALL, 'app/Vibeness Next.app');
if (option('app') || !existsSync(app)) {
  rmSync(app, { recursive: true, force: true });
  cpSync(given, app, { recursive: true, verbatimSymlinks: true });
}

// ── The place ──

// What the agents need is fetched once for all: half a gigabyte for each.
const { bavail, bsize } = statfsSync(REAL);
if (bavail * bsize < 5e9) throw new Error('There is too little room on the disk');

rmSync(root, { recursive: true, force: true });
const home = path.join(root, 'home');
const out = path.join(root, 'out');
const eye = path.join(root, 'eye');
for (const at of [home, out, path.join(root, 'bin'), path.join(root, 'tmp'), path.join(root, 'eye')]) mkdirSync(at, { recursive: true });
const earlier = person.after && path.join(ALL, person.after, 'home');
if (earlier && existsSync(earlier)) {
  for (const name of ['work', '.vibeness-next', '.claude', '.claude.json', '.codex/sessions']) if (existsSync(path.join(earlier, name))) cpSync(path.join(earlier, name), path.join(home, name), { recursive: true, verbatimSymlinks: true });
  // Claude Code calls its folders by the way to the project.
  const called = (at: string) => at.replace(/[^a-zA-Z0-9]/g, '-');
  const projects = path.join(home, '.claude/projects');
  for (const name of existsSync(projects) ? readdirSync(projects) : []) if (name.includes(called(earlier))) renameSync(path.join(projects, name), path.join(projects, name.replace(called(earlier), called(home))));
  // Chats and copies name the folder that they were made in.
  const moved = (at: string): void => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const file = path.join(at, entry.name);
      if (entry.isDirectory()) moved(file);
      else if (entry.isFile() && /\.(json|jsonl|toml)$|^(gitdir|\.git|config)$/.test(entry.name)) {
        const text = readFileSync(file, 'utf8');
        if (text.includes(earlier)) writeFileSync(file, text.replaceAll(earlier, home));
      }
    }
  };
  moved(home);
}
const work = path.join(home, 'work');
const git = (at: string, ...args: string[]) => Bun.spawnSync(['git', '-c', 'user.name=Mia', '-c', 'user.email=mia@example.com', ...args], { cwd: at });
if (!existsSync(work)) {
  const files: Record<string, string> = {
    'shop/package.json': '{ "name": "shop", "type": "module", "scripts": { "test": "node --test" } }\n',
    'shop/README.md': '# Shop\n\nA small shop.\n',
    'shop/src/cart.js': "import { discountOf } from './discount.js';\n\n/** Lines are { price, count } with prices in cents. */\nexport function total(lines, code) {\n  const sum = lines.reduce((all, line) => all + line.price * line.count, 0);\n  return sum - discountOf(code) * sum;\n}\n\nexport const shown = (cents) => `$${(cents / 100).toFixed(2)}`;\n",
    'shop/src/discount.js': "const CODES = { SPRING10: 10, FRIEND25: 25 };\n\n/** The share that is taken off. */\nexport const discountOf = (code) => CODES[code] ?? 0;\n",
    'shop/src/index.js': "import { shown, total } from './cart.js';\n\nconst cart = [{ price: 1999, count: 2 }, { price: 500, count: 1 }];\nconsole.log('Without a code:', shown(total(cart)));\nconsole.log('With SPRING10:', shown(total(cart, 'SPRING10')));\n",
    'shop/test/cart.test.js': "import assert from 'node:assert';\nimport test from 'node:test';\nimport { total } from '../src/cart.js';\n\ntest('adds up the lines', () => assert.equal(total([{ price: 100, count: 3 }]), 300));\n",
    'texts/draft.md': '# Почему мы разучились ждать\n\nКогда-то письмо шло две недели, и никто не считал это задержкой. Сегодня мы нервничаем, если ответа нет две минуты. В этой статье я хочу очень подробно, внимательно и не торопясь рассказать о том, как так вышло, почему это важно и что с этим, собственно говоря, можно было бы попробовать сделать.\n\nВо-первых, следует отметить, что ожидание раньше было частью самого разговора. Во-вторых, следует отметить, что оно давало время подумать. В-третьих, следует отметить, что мы об этом забыли.\n',
    'texts/ideas.txt': 'статья про очереди\nстатья про тишину\n',
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
    writeFileSync(path.join(work, name), text);
  }
  git(path.join(work, 'shop'), 'init', '-q', '-b', 'main');
  git(path.join(work, 'shop'), 'add', '-A');
  git(path.join(work, 'shop'), 'commit', '-qm', 'A small shop');
}
writeFileSync(path.join(home, '.gitconfig'), '[user]\n\tname = Mia\n\temail = mia@example.com\n[init]\n\tdefaultBranch = main\n');
writeFileSync(path.join(home, '.zshrc'), "PS1='%1~ %# '\n");
// The logins stay where they are. Nothing else of the real home is here.
mkdirSync(path.join(home, 'Library'), { recursive: true });
if (!existsSync(path.join(home, 'Library/Keychains'))) symlinkSync(path.join(REAL, 'Library/Keychains'), path.join(home, 'Library/Keychains'));
if (person.agents.includes('codex')) {
  mkdirSync(path.join(home, '.codex'), { recursive: true });
  if (!existsSync(path.join(home, '.codex/auth.json'))) symlinkSync(path.join(REAL, '.codex/auth.json'), path.join(home, '.codex/auth.json'));
}
// The agents ask before they do something. By default they would not: Claude Code begins in the mode `auto`.
mkdirSync(path.join(home, '.claude'), { recursive: true });
writeFileSync(path.join(home, '.claude/settings.json'), JSON.stringify({ model: 'haiku', permissions: { defaultMode: 'default' } }));
if (person.agents.includes('codex')) writeFileSync(path.join(home, '.codex/config.toml'), 'model = "gpt-5.6-luna"\nmodel_reasoning_effort = "low"\nsandbox_mode = "read-only"\napproval_policy = "on-request"\n');
const stub = (name: string, text: string) => {
  writeFileSync(path.join(root, 'bin', name), text);
  chmodSync(path.join(root, 'bin', name), 0o755);
};
for (const name of person.agents) symlinkSync(realpathSync(path.join(REAL, '.local/bin', name)), path.join(root, 'bin', name));
for (const name of ['node', 'bun', 'npm', 'npx']) if (Bun.which(name)) symlinkSync(realpathSync(Bun.which(name)!), path.join(root, 'bin', name));
// Nothing opens on the screen of whoever sleeps beside this computer. The dialog for a folder takes the project.
stub('open', `#!/bin/sh\necho "open $@" >> ${out}/opened.log\n`);
stub('osascript', `#!/bin/sh\necho "dialog" >> ${out}/opened.log\nsleep 0.4\necho "${path.join(work, person.id === 'writer' ? 'texts' : 'shop')}/"\n`);

const box = path.join(root, 'box.sb');
writeFileSync(
  box,
  `(version 1)\n(allow default)\n(deny file-write* (subpath "${REAL}"))\n(allow file-write* (subpath "${root}") (subpath "${ALL}/npm"))\n(deny file-read* (subpath "${REAL}/Documents") (subpath "${REAL}/Desktop") (subpath "${REAL}/Downloads") (subpath "${REAL}/.ssh") (subpath "${REAL}/.claude") (subpath "${REAL}/.vibeness-next") (subpath "${REAL}/.vibeness"))\n(allow file-read* (subpath "${app}"))\n(deny process-exec (literal "/usr/bin/open") (literal "/usr/bin/osascript"))\n`,
);

// ── The program ──

const port = await freePort();
const shop = path.join(work, 'shop');
if (person.web) {
  const files: Record<string, string> = {
    'package.json': '{ "name": "shop", "private": true, "type": "module", "scripts": { "dev": "vite", "test": "node --test" } }\n',
    'vite.config.js': "import { defineConfig } from 'vite';\nimport { vibenessWebDevtools } from '@vibeness/devtools';\n\nexport default defineConfig({ plugins: [vibenessWebDevtools()] });\n",
    'index.html': '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Shop</title><link rel="stylesheet" href="/src/style.css"></head>\n<body><div id="app"></div><script type="module" src="/src/main.js"></script></body>\n</html>\n',
    'src/style.css': 'body { margin: 0; font: 16px/1.5 system-ui; color: #223; background: #f6f6f2; }\nmain { max-width: 720px; margin: 40px auto; }\n.line { display: flex; gap: 12px; align-items: center; padding: 12px; margin-bottom: 8px; background: white; border-radius: 8px; }\n.line b { flex: 1; }\n.total { font-size: 24px; color: #bbb; text-align: right; }\n',
    'src/main.js': "import { shown, total } from './cart.js';\n\nconst cart = [{ name: 'Tea', price: 1999, count: 2 }, { name: 'Cup', price: 500, count: 1 }];\nlet code = '';\n\nfunction draw() {\n  document.querySelector('#app').innerHTML = `<main><h1>Your cart</h1>\n    ${cart.map((l, i) => `<div class=\"line\"><b>${l.name}</b><button data-less=\"${i}\">-</button>${l.count}<button data-more=\"${i}\">+</button><span>${shown(l.price * l.count)}</span></div>`).join('')}\n    <label>Code <input id=\"code\" value=\"${code}\"></label>\n    <p class=\"total\">Total ${shown(total(cart, code))}</p></main>`;\n  document.querySelectorAll('[data-more]').forEach((b) => (b.onclick = () => (cart[b.dataset.more].count++, draw())));\n  document.querySelectorAll('[data-less]').forEach((b) => (b.onclick = () => (cart[b.dataset.less].count--, draw())));\n  document.querySelector('#code').onchange = (e) => ((code = e.target.value), draw());\n}\ndraw();\n",
    '.gitignore': 'node_modules\n',
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(shop, name), text);
  const modules = path.join(import.meta.dir, '../../../node_modules');
  mkdirSync(path.join(shop, 'node_modules/@vibeness'), { recursive: true });
  symlinkSync(path.join(modules, 'vite'), path.join(shop, 'node_modules/vite'));
  // Built with `bun run devtools --out ~/.vibeness-user/devtools`.
  cpSync(path.join(ALL, 'devtools'), path.join(shop, 'node_modules/@vibeness/devtools'), { recursive: true });
  git(shop, 'add', '-A');
  git(shop, 'commit', '-qm', 'The shop as a page');
  appendFileSync(box, `(allow file-read* (subpath "${realpathSync(modules)}"))\n(allow file-read-metadata (subpath "${REAL}/Documents"))\n`);
}
const command = person.web
  ? [path.join(root, 'bin/node'), path.join(import.meta.dir, '../../../node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort']
  : [path.join(app, 'Contents/MacOS/vibeness-next'), '--release', path.join(app, 'Contents/Resources/release'), '--port', String(port)];
// Codex has a wall of its own, and the system allows no wall inside of another.
const [first, ...rest] = person.agents.includes('codex') ? command : ['/usr/bin/sandbox-exec', '-f', box, ...command];
const program = spawn(first!, rest, {
  cwd: person.web ? shop : work,
  env: { HOME: home, USER: os.userInfo().username, LOGNAME: os.userInfo().username, PATH: `${root}/bin:/usr/bin:/bin:/usr/sbin:/sbin`, TMPDIR: path.join(root, 'tmp'), SHELL: '/bin/zsh', LANG: 'en_US.UTF-8', VIBENESS_CLOUD_URL: 'http://127.0.0.1:9', npm_config_cache: path.join(ALL, 'npm') },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let printed = '';
for (const stream of [program.stdout, program.stderr]) stream.on('data', (d) => {
  printed += d;
  appendFileSync(path.join(out, 'program.log'), d);
});
const end = Date.now() + 20_000;
const ready = person.web ? /ready in/ : /http:\/\/\S+#\w+/;
while (!ready.test(printed) && Date.now() < end) await Bun.sleep(100);
const address = ready.test(printed) ? (person.web ? `http://127.0.0.1:${port}/` : ready.exec(printed)![0]) : null;
if (!address) throw new Error(`It did not start: ${printed.slice(0, 500)}`);

// The window on a Mac is WebKit.
const browser = await (option('browser') === 'chromium' || person.web ? chromium : webkit).launch();
const context = await browser.newContext({ viewport: person.window ?? { width: 1280, height: 800 }, colorScheme: person.light ? 'light' : 'dark' });
// Nothing but the program.
await context.route((url) => url.hostname !== '127.0.0.1' && url.hostname !== 'localhost', (route) => route.abort());
const page = await context.newPage();
page.setDefaultTimeout(4_000);
const log = (kind: string, value: object) => appendFileSync(path.join(out, 'log.jsonl'), `${JSON.stringify({ at: Date.now(), turn, kind, ...value })}\n`);
let turn = 0;
/** What nobody sees, but is wrong. */
page.on('pageerror', (e) => log('page-error', { text: `${e.message}\n${e.stack?.slice(0, 600)}` }));
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && log('console', { text: m.text().slice(0, 600) }));
page.on('response', (r) => r.status() >= 400 && void r.text().then((text) => log('refused', { url: r.url().replace(/token=\w+/, 'token=…'), asked: r.request().postData()?.slice(0, 300), status: r.status(), text: text.slice(0, 300) }), () => {}));
// Whoever adds a file has a picture and a text at hand.
page.on('filechooser', (chooser) => void chooser.setFiles([path.join(work, 'shop/README.md'), path.join(eye, 'screen.png')].slice(0, chooser.isMultiple() ? 2 : 1)).catch(() => {}));
context.on('page', (other) => {
  if (other === page) return;
  log('new-page', { url: other.url() });
  void other.close();
});
await page.goto(address);
await settled(page);

// ── The hands ──

const vibeness = path.join(home, '.vibeness-next');
const roots = [realpathSync(work), path.join(realpathSync(home), '.vibeness-next/files/tasks/copies')];
/** That of the app, and one for each project with Web DevTools. */
const homes = () => [vibeness, ...(existsSync(path.join(vibeness, 'devtools')) ? readdirSync(path.join(vibeness, 'devtools')).map((n) => path.join(vibeness, 'devtools', n)) : [])];
const chats = (): Chat[] =>
  homes().flatMap((at) => {
    const folder = path.join(at, 'data/chats');
    return existsSync(folder) ? readdirSync(folder).filter((n) => n.endsWith('.jsonl')).flatMap((n) => { try { return [chatOf(at, n.slice(0, -6))]; } catch { return []; } }) : [];
  });
/** Whatever the reason: no agent works on that does not ask. */
async function keepTight(): Promise<void> {
  // There, the core itself sees to it.
  if (person!.web) return;
  for (const chat of chats()) {
    const mode = chat.options.find((o) => o.kind === 'mode')?.current;
    if (!mode || ['default', 'plan', 'read-only', 'ask'].includes(mode)) continue;
    const token = address!.split('#')[1]!;
    const tell = (action: string, args: object) => fetch(`${address!.split('#')[0]}call`, { method: 'POST', headers: { 'x-token': token }, body: JSON.stringify({ action, args, profile: chat.profile }) });
    log('loose', { chat: chat.title, mode });
    if (chat.run?.working) await tell('chats.stop', { chat: chat.id });
    const tight = chat.options.find((o) => o.kind === 'mode')!.choices.find((c) => ['default', 'read-only', 'ask'].includes(c.id));
    if (tight) await tell('chats.configure', { chat: chat.id, option: chat.options.find((o) => o.kind === 'mode')!.id, value: tight.id });
  }
}
const watch = setInterval(() => void keepTight().catch(() => {}), 700);
/** Modes in which an agent would no longer ask. */
const LOOSE = /bypass|dangerous|skip.*permission|full access|don.?t ask|accept edits|auto.?(mode|accept|edit)|^auto\b|yolo|workspace.write|^agent\b/i;
const SECRET = new RegExp([os.userInfo().username, '[\\w.+-]+@(?!example)[\\w-]+\\.\\w+'].join('|'), 'gi');
/** What goes to the model: no names or addresses of the one whose computer this is. */
const clean = (text: string) => text.replaceAll(home, '~').replaceAll(REAL, '/Users/me').replace(SECRET, 'me');

/** Why this is not pressed, or null. */
function refusesPress(label: string, inAsk: boolean, card: string): string | null {
  if (!inAsk) {
    if (LOOSE.test(label)) return 'You do not want an agent that no longer asks you.';
    if (/^sign in|^log in|sign out|log out/i.test(label)) return 'You do not sign in or out anywhere today.';
    return null;
  }
  for (const chat of chats()) for (const ask of chat.asks) {
    const chosen = ask.options.find((o) => o.name === label);
    if (!chosen || !card.includes(ask.title.slice(0, 40).trim())) continue;
    if (chosen.kind?.startsWith('reject')) return null;
    if (chosen.kind !== 'allow_once') return 'You allow things only once, never for good.';
    // Codex says only beside the question which files it is about.
    const files = chat.messages.flatMap((m) => m.parts).flatMap((p) => (p.type === 'tool' && !['completed', 'failed'].includes(p.status) ? (p.diffs ?? []) : [])).map((d) => d.path);
    const why = refusesAsk({ ...ask, input: ask.input ?? (files.length > 0 ? { changes: Object.fromEntries(files.map((f) => [f, 1])) } : undefined) }, roots, realpathSync(chat.folder));
    log('asked', { title: ask.title, kind: ask.kind, input: JSON.stringify(ask.input)?.slice(0, 500), why });
    return why && `You do not dare to allow that: ${why}. Reject it, or ask the agent for another way.`;
  }
  return 'You are not sure what this would allow, so you leave it.';
}

interface Action {
  do: string;
  n?: number;
  to?: number;
  text?: string;
  keys?: string;
  seconds?: number;
  x?: number;
  y?: number;
}

const inTerminal = () => page.evaluate(() => document.activeElement?.closest('.term, .xterm') != null);
let typedInTerminal = '';

async function act(a: Action, seen: Seen): Promise<string> {
  const thing = a.n === undefined ? undefined : seen.things[a.n];
  if (a.n !== undefined && !thing) return `There is no [${a.n}] on the screen.`;
  const target = (thing?.frame ?? page).locator(`[data-eye="${a.n}"]`);
  if (person!.keysOnly && ['click', 'double', 'right', 'hover', 'drag'].includes(a.do)) return 'You have no mouse. Use the keyboard.';
  switch (a.do) {
    case 'click': case 'double': case 'right': {
      if (!thing) return 'Say what to press.';
      const card = thing.inAsk ? await target.evaluate((e) => ((e.closest('.dt-perm-card') ?? e.closest('section') ?? document.body) as HTMLElement).innerText) : '';
      const why = refusesPress(thing.label, thing.inAsk, card);
      if (why) return why;
      await target.click({ button: a.do === 'right' ? 'right' : 'left', clickCount: a.do === 'double' ? 2 : 1, timeout: 2_500 });
      return 'ok';
    }
    case 'hover':
      await target.hover({ timeout: 2_500 });
      await page.waitForTimeout(700);
      return 'ok';
    case 'drag':
      await target.dragTo((seen.things[a.to ?? -1]?.frame ?? page).locator(`[data-eye="${a.to}"]`), { timeout: 4_000 });
      return 'ok';
    case 'type': {
      const text = a.text ?? '';
      if (thing && !person!.keysOnly) await target.click({ timeout: 2_500 });
      if (await inTerminal()) {
        const [line, ...more] = `${typedInTerminal}${text}`.split('\n');
        if (more.some((m) => m.trim())) return 'One command at a time in the terminal.';
        const why = line!.trim() && refusesCommand(line!.trim().replace(/(^|\s)~(?=\/|\s|$)/g, `$1${realpathSync(home)}`), roots, roots[0]!);
        if (why) return `You do not type that into a terminal: ${why}.`;
        typedInTerminal = more.length ? '' : line!;
      }
      if ((text.length > 400 || text.includes('\n')) && !(await inTerminal())) await page.evaluate((t) => {
        const data = new DataTransfer();
        data.setData('text/plain', t);
        document.activeElement?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      }, text);
      else await page.keyboard.type(text, { delay: 8 });
      return 'ok';
    }
    case 'clear':
      if (thing && !person!.keysOnly) await target.click({ timeout: 2_500 });
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.press('Backspace');
      return 'ok';
    case 'press': {
      const said: string[] = [];
      for (const key of (a.keys ?? '').split(/\s+/).filter(Boolean).slice(0, 12)) {
        // Enter on a button is a click.
        if (/^(Enter|Space| )$/.test(key)) {
          const on = await page.evaluate(() => {
            const e = document.activeElement as HTMLElement | null;
            const card = e?.closest('.dt-perm-card') as HTMLElement | null;
            return e?.matches('button, [role=button], [role^=menuitem], [role=option]') ? { label: e.innerText.replace(/\s+/g, ' ').trim() || (e.getAttribute('aria-label') ?? ''), inAsk: card !== null, card: card?.innerText ?? '' } : null;
          });
          const why = on && refusesPress(on.label, on.inAsk, on.card);
          if (why) return why;
          if (await inTerminal()) typedInTerminal = '';
        }
        if ((await inTerminal()) && /ArrowUp|Tab|Control\+(?!c|d|l)/i.test(key)) return 'In the terminal, you type whole commands.';
        await page.keyboard.press(key.replace(/^(Cmd|Ctrl|Mod)\+/i, 'ControlOrMeta+').replace(/^Esc$/i, 'Escape').replace(/^Space$/, ' '));
        await page.waitForTimeout(60);
      }
      return said.join(' ') || 'ok';
    }
    case 'scroll':
      await target.evaluate((e, by) => {
        const area = /(auto|scroll)/.test(getComputedStyle(e).overflowY) ? e : (e.closest('[data-eye]') ?? e);
        area.scrollBy({ top: by });
      }, a.y ?? 500);
      return 'ok';
    case 'wait': {
      const until = Date.now() + Math.min(150, Math.max(1, a.seconds ?? 60)) * 1000;
      const begun = Date.now();
      await page.waitForTimeout(1_000);
      // Until every agent is done, or wants to know something.
      while (Date.now() < until && (a.seconds ?? 60) > 10) {
        const now = chats().map(statusOf);
        if (now.includes('asks') || !now.includes('working')) break;
        await page.waitForTimeout(1_000);
      }
      if ((a.seconds ?? 60) <= 10) await page.waitForTimeout(((a.seconds ?? 1) - 1) * 1000);
      return `waited ${Math.round((Date.now() - begun) / 1000)} s`;
    }
    case 'reload':
      await page.reload();
      return 'ok';
    case 'resize':
      await page.setViewportSize({ width: Math.max(420, Math.min(1800, a.x ?? 1280)), height: Math.max(400, Math.min(1100, a.y ?? 800)) });
      return 'ok';
    case 'look':
      return 'ok';
    default:
      return `You cannot do “${a.do}”.`;
  }
}

// ── The head ──

interface Note {
  kind: string;
  title: string;
  detail: string;
  how_bad?: number;
}
interface Answer {
  feeling?: string;
  actions?: Action[];
  notes?: Note[];
  memory?: string;
  done?: boolean;
}

const RULES = `You are an artificial user who tries a real program, so that its makers learn what is wrong with it and what would be better. Stay in your role the whole time. You do not see any code and may not look for any: use no tools and read no files, except a picture when you are told its name.

After each of your turns you get what is on the screen, from top to bottom, as text: “[7] button “Save”” is something you can use, with its number. “only an icon (its tooltip: …)” is a button without words: you see a small picture, and its tooltip only after you hover. Numbers change with every screen.

Answer with ONE JSON object and nothing else:
{"feeling": "what you think right now, one sentence", "actions": [ up to 4 ], "notes": [ only what is new ], "memory": "what you have done, learned and still want to do, at most 900 characters", "done": false}

Actions: {"do":"click","n":7} · {"do":"double","n":7} · {"do":"right","n":7} · {"do":"hover","n":7} · {"do":"type","n":3,"text":"…"} (a click first; without n into what has the keyboard; it does not send) · {"do":"clear","n":3} · {"do":"press","keys":"Enter"} (several with spaces: "Tab Tab Enter", "Mod+k", "Shift+Tab", "Alt+ArrowUp") · {"do":"scroll","n":12,"y":600} · {"do":"drag","n":4,"to":9} · {"do":"wait","seconds":90} (ends sooner when the agents are done or ask something) · {"do":"resize","x":700,"y":600} · {"do":"reload"} · {"do":"look"} (you get a picture of the screen with the next turn)
They are done one after the other; if one fails or the numbers could have changed, look at the screen first.

Notes are what all of this is for. {"kind":"problem"|"confusing"|"ugly"|"idea"|"good", "title":"short", "detail":"what you did, what you expected, what happened, exact words from the screen; for an idea: what it would do for you and why", "how_bad":1..5}
- Note only what you have really seen or missed. If you are not sure, try it again first. Never repeat a note.
- Be concrete, not polite. “It works well” is no note. An idea says which moment made you want it.
- The person who talks to the agents writes short messages: agents cost money. Ask for small things.
- An agent asks before it does something. Read it, then allow it once or reject it.

Not today: Vibeness Cloud, remote hosts over SSH, signing in or out. Look at these pages if you like, but do not connect anything.`;

let conversation: string | null = null;
let used = { input: 0, cached: 0, output: 0, calls: 0 };

async function think(prompt: string): Promise<Answer> {
  for (let attempt = 0; ; attempt++) {
    const args = ['-p', prompt, '--model', model, '--output-format', 'json', '--disable-slash-commands', '--print-timeout', '150s', ...(conversation ? ['--conversation', conversation] : [])];
    const child = Bun.spawn(['agy', ...args], { cwd: eye, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' });
    const text = await new Response(child.stdout).text();
    await child.exited;
    let said: any = null;
    try {
      said = JSON.parse(text.trim().split('\n').at(-1)!);
      used = { input: used.input + said.usage.input_tokens, cached: used.cached + said.usage.cache_read_tokens, output: used.output + said.usage.output_tokens, calls: used.calls + 1 };
      if (said.status !== 'SUCCESS') throw new Error(said.error ?? said.status);
      conversation = said.conversation_id;
      const found = /\{[\s\S]*\}/.exec(said.response)?.[0];
      return JSON.parse(found!) as Answer;
    } catch (error) {
      log('head-failed', { text: `${error}`.slice(0, 300), said: (said?.response ?? text).slice(0, 300) });
      if (/quota|limit|exhaust|429/i.test(`${said?.error} ${text.slice(0, 500)}`) || attempt === 3) throw new Error(`The model does not answer: ${said?.error ?? text.slice(0, 300)}`);
      await Bun.sleep(3_000 * (attempt + 1));
      if (said?.status === 'SUCCESS') prompt = 'That was no valid JSON. Answer again with one JSON object only, as described at the beginning.';
    }
  }
}

const notes: Array<Note & { turn: number }> = [];
let memory = '';
let results = '';
let dialogs = 0;
let wantsPicture = true;
const RENEW = 22;
const began = Date.now();
try {
  for (turn = 1; turn <= turns; turn++) {
    const seen = await look(page);
    const shot = `${String(turn).padStart(3, '0')}.png`;
    // The address of the account is covered in pictures, too. It is only on the page of features.
    await page.screenshot({ path: path.join(out, shot), mask: [page.locator('.mgr-about, .mgr-login span').filter({ hasText: /@/ })], maskColor: '#777' }).catch(() => {});
    if (wantsPicture) cpSync(path.join(out, shot), path.join(eye, 'screen.png'));
    if ((turn - 1) % RENEW === 0) conversation = null;
    const start = conversation
      ? ''
      : `${RULES}\n\nWho you are: ${person.who}\nThe window is ${page.viewportSize()!.width} by ${page.viewportSize()!.height}. You have ${turns} turns in all; this is turn ${turn}.${person.keysOnly ? ' You have no mouse: click, hover and drag do not work for you.' : ''}\n${memory ? `What you remember: ${memory}\nWhat you have noted already: ${notes.map((n) => n.title).join('; ')}\n` : ''}\n`;
    const left = turns - turn;
    const last = left === 0 ? '\nThis is your last turn. No actions. In your notes, say the three things that would have to change before you would use this every day, and the best idea you have for it, as notes of kind "problem" or "idea"; in "feeling", would you use it again and why.' : left === 6 ? '\nSix turns are left. Go where you have not been yet.' : '';
    const answer = await think(clean(`${start}${results ? `What came of it:\n${results}\n\n` : ''}The screen now${wantsPicture ? ' (a picture of it is in the file screen.png in this folder: look at it, it shows how things look)' : ''}:\n${seen.text.slice(0, 9_000)}${last}`));
    if (answer.memory) memory = answer.memory.slice(0, 1_200);
    for (const note of answer.notes ?? []) {
      notes.push({ ...note, turn });
      log('note', { note });
    }
    log('turn', { feeling: answer.feeling, actions: answer.actions, shot });
    console.log(`${turn}/${turns} ${answer.feeling ?? ''}${(answer.notes ?? []).map((n) => `\n    * ${n.kind}: ${n.title}`).join('')}`);
    wantsPicture = false;
    results = '';
    if (left === 0 || (answer.done && turn > turns * 0.7)) break;
    for (const action of (answer.actions ?? []).slice(0, 4)) {
      const from = Date.now();
      let said: string;
      try {
        said = await act(action, seen);
      } catch (error) {
        said = `That did not work: ${error instanceof Error ? error.message.split('\n')[0] : error}`;
      }
      if (/^(click|press)$/.test(action.do)) await page.waitForTimeout(500);
      const opened = existsSync(path.join(out, 'opened.log')) ? readFileSync(path.join(out, 'opened.log'), 'utf8').split('\n').length : 0;
      if (opened > dialogs) {
        dialogs = opened;
        await page.waitForTimeout(1_500);
        said += readFileSync(path.join(out, 'opened.log'), 'utf8').trim().endsWith('dialog') ? ' (the usual dialog of macOS for a folder opened, and you chose your project in it)' : ' (something opened outside of the app, such as the browser or another program; you came back)';
      }
      await settled(page).catch(() => {});
      log('did', { action, said, ms: Date.now() - from });
      results += `${JSON.stringify(action).slice(0, 160)}: ${said}\n`;
      if (action.do === 'look') wantsPicture = true;
      if (!/^(ok|waited)/.test(said)) break;
    }
    if (turn % 9 === 0) wantsPicture = true;
  }
} catch (error) {
  log('ended', { text: String(error) });
  console.log(`Ended: ${error}`);
}
const all = chats();
writeFileSync(path.join(out, 'result.json'), JSON.stringify({ person: person.id, model, turns: turn, minutes: Math.round((Date.now() - began) / 60_000), used, notes, chats: all.map((c) => ({ title: c.title, agent: c.agent, status: statusOf(c), messages: c.messages.length, mode: c.options.find((o) => o.kind === 'mode')?.current, errors: c.messages.flatMap((m) => m.error ?? []) })) }, null, 1));
console.log(JSON.stringify(used), `${notes.length} notes`);
clearInterval(watch);
await browser.close();
program.kill();
await new Promise((r) => (program.exitCode === null ? program.once('exit', r) : r(null)));
