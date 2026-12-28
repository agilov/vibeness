/**
 * Pictures of the window, in a home of its own and with the fake agent: nothing of a running `bun run dev` is touched.
 *
 *   bun run shot                     every screen
 *   bun run shot welcome chat        some of them
 *   options: --light  --theme claude|codex|antigravity  --size 1280x720  --out <folder>
 */
import { chromium, type Page } from 'playwright';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GuestClient } from '../../packages/testkit/src/guest-client.ts';
import { startRelay } from '../../packages/testkit/src/relay.ts';
import { AGENT, freePort, Remote, repository, until } from '../test/help.ts';
import { Program } from '../src/program/program.ts';
import { buildRelease } from './release.ts';

const args = process.argv.slice(2);
const option = (name: string) => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? undefined : args.splice(at, 2)[1];
};
const light = args.includes('--light');
const [width, height] = (option('size') ?? '1280x720').split('x').map(Number) as [number, number];
const theme = option('theme') ?? 'vibeness';
const folder = mkdtempSync(path.join(os.tmpdir(), 'vibeness-next-shot-'));
const out = path.resolve(option('out') ?? mkdtempSync(path.join(os.tmpdir(), 'vibeness-shots-')));
mkdirSync(out, { recursive: true });

const settings = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name }).click();
};
const openChat = (page: Page, title: string) => page.getByRole('button', { name: `idle ${title}`, exact: true }).click();
const ends: Array<() => unknown> = [];
/** Websites behind a relay of their own on this computer: one that has access, one that asks, and a link. */
const websites = async (core: Remote) => {
  if (ends.length > 0) return;
  const relay = await startRelay();
  ends.push(() => relay.stop());
  for (const [origin, isAllowed] of [['https://editor.example.com', true], ['https://studio.example.org', false], ['https://maps.example.net', null]] as const) {
    const { id, link } = await core.call('websites.link', { origin, relay: relay.url, agent: 'claude.agent' });
    if (isAllowed === null) continue;
    void GuestClient.connect(link, { origin }).then((guest) => ends.unshift(() => guest.close()), () => {});
    await until(origin, async () => (await core.states())['websites.all'].some((a: { id: string; state: string }) => a.id === id && a.state === 'asks'));
    if (isAllowed) await core.call('websites.allow', { id });
  }
  await core.call('chats.create', { folder: path.join(folder, 'acme-shop'), title: 'editor.example.com', from: { kind: 'guest', site: 'https://editor.example.com' } });
};
const menu = (page: Page, name: RegExp) => page.locator('.choices').getByRole('button', { name }).click();

const SCREENS: Record<string, (page: Page, core: Remote) => Promise<unknown>> = {
  welcome: async () => {},
  agents: (page) => menu(page, /^Agent/),
  models: (page) => menu(page, /^Model/),
  profiles: (page) => page.getByRole('button', { name: /^Profile:/ }).click(),
  search: async (page) => {
    await page.keyboard.press('ControlOrMeta+k');
    await page.getByRole('combobox', { name: 'Search' }).fill('cart');
    await page.getByRole('option').first().waitFor();
  },
  chat: (page) => openChat(page, 'Explain the cart'),
  panels: async (page) => {
    await openChat(page, 'Explain the cart');
    await page.getByRole('button', { name: 'Show the panels' }).click();
  },
  asks: (page) => page.getByRole('button', { name: 'asks Run the tests' }).click(),
  terminal: async (page) => {
    await openChat(page, 'Explain the cart');
    await page.keyboard.press('ControlOrMeta+j');
    await page.locator('.xterm').waitFor();
    await page.waitForTimeout(600);
  },
  tasks: async (page, core) => {
    await openChat(page, 'Explain the cart');
    await core.call('tasks.add', { folder: path.join(folder, 'acme-shop'), title: 'Round the total', brief: 'count 3', scope: 'src' }).catch((e) => console.error(String(e)));
    await page.getByRole('button', { name: /^Show the panels/ }).click();
    await page.getByRole('region', { name: 'Panels' }).getByRole('button', { name: /^Tasks/ }).click();
    await page.waitForTimeout(200);
  },
  features: async (page) => {
    await settings(page, 'Features');
    await page.getByRole('button', { name: 'Claude Code' }).click();
  },
  design: (page) => settings(page, 'Design System'),
  profile: (page) => settings(page, 'Profiles'),
  websites: async (page, core) => {
    await websites(core);
    await settings(page, 'Websites');
  },
  'website-chat': async (page, core) => {
    await websites(core);
    await openChat(page, 'editor.example.com');
  },
};

const wanted = args.filter((a) => !a.startsWith('--'));
for (const name of wanted) if (!SCREENS[name]) throw new Error(`No screen ${name}. There are: ${Object.keys(SCREENS).join(', ')}`);

const release = await buildRelease(path.join(folder, 'release'), 'shot');
const project = repository(path.join(folder, 'acme-shop'), { 'src/cart.ts': 'export const total = 1;\n', 'README.md': 'A shop\n' });
const program = new Program({ home: path.join(folder, 'home'), release, port: await freePort(), agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'] } });
// The shell of whoever takes the pictures is their own matter.
writeFileSync(path.join(folder, '.bash_profile'), "PS1='acme-shop $ '\n");
Object.assign(process.env, { SHELL: '/bin/bash', HOME: folder, BASH_SILENCE_DEPRECATION_WARNING: '1' });
await program.start();
const core = new Remote(program.url, program.token);
await core.call('profiles.change', { id: 'default', folder: project });
const chat = async (title: string, texts: string[]) => {
  const id = await core.call<string>('chats.create', { folder: project, title, agent: 'base.custom' });
  for (const text of texts) {
    await core.call('chats.send', { chat: id, text });
    await until(title, async () => ((await core.states())['base.chats'] as Array<{ id: string; status: string }>).find((c) => c.id === id && c.status !== 'working'));
  }
};
await chat('Fix checkout total', ['hello']);
await chat('Run the tests', ['ask']);
await chat('Explain the cart', ['How does the cart work?', 'edit src/cart.ts', 'plan', 'run bun test']);

const browser = await chromium.launch();
let failed = false;
for (const [name, go] of Object.entries(SCREENS)) {
  if (wanted.length > 0 && !wanted.includes(name)) continue;
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  page.setDefaultTimeout(4_000);
  page.on('pageerror', (e) => console.error(`${name}: ${e.message}`));
  await page.addInitScript((look) => localStorage.setItem('vibeness:appearance:v3', look), JSON.stringify({ mode: light ? 'light' : 'dark', theme }));
  await page.goto(`${program.url}/#${program.token}`);
  await page.getByLabel('Message', { exact: true }).waitFor();
  try {
    await go(page, core);
  } catch (error) {
    failed = true;
    console.error(`${name}: ${error instanceof Error ? error.message.split('\n')[0] : error}`);
  }
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(out, `${name}.png`) });
  console.log(path.join(out, `${name}.png`));
  await context.close();
}
await browser.close();
await program.stop();
for (const end of ends) await end();
rmSync(folder, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
