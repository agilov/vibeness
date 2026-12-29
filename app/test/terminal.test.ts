import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { Program } from '../src/program/program.ts';
import { AGENT, drop, freePort, PLAIN_SHELL, releases, Remote, temp, until, writeFeature, openPanel, openSettings, pickProfile } from './help.ts';

const SHOTS = process.env.SHOTS;
const usual = process.env.SHELL;
let folder: string;
let one: string;
let two: string;
let browser: Browser;
let program: Program;
let owner: Remote;
let home: string;
let port: number;
let count = 0;

beforeAll(async () => {
  folder = realpathSync(temp());
  process.env.SHELL = PLAIN_SHELL;
  ({ one, two } = await releases(folder));
  browser = await chromium.launch();
}, 30_000);
afterAll(async () => {
  await browser.close();
  process.env.SHELL = usual;
  drop(folder);
});
beforeEach(async () => {
  port = await freePort();
  home = path.join(folder, `home-${++count}`);
  program = new Program({ unsigned: true, home, release: one, port, agent: AGENT });
  await program.start();
  owner = new Remote(program.url, program.token);
});
afterEach(async () => {
  for (const context of browser.contexts()) await context.close();
  await program.stop();
});

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `terminal-${name}.png`) });
};
async function open() {
  const context = await browser.newContext({ viewport: { width: 1200, height: 760 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('ERR_') && problems.push(m.text()));
  await page.goto(`${program.url}/#${program.token}`);
  // Its feature is there.
  await page.getByRole('button', { name: 'Show the panels' }).click();
  await page.getByRole('button', { name: 'Terminal' }).waitFor();
  await page.getByRole('button', { name: 'Hide the panels' }).click();
  return { page, problems };
}
/** What is on the screen, without the ends of lines that are only the width. */
const rows = (page: Page) => page.locator('.xterm-rows > div').allInnerTexts().then((all) => all.map((row) => row.replaceAll('\u00a0', ' ').trimEnd()).filter(Boolean));
const sees = (page: Page, row: string | RegExp) => until(`${row} in the terminal`, async () => (await rows(page)).some((r) => (typeof row === 'string' ? r === row : row.test(r)))).catch(async (e: Error) => {
  throw new Error(`${e.message}\n${(await rows(page)).join('\n')}`);
});
const press = async (page: Page, text: string) => {
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
};
const toggle = (page: Page) => page.keyboard.press('ControlOrMeta+j');
const tabs = (page: Page) => page.getByRole('tab');
const shellsOf = async (profile = 'default') => ((await owner.states())[profile === 'default' ? 'terminal.shells' : `terminal.shells@${profile}`] ?? []) as Array<{ id: string; ended?: string }>;

test('typing, output, tabs, restart and close', async () => {
  const { page, problems } = await open();
  await toggle(page);
  await sees(page, '$');
  await press(page, 'pwd; echo "$((40 + 2)) $TERM"');
  await sees(page, '42 xterm-256color');
  await sees(page, realpathSync('/tmp'));
  // Many letters in a hurry stay in their order.
  const long = Array.from({ length: 300 }, (_, i) => i).join('');
  await press(page, `echo ${long} | cksum`);
  await sees(page, Bun.spawnSync(['sh', '-c', `echo ${long} | cksum`]).stdout.toString().trim());

  await page.getByRole('button', { name: 'New shell' }).click();
  await until('two tabs', async () => (await tabs(page).count()) === 2);
  await until('an empty screen', async () => (await rows(page)).join() === '$');
  await press(page, 'printf "\\033[32mgreen\\033[0m and \\033[1;34mblue\\033[0m\\n"; exit 3');
  await sees(page, '[Ended (3)]');
  await tabs(page).nth(1).getByText('ended').waitFor();
  await shot(page, 'ended');
  await page.getByRole('button', { name: 'Restart' }).click();
  await until('a new shell', async () => (await rows(page)).join() === '$');
  expect(await tabs(page).count()).toBe(2);
  expect(await tabs(page).nth(1).getAttribute('aria-selected')).toBe('true');
  await press(page, 'echo again');
  await sees(page, 'again');
  // The first one has kept what it said.
  await tabs(page).first().click();
  await sees(page, '42 xterm-256color');

  const [first] = await shellsOf();
  await page.getByRole('button', { name: 'Close tmp' }).first().click();
  await until('one tab', async () => (await tabs(page).count()) === 1);
  expect((await shellsOf()).map((s) => s.id)).not.toContain(first!.id);
  // With the last one, the drawer goes, too.
  await page.getByRole('button', { name: 'Close tmp' }).click();
  await page.getByRole('region', { name: 'Terminal' }).waitFor({ state: 'detached' });
  expect(await shellsOf()).toEqual([]);
  expect(problems).toEqual([]);
}, 40_000);

test('what is typed arrives once and in its order, whatever the way there does', async () => {
  const { page } = await open();
  await toggle(page);
  await sees(page, '$');
  let count = 0;
  await page.route('**/call', async (route) => {
    if (!route.request().postData()!.includes('terminal.write')) return route.continue();
    count++;
    // Every other is slow. Among the letters, one answer is lost, and one request does not even arrive.
    if (count % 2) await Bun.sleep(120);
    if (count === 8) await route.fetch();
    return count === 8 || count === 10 ? route.abort() : route.continue();
  });
  await page.keyboard.type('echo abcdefghijklmnopqrstuvwxyz0123456789', { delay: 30 });
  await page.keyboard.press('Enter');
  await sees(page, 'abcdefghijklmnopqrstuvwxyz0123456789');
  expect(count).toBeGreaterThan(10);
  await page.unrouteAll({ behavior: 'wait' });
}, 20_000);

test('the panel: button, keys, the keyboard goes back, width', async () => {
  const { page, problems } = await open();
  const message = page.getByLabel('Message', { exact: true });
  const drawer = page.getByRole('region', { name: 'Terminal' });
  await message.fill('a draft');
  await toggle(page);
  await sees(page, '$');
  await press(page, 'stty size');
  await sees(page, /^\d+ \d+$/);
  await shot(page, 'drawer');
  await toggle(page);
  await drawer.waitFor({ state: 'detached' });
  await page.keyboard.type(', longer');
  expect((await message.innerText()).trim()).toBe('a draft, longer');
  // The same shell, by the button.
  const [shell] = await shellsOf();
  await openPanel(page, 'Terminal');
  await sees(page, /^\d+ \d+$/);
  expect((await shellsOf()).map((s) => s.id)).toEqual([shell!.id]);

  let asked = 0;
  const lines = async () => {
    const mark = `size-${++asked} `;
    await press(page, `echo "size-$((${asked - 1} + 1)) $(stty size)"`);
    return Number((await until('the size', async () => (await rows(page)).find((r) => r.startsWith(mark)))).split(' ')[2]);
  };
  const before = await lines();
  const grip = page.getByRole('separator', { name: 'Width of the panel' });
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + 4, 300);
  await page.mouse.down();
  await page.mouse.move(box.x - 150, 300, { steps: 5 });
  await page.mouse.up();
  await page.locator('.xterm').click();
  await Bun.sleep(200);
  const after = await lines();
  expect(after).toBeGreaterThan(before + 5);
  await grip.press('ArrowRight');
  await grip.press('ArrowRight');
  await page.locator('.xterm').click();
  await Bun.sleep(200);
  expect(await lines()).toBeLessThan(after);
  // In the colours of the theme.
  const background = () => page.locator('.xterm-scrollable-element').evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(await background()).toBe('rgb(11, 11, 16)');
  await page.evaluate(() => void (document.documentElement.dataset.theme = 'codex'));
  await until('the other theme', async () => (await background()) === 'rgb(13, 13, 13)');
  await page.evaluate(() => void (document.documentElement.dataset.mode = 'light'));
  await shot(page, 'light');
  expect(problems).toEqual([]);
}, 40_000);

test('a command runs on while the core changes; nothing is missing or shown twice', async () => {
  const { page, problems } = await open();
  await page.evaluate(() => void ((window as any).same = true));
  await toggle(page);
  await sees(page, '$');
  await press(page, 'i=0; while [ $i -lt 60 ]; do i=$((i+1)); echo "n$i"; sleep 0.05; done; echo done-$i');
  await sees(page, 'n5');
  const pid = program.running!.pid;
  expect(await program.use(two)).toBe(true);
  expect(program.running!.pid).not.toBe(pid);
  await sees(page, 'done-60');
  // More than fits: the whole buffer is read by scrolling up.
  const all = new Set<string>();
  const order: string[] = [];
  await page.locator('.xterm').hover();
  for (let i = 0; i < 40; i++) {
    const now = (await rows(page)).filter((r) => /^n\d+$/.test(r));
    expect(new Set(now).size).toBe(now.length);
    for (const row of now) if (!all.has(row)) all.add(row), order.push(row);
    await page.mouse.wheel(0, -100);
    await Bun.sleep(20);
  }
  expect(all.size).toBe(60);
  // What is typed while there is no core arrives with the next one, in its order.
  await page.getByRole('button', { name: 'New shell' }).click();
  await until('an empty screen', async () => (await rows(page)).join() === '$');
  const change = program.use(one);
  await page.keyboard.type('echo abcdefghijklmnopqrstuvwxyz0123456789', { delay: 25 });
  expect(await change).toBe(true);
  await page.keyboard.press('Enter');
  await sees(page, 'abcdefghijklmnopqrstuvwxyz0123456789');
  expect(await page.evaluate(() => (window as any).same)).toBe(true);
  expect(problems).toEqual([]);
}, 40_000);

test('after loading the window again everything is there, and old questions are not answered again', async () => {
  const { page, problems } = await open();
  await toggle(page);
  await sees(page, '$');
  // A program asks where the cursor is; the terminal answers as if somebody had typed it.
  await press(page, `printf '\\033[6n'; IFS= read -rs -d R place; echo "answer \${#place}"`);
  await sees(page, /^answer [1-9]/);
  await press(page, 'KEPT=yes; echo set');
  await sees(page, 'set');
  for (const change of [false, true]) {
    if (change) expect(await program.use(two)).toBe(true);
    await page.reload();
    await sees(page, /^answer [1-9]/);
    await Bun.sleep(300);
    expect((await rows(page)).at(-1)).toBe('$');
    // Only the user gives it the keyboard.
    expect(await page.evaluate(() => document.activeElement!.closest('.term'))).toBeNull();
  }
  await page.locator('.xterm').click();
  await press(page, 'echo "kept $KEPT"');
  await sees(page, 'kept yes');
  expect(await shellsOf()).toHaveLength(1);

  // Two windows show the same shell.
  const { page: other } = await open();
  await toggle(other);
  await sees(other, 'kept yes');
  await press(other, 'echo from-the-other');
  await sees(page, 'from-the-other');
  expect(problems).toEqual([]);

  // Shells end with the program, and their tabs with them.
  await program.stop();
  program = new Program({ unsigned: true, home, release: one, port, agent: AGENT });
  await program.start();
  owner = new Remote(program.url, program.token);
  const { page: later } = await open();
  await toggle(later);
  await until('a new prompt', async () => (await rows(later)).join() === '$');
  expect(await tabs(later).count()).toBe(1);
}, 40_000);

test('each profile has its shells, with its logins and its folder', async () => {
  const work = await owner.call<string>('profiles.add', { name: 'Work' });
  const at = path.join(folder, 'the work');
  mkdirSync(at, { recursive: true });
  await owner.call('profiles.change', { id: work, folder: at });
  await owner.call('settings.set', { feature: 'claude', name: 'login', value: 'own' }, work);
  const { page, problems } = await open();
  const pick = async (to: string) => {
    await pickProfile(page, to);
  };
  await toggle(page);
  await sees(page, '$');
  await press(page, 'echo personal');
  await sees(page, 'personal');
  await pick('Work');
  await page.getByRole('tab', { name: 'the work' }).waitFor();
  await until('an empty screen', async () => (await rows(page)).join() === '$');
  await page.locator('.xterm').click();
  await press(page, 'basename "$PWD"; case "$CLAUDE_CONFIG_DIR" in */private/claude) echo its own login;; esac');
  await sees(page, 'its own login');
  await sees(page, path.basename(at));
  await shot(page, 'profile');
  await pick('Personal');
  await sees(page, 'personal');
  expect(await tabs(page).count()).toBe(1);
  // No way from one profile to the shells of another, nor for a page.
  const [mine] = await shellsOf();
  await expect(owner.call('terminal.write', { id: mine!.id, text: 'x' }, work)).rejects.toThrow('no such shell');
  await expect(owner.call('terminal.close', { id: mine!.id }, work)).rejects.toThrow('no such shell');

  // A chat has a folder of its own.
  const other = path.join(folder, 'project');
  mkdirSync(other);
  await owner.call('chats.create', { folder: other, title: 'Elsewhere' });
  await page.getByRole('button', { name: 'idle Elsewhere' }).click();
  await page.getByRole('button', { name: 'New shell' }).click();
  await page.getByRole('tab', { name: 'project' }).waitFor();
  expect(problems).toEqual([]);
}, 40_000);

test('it can be off, comes back with its shells, and two windows open only one', async () => {
  const place = { folder, cols: 80, rows: 20 };
  await Promise.all([1, 2, 3].map(() => owner.call('terminal.first', place)));
  expect(await shellsOf()).toHaveLength(1);
  const { page, problems } = await open();
  await toggle(page);
  await sees(page, '$');
  await press(page, 'KEPT=yes; echo set');
  await sees(page, 'set');
  await owner.call('features.set', { id: 'terminal', on: false });
  await page.getByRole('region', { name: 'Terminal' }).waitFor({ state: 'detached' });
  await page.getByRole('region', { name: 'Panels' }).getByRole('button', { name: 'Notes' }).waitFor();
  expect(await page.getByRole('button', { name: 'Terminal' }).count()).toBe(0);
  await owner.call('features.set', { id: 'terminal', on: true });
  await page.locator('.xterm').click();
  await press(page, 'echo "kept $KEPT"');
  await sees(page, 'kept yes');
  expect(problems).toEqual([]);
}, 30_000);

test('another feature has a command run, and hears of its end', async () => {
  writeFeature(path.join(home, 'user-features'), 'asks', {
    'ui.tsx': `import { feature, useLive } from '@vibeness/sdk/window';
      import { Page } from '@vibeness/sdk/window';
      import { Shell } from '@vibeness/sdk/window';
      import { useState } from 'react';
      export default feature((v) => v.add(Page, { title: 'Asks', icon: () => null, render: () => {
        const shell = useLive(v.read(Shell));
        const [said, say] = useState('nothing yet');
        return <button onClick={() => shell!.value.run('echo "it ran: $((6 * 7))"; read -r x').then(() => say('it is over'))}>{shell ? said : 'no terminal'}</button>;
      } }, { name: 'page' }));`,
  });
  const { origin, offered } = await until('the offer', async () => (await owner.states())['base.features'].find((f: any) => f.id === 'asks' && f.offered) as { origin: string; offered: string });
  await owner.call('features.accept', { id: 'asks', origin, hash: offered });
  const { page, problems } = await open();
  await openSettings(page, 'Asks');
  await page.getByRole('button', { name: 'nothing yet' }).click();
  await sees(page, 'it ran: 42');
  // Typed once, and only when the shell was ready.
  expect((await rows(page))[0]).toStartWith('$ echo "it ran');
  expect(await tabs(page).count()).toBe(1);
  expect(await page.getByRole('button', { name: 'nothing yet' }).count()).toBe(1);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'it is over' }).waitFor();
  await tabs(page).getByText('ended').waitFor();
  await shot(page, 'command');
  await owner.call('features.set', { id: 'terminal', on: false });
  await page.getByRole('button', { name: 'no terminal' }).waitFor();
  expect(problems).toEqual([]);
}, 30_000);
