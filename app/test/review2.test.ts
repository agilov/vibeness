/** What a second review of the work after 54e4a72 has found. Each of these fails until it is mended. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { generateKeyPairSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { nextStep } from '../src/base/acp.ts';
import { EMPTY, replay, type Chat, type ChatEvent } from '../src/base/chat.ts';
import { PROTOCOL } from '../src/program/messages.ts';
import { Program } from '../src/program/program.ts';
import { folderOf, install, pack, publicOf, seal } from '../src/program/releases.ts';
import { ChatIndex, type ChatSource } from '../features/search/chat-index.ts';
import { AGENT, drop, freePort, openPanel, openSettings, pickProfile, releases, startCore, temp, until } from './help.ts';

let folder: string;
let release: string;
beforeAll(async () => void ({ one: release } = await releases((folder = temp()))), 20_000);
afterAll(() => drop(folder));

// ── The program ──

test('a core that dies while the next one gets ready leaves only one behind', async () => {
  const home = path.join(folder, 'two-cores');
  const key = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const pids = path.join(folder, 'live-cores');
  writeFileSync(pids, '');
  /** As little of a core as the program needs. It writes down that it is the one that may write. */
  const make = (version: string, afterMs: number) => {
    const at = path.join(folder, `small-${version}`);
    mkdirSync(path.join(at, 'core'), { recursive: true });
    writeFileSync(path.join(at, 'core', 'main.js'), `import { appendFileSync } from 'node:fs';
process.on('message', ({ type }) => {
  if (type === 'go') { appendFileSync(${JSON.stringify(pids)}, process.pid + '\\n'); process.send({ type: 'live', port: 9 }); }
  if (type === 'stop') process.exit(0);
});
process.on('disconnect', () => process.exit(0));
setInterval(() => process.send({ type: 'alive' }), 100);
setTimeout(() => process.send({ type: 'prepared' }), ${afterMs});`);
    writeFileSync(path.join(at, 'release.json'), JSON.stringify({ version, protocol: PROTOCOL }));
    seal(at, key);
    return at;
  };
  const program = new Program({ home, release: make('1.0.0', 0), key: publicOf(key), port: await freePort() });
  await program.start();
  const isAlive = (pid: number) => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  try {
    install(pack(make('1.1.0', 600)), home, { key: publicOf(key) }, '1.0.0');
    const changed = program.use(folderOf(home, '1.1.0'));
    await Bun.sleep(200);
    process.kill(program.running!.pid, 'SIGKILL');
    await changed;
    // Whatever waits in turn has had its time.
    await Bun.sleep(1_500);
    const alive = readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number).filter(isAlive);
    expect(alive).toHaveLength(1);
  } finally {
    await program.stop();
    for (const pid of readFileSync(pids, 'utf8').split('\n').filter(Boolean).map(Number)) if (isAlive(pid)) process.kill(pid, 'SIGKILL');
  }
}, 15_000);

test('a shell that takes its time does not keep the window from opening', async () => {
  // Shells for people do not end with the signal that a timeout sends: zsh and bash ignore it.
  const shell = path.join(folder, 'slow-shell');
  writeFileSync(shell, `#!/bin/sh\ntrap '' TERM\nfor i in 1 2 3 4 5 6 7; do sleep 1; done\n`);
  chmodSync(shell, 0o755);
  const child = Bun.spawn([process.execPath, '-e', `const { readShellPath } = await import(${JSON.stringify(path.join(import.meta.dir, '../src/platform/packaged.ts'))}); const t = performance.now(); readShellPath(${JSON.stringify(shell)}); console.log(performance.now() - t); process.exit(0)`], { stdout: 'pipe' });
  expect(Number(await new Response(child.stdout).text())).toBeLessThan(4_000);
}, 15_000);

// ── An agent that begins anew ──

let runs = 0;
/** The chat after these events, each in a line of its own. */
const after = (chat: Chat, ...events: ChatEvent[]) => events.reduce((now, e) => replay(now, { n: 1, at: 1, events: [e] }), chat);
/** One that was held with a process that has ended since, whose session is not known any more. */
const held = (answer = 'The password is swordfish') =>
  after(EMPTY, { type: 'created', id: 'c', folder: '/tmp', title: 'c' }, { type: 'user', id: 'u1', text: 'first', context: [] }, { type: 'start', run: 'r0' }, { type: 'ready' }, { type: 'session', id: 's0' }, { type: 'out', what: 'prompt', user: 'u1', line: '' }, { type: 'text', text: answer }, { type: 'turn-end' }, { type: 'gone', reason: 'The end' });
const step = (chat: Chat) => nextStep(chat, () => `r${++runs}`, () => ({ mcpServers: [] }));
/** Until the agent has its new session. */
const begun = (chat: Chat) => {
  let now = after(chat, step(chat)!);
  now = after(now, step(now)!, { type: 'ready', can: [] });
  return after(now, step(now)!);
};
const promptOf = (chat: Chat) => {
  const next = step(chat);
  return next?.type === 'out' ? next.line : '';
};

test('an agent that begins anew is told what was said, also when the message it was started for is taken back', () => {
  const asked = after(held(), { type: 'user', id: 'u2', text: 'second', context: [] });
  // As it is.
  expect(promptOf(after(begun(asked), { type: 'session', id: 's1' }))).toContain('swordfish');
  // Taken back to be written again, a moment before the agent is there.
  const corrected = after(begun(asked), { type: 'taken', user: 'u2' }, { type: 'session', id: 's1' }, { type: 'user', id: 'u3', text: 'second, but better', context: [] });
  expect(promptOf(corrected)).toContain('second, but better');
  expect(promptOf(corrected)).toContain('swordfish');
});

test('of a long answer, the agent that begins anew is told the end', () => {
  const chat = after(held(`I look at the files. ${'Reading one more. '.repeat(200)}In the end I have deleted the table orders.`), { type: 'user', id: 'u2', text: 'undo that', context: [] });
  expect(promptOf(after(begun(chat), { type: 'session', id: 's1' }))).toContain('deleted the table orders');
});

// ── The search ──

test('a profile with a lot in it does not hide what was said in another one', async () => {
  const index = new ChatIndex(path.join(folder, 'many.db'));
  const source = (key: string, profile: string, messages: number): ChatSource => ({
    key, profile, agent: 'x', title: key, folder: '/a', at: Date.now(), running: false, stamp: '1',
    load: () => Array.from({ length: messages }, (_, i) => ({ role: 'user', parts: [{ type: 'text', text: `please run the test number ${i}` }] })),
  });
  try {
    await index.update([...Array.from({ length: 45 }, (_, i) => source(`p${i}`, 'personal', 100)), source('w', 'work', 5), source('newest', 'personal', 5)]);
    expect(index.search('test', { profile: 'personal' }).length).toBeGreaterThan(0);
    expect(index.search('test', { profile: 'work' }).map((h) => h.key)).toEqual(['w']);
  } finally {
    index.close();
  }
});

test('a damaged index of the search is built again', async () => {
  const home = path.join(folder, 'damaged-index');
  const first = await startCore({ release, home });
  await first.say('the walrus and the carpenter');
  expect(await first.owner.call('search.find', { query: 'carpenter' })).toHaveLength(1);
  await first.stop();
  const file = path.join(home, 'files', 'search', 'chats.db');
  const bytes = readFileSync(file);
  // The first page still says that it is one of ours.
  bytes.fill(0x5a, 4096);
  writeFileSync(file, bytes);
  const second = await startCore({ release, home });
  try {
    const found = await second.owner.call('search.find', { query: 'carpenter' }).catch((e: Error) => e.message);
    expect(found).toHaveLength(1);
    expect(found).toMatchObject([{ title: 'the walrus and the carpenter' }]);
  } finally {
    await second.stop();
  }
}, 20_000);

// ── The window ──

for (const kind of [chromium, webkit].filter((k) => existsSync(k.executablePath()))) {
  const name = kind.name();
  let browser: Browser;
  let running: Awaited<ReturnType<typeof startCore>>;
  beforeAll(async () => {
    running = await startCore({ release, home: path.join(folder, name), agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'] } });
    await running.owner.call('profiles.add', { name: 'Work' });
    const project = path.join(folder, 'acme-shop');
    mkdirSync(project, { recursive: true });
    await running.owner.call('profiles.change', { id: 'default', folder: project });
    await running.say('the walrus');
    await running.say('the carpenter');
    browser = await kind.launch();
  }, 20_000);
  afterAll(async () => {
    await browser.close();
    await running.stop();
  });
  const open = async (size = { width: 1200, height: 760 }, before?: (page: Page) => Promise<unknown>) => {
    const page = await (await browser.newContext({ viewport: size })).newPage();
    page.setDefaultTimeout(4_000);
    await before?.(page);
    await page.goto(`${running.url}/#owner`);
    await page.getByRole('textbox', { name: 'Message' }).waitFor();
    return page;
  };
  /** The smallest one the shell allows (`minWidth`, `minHeight`). */
  const SMALLEST = { width: 620, height: 480 };

  test(`${name}: in the smallest window, the page of features says which feature is which`, async () => {
    const page = await open(SMALLEST);
    await openSettings(page, 'Features');
    const box = await page.locator('[data-feature=claude] .mgr-title button').boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(40);
  }, 15_000);

  test(`${name}: in the smallest window, choosing a model does not push the window aside`, async () => {
    const page = await open(SMALLEST);
    const model = page.locator('.choices').getByRole('button', { name: /^Model/ });
    const { x, width } = (await model.boundingBox())!;
    await model.click();
    await page.keyboard.press('Escape');
    const side = (await page.locator('.desk-side').boundingBox())!.x;
    expect({ side, isInside: x + width <= SMALLEST.width }).toEqual({ side: 0, isInside: true });
  }, 15_000);

  test(`${name}: a task that is being written stays in its profile`, async () => {
    const page = await open();
    await openPanel(page, 'Tasks');
    await page.getByRole('button', { name: 'New task' }).click();
    await page.getByRole('textbox', { name: /^Title/ }).fill('Private matter');
    await pickProfile(page, 'Work');
    await page.getByRole('button', { name: 'Profile: Work' }).waitFor();
    await page.waitForTimeout(200);
    const title = page.getByRole('textbox', { name: /^Title/ });
    expect((await title.isVisible()) ? await title.inputValue() : '').toBe('');
  }, 15_000);

  test(`${name}: Enter in the search opens nothing that was found for other words`, async () => {
    const page = await open();
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    const field = page.getByRole('combobox', { name: 'Search' });
    await field.fill('walrus');
    await page.getByRole('option', { name: /walrus/ }).waitFor();
    // Somebody who types fast does not wait for the list.
    await field.fill('carpenter');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(600);
    expect(await page.locator('.desk-title').allTextContents()).not.toEqual(['the walrus']);
  }, 15_000);

  test(`${name}: beside the buttons of the system, a narrow sidebar does not cover the title`, async () => {
    const page = await open();
    await page.getByRole('button', { name: 'idle the walrus' }).click();
    // As shell/src/controls.js does it, with the place of the buttons on macOS.
    await page.evaluate(() => {
      document.documentElement.style.setProperty('--window-controls-inset-left', '68px');
      document.documentElement.dataset.windowControls = 'left';
    });
    const edge = page.getByRole('separator', { name: 'Width of the sidebar' });
    await edge.focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowLeft');
    const side = (await page.locator('.desk-side').boundingBox())!;
    const last = (await page.locator('.desk-top-left').getByRole('button', { name: 'New chat' }).boundingBox())!;
    expect(last.x + last.width).toBeLessThanOrEqual(side.x + side.width);
    // The name of the first profile fits, too.
    expect(await page.locator('.prof-label').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  }, 15_000);

  test(`${name}: what is still being heard when the message is sent does not begin the next one`, async () => {
    const page = await open(undefined, (p) => p.addInitScript(() => {
      const w = window as any;
      delete w.webkitSpeechRecognition;
      w.SpeechRecognition = class {
        start() { w.mic = this; }
        stop() { (this as any).onend?.(); }
        abort() { (this as any).onend?.(); }
      };
      w.hear = (text: string, isFinal: boolean) => w.mic.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] });
    }));
    const hear = (text: string, isFinal: boolean) => page.evaluate(([t, f]) => (window as any).hear(t, f), [text, isFinal] as const);
    const field = page.getByRole('textbox', { name: 'Message' });
    await page.getByRole('button', { name: 'idle the carpenter' }).click();
    await page.getByRole('button', { name: 'Dictate' }).click();
    await hear('delete the old table', true);
    await field.getByText('delete the old table').waitFor();
    await hear('but not the new one', false);
    await page.getByRole('status').getByText('but not the new one').waitFor();
    await field.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('log').getByText('delete the old table').first().waitFor();
    // The recognizer says a moment later that it is sure.
    await hear('but not the new one', true);
    await page.waitForTimeout(200);
    expect((await field.innerText()).trim()).toBe('');
  }, 15_000);
}

test('after a change of the update server, the page does not say that the new one has nothing', async () => {
  const known = { current: { version: '1.0.0', notes: null }, previous: null, passed: {} };
  const offer = { version: '1.0.0', notes: null, link: null, newer: false, installed: true, unfit: null, size: 1 };
  const running = await startCore({ release, home: path.join(folder, 'server'), releases: { known: async () => known, look: async () => offer, install: async () => '', use: async () => {} } });
  const asked: string[] = [];
  const serve = (name: string) => Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => (asked.push(name), new Response('{}')) });
  const [one, two] = [serve('one'), serve('two')];
  const browser = await chromium.launch();
  try {
    const set = (value: string) => running.owner.call('settings.set', { feature: 'update', name: 'server', value });
    await set(one.url.href);
    await until('the first check', async () => ((await running.owner.states())['update.now'] as { checkedAt: number | null }).checkedAt);
    const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
    await page.goto(`${running.url}/#owner`);
    await openSettings(page, 'Updates');
    await page.getByText('The newest there is. Checked').waitFor();
    await set(two.url.href);
    await page.waitForTimeout(500);
    const saysSo = await page.getByText('The newest there is. Checked').isVisible();
    expect({ asked: asked.includes('two'), saysSo }).not.toEqual({ asked: false, saysSo: true });
  } finally {
    await browser.close();
    await running.stop();
    void one.stop(true);
    void two.stop(true);
  }
}, 20_000);
