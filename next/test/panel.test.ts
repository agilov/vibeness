import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { startSite } from './devtools.ts';
import { chatOf, drop, git, Remote, repository, statusIn, temp, textOf, until, writeFeature } from './help.ts';

/** Pictures go here when it is set. */
const SHOTS = process.env.SHOTS;
let folder: string;
let release: string;
let browser: Browser;
/** Also those of a test that has failed. */
const stops: Array<() => void> = [];
beforeAll(async () => {
  folder = temp();
  release = await buildRelease(path.join(folder, 'r'), '1');
  browser = await chromium.launch();
}, 30_000);
afterAll(async () => {
  for (const stop of stops) stop();
  await browser.close();
  drop(folder);
});

const PAGE = '<!doctype html><html lang="en"><head><title>A shop</title></head><body style="font: 16px sans-serif; padding: 40px"><h1>A shop</h1></body></html>\n';

/** A project of its own, its dev server, and the panel. The page around it answers as its script does. */
async function begin(name: string, { files = {}, env, size = [400, 560] as [number, number], scheme = 'dark' as 'dark' | 'light' } = {} as { files?: Record<string, string>; env?: Record<string, string | undefined>; size?: [number, number]; scheme?: 'dark' | 'light' }) {
  const project = repository(path.join(folder, name), { 'index.html': PAGE, 'shop.ts': 'one\ntwo\nthree\n', ...files });
  const home = path.join(folder, `${name}-home`);
  const site = await startSite(release, home, { project, env });
  stops.push(site.stop);
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, colorScheme: scheme });
  page.setDefaultTimeout(5_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.addInitScript(() => {
    if (window !== window.top) return;
    const told: unknown[] = ((window as any).told = []);
    const state = ((window as any).shell = { dock: 'float', folded: false });
    window.addEventListener('message', ({ source, data }) => {
      const message = data?.vibeness;
      if (!message) return;
      told.push(message);
      if (typeof message.shell === 'object') state.dock = message.shell.dock;
      if (message.hello || message.shell) (source as Window).postMessage({ vibeness: { shell: { ...state } } }, location.origin);
    });
  });
  await page.goto(site.url);
  await page.locator('iframe[title=Vibeness]').evaluate((frame, [width, height]) => Object.assign((frame.parentElement as HTMLElement).style, { width: `${width}px`, height: `${height}px`, right: '16px', bottom: '16px', borderRadius: '12px' }), size);
  const panel = page.frameLocator('iframe[title=Vibeness]');
  const field = panel.getByLabel('Message', { exact: true });
  const send = async (text: string) => {
    await field.fill(text);
    await field.press('Enter');
  };
  const say = async (text: string, answer: string | RegExp) => {
    await send(text);
    await panel.getByRole('log').getByText(answer).last().waitFor();
  };
  const shot = async (what: string) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await page.waitForTimeout(250);
    await page.locator('iframe[title=Vibeness]').screenshot({ path: path.join(SHOTS, `${what}.png`) });
  };
  const told = () => page.evaluate(() => (window as any).told as Array<Record<string, any>>);
  return { project, home, site, page, panel, field, problems, send, say, shot, told, end: () => page.close().then(() => site.stop()) };
}
const TOOL = (text: string) => ({
  'ui.tsx': `import { Button } from '@vibeness/ui'; import { useState } from 'react'; import { feature } from '@vibeness/sdk/window'; import { Card, log } from '@features/panel';
export default feature((v) => {
  function View() {
    const [n, setN] = useState(0);
    return <Button size="sm" onClick={() => { setN(n + 1); window.parent.document.body.dataset.tool = String(n + 1); log(v, 'counted', { n: n + 1 }); }}>${text} {n}</Button>;
  }
  v.add(Card, { title: 'Counter', about: 'Counts', render: View });
});`,
});
const local = (project: string) => path.join(project, '.vibeness/local/features');

test('the header: chats with new, rename, remove and undo; the window around it', async () => {
  const { panel, page, home, say, shot, told, problems, end } = await begin('header');
  await panel.getByRole('heading', { name: 'What’s up next?' }).waitFor();
  await shot('empty');
  await say('first', 'first (1)');
  await panel.getByRole('button', { name: 'New chat' }).click();
  await panel.getByRole('heading', { name: 'What’s up next?' }).waitFor();
  await say('second', 'second (1)');
  const chats = panel.getByRole('button', { name: /^Chats: / });
  const menu = panel.getByRole('menu', { name: 'Chats' });
  await chats.click();
  await shot('chats');
  await menu.getByRole('button', { name: 'More for first' }).click();
  await menu.getByRole('menuitem', { name: 'Rename' }).click();
  await menu.getByLabel('Name of the chat').fill('The cart');
  await menu.getByLabel('Name of the chat').press('Enter');
  await menu.getByRole('menuitemradio', { name: /The cart/ }).click();
  await panel.getByRole('log').getByText('first (1)').waitFor();
  await panel.getByRole('button', { name: 'Chats: The cart' }).click();
  await menu.getByRole('button', { name: 'More for The cart' }).click();
  await menu.getByRole('menuitem', { name: 'Remove' }).click();
  await shot('chats-remove');
  await menu.getByRole('button', { name: 'Remove', exact: true }).click();
  await panel.getByText('Removed “The cart”').waitFor();
  await panel.getByRole('heading', { name: 'What’s up next?' }).waitFor();
  await shot('chats-removed');
  expect(readdirSync(path.join(home, 'data/chats')).filter((f) => f.endsWith('.removed'))).toHaveLength(1);
  await panel.getByRole('button', { name: 'Undo' }).click();
  await panel.getByRole('log').getByText('first (1)').waitFor();

  // Escape closes what is open, and only then the panel.
  await chats.click();
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  expect((await told()).filter((m) => m.shell)).toEqual([]);
  await page.keyboard.press('Escape');
  await until('the end', async () => (await told()).some((m) => m.shell === 'fold'));
  await panel.getByRole('button', { name: 'Layout' }).click();
  await panel.getByRole('menuitemradio', { name: 'Dock right' }).click();
  // At the side it cannot be hidden or moved.
  await panel.getByRole('button', { name: 'Hide' }).waitFor({ state: 'detached' });
  const head = (await panel.locator('.pan-space').boundingBox())!;
  const grab = () => page.mouse.click(head.x + head.width / 2, head.y + 4);
  await grab();
  expect((await told()).some((m) => m.drag)).toBe(false);
  await panel.getByRole('button', { name: 'Layout' }).click();
  await panel.getByRole('menuitemradio', { name: 'Floating window' }).click();
  await panel.getByRole('button', { name: 'Hide' }).waitFor();
  await grab();
  expect(await until('the grip', async () => (await told()).findLast((m) => m.drag))).toEqual({ drag: { x: expect.any(Number), y: expect.any(Number) } });
  expect(problems).toEqual([]);
  await end();
}, 40_000);

test('before the first chat: an agent is chosen, and how to get and to use it is said', async () => {
  // Without agents on this computer, and none that the project brings.
  const bin = path.join(folder, 'bin');
  mkdirSync(bin, { recursive: true });
  const { panel, shot, problems, end } = await begin('first', { env: { AGENT_FILE: '', VIBENESS_PATH_ONLY: '1', PATH: `${bin}${path.delimiter}${path.dirname(Bun.which('node')!)}${path.delimiter}/usr/bin${path.delimiter}/bin` } });
  await panel.getByRole('heading', { name: 'Who should answer?' }).waitFor();
  await shot('first');
  await panel.getByRole('button', { name: /^Codex/ }).click();
  await panel.getByRole('link', { name: 'How to install it' }).waitFor();
  await panel.getByText('codex login').waitFor();
  expect(await panel.getByRole('button', { name: 'Start' }).isDisabled()).toBe(true);
  await shot('first-setup');
  // It is noticed without anything being pressed.
  for (const name of ['codex', 'codex-acp']) writeFileSync(path.join(bin, name), '#!/bin/sh\n', { mode: 0o755 });
  await panel.getByText('It is on this computer.').waitFor();
  await panel.getByRole('button', { name: 'Start' }).click();
  await panel.getByRole('button', { name: 'Agent: Codex' }).waitFor();
  expect(problems).toEqual([]);
  await end();
}, 40_000);

test('a tool that is written into the project is there at once; a broken one says why and harms nobody', async () => {
  const { panel, page, project, home, site, field, say, shot, problems, end } = await begin('deck');
  await say('hello', 'hello (1)');
  await field.fill('half a message');
  await page.evaluate(() => void ((window as any).same = true));
  writeFeature(local(project), 'counter', TOOL('Count'), { name: 'Counter', description: 'Counts' });
  const news = panel.getByRole('status').filter({ hasText: 'New tool: Counter' });
  await news.waitFor();
  await shot('deck-news');
  await news.getByRole('button', { name: 'Show it' }).click();
  await news.waitFor({ state: 'detached' });
  const deck = panel.getByRole('dialog', { name: 'Tools' });
  const tile = deck.getByRole('region', { name: 'Counter' });
  await tile.getByRole('button', { name: 'Count 0' }).click();
  await tile.getByRole('button', { name: 'Count 1' }).waitFor();
  expect(await page.evaluate(() => document.body.dataset.tool)).toBe('1');

  // One does not build, one does not start, one fails when it is drawn, and one has the name of another.
  const tools = local(project);
  writeFeature(tools, 'syntax', { 'ui.tsx': 'export default (' }, { name: 'Syntax' });
  writeFeature(tools, 'starts', { 'core.ts': 'export default () => { throw new Error("no database"); };', ...TOOL('Never') }, { name: 'Starts' });
  writeFeature(tools, 'draws', { 'ui.tsx': `import { feature } from '@vibeness/sdk/window'; import { Card } from '@features/panel'; export default feature((v) => v.add(Card, { title: 'Draws', render: () => { throw new Error('no theme'); } }));` }, { name: 'Draws' });
  writeFeature(tools, 'notes', TOOL('Other'), { name: 'My notes' });
  await deck.getByRole('region', { name: 'Syntax' }).getByText(/ui\.tsx/).waitFor();
  await deck.getByRole('region', { name: 'Draws' }).getByText('no theme').waitFor();
  await deck.getByRole('region', { name: 'My notes' }).getByText('There is a feature notes already').waitFor();
  // Its half in the page works, the one in the dev server does not.
  await deck.getByRole('alert').getByText('no database').waitFor();
  await shot('deck');
  // What was counted is still there, and so is the page.
  await tile.getByRole('button', { name: 'Count 1' }).click();
  // The agent hears of all of it.
  await page.keyboard.press('Escape');
  await deck.waitFor({ state: 'detached' });
  expect(await field.innerText()).toContain('half a message');
  await say('tool deck_tools', /"counted"/);
  const [chat] = readdirSync(path.join(home, 'data/chats')).filter((f) => f.endsWith('.jsonl'));
  const heard = JSON.parse(textOf(chatOf(home, chat!.replace('.jsonl', ''))));
  expect(heard.tools.map((t: any) => [t.id, t.state, (t.error ?? '').slice(0, 200)])).toEqual([
    ['counter', 'works', ''],
    ['draws', 'broken', expect.stringContaining('no theme')],
    ['project-notes', 'broken', expect.stringContaining('notes already')],
    ['starts', 'broken', 'no database'],
    ['syntax', 'broken', expect.stringMatching(/\[ ui\.tsx:1/)],
  ]);
  expect(JSON.stringify(heard)).not.toContain(site.token);
  expect(heard.tools[0].files).toBe('.vibeness/local/features/counter');
  expect(heard.history.map((h: any) => [h.tool, h.what, h.detail])).toEqual([['counter', 'counted', '{"n":1}'], ['counter', 'counted', '{"n":2}']]);
  await say('context', /nothing|none/);

  // Repaired, it works, and nothing was loaded again.
  await panel.getByRole('button', { name: /^Tools/ }).click();
  await deck.getByRole('region', { name: 'Draws' }).getByRole('button', { name: 'Fix with the agent' }).click();
  await panel.getByRole('button', { name: 'Remove @draws' }).or(panel.locator('.comp').getByText('draws')).first().waitFor();
  expect(await field.innerText()).toContain('This tool fails, fix it:');
  writeFeature(tools, 'draws', { 'ui.tsx': `import { feature } from '@vibeness/sdk/window'; import { Card } from '@features/panel'; export default feature((v) => v.add(Card, { title: 'Draws', render: () => 'It draws' }));` });
  await panel.getByRole('button', { name: /^Tools/ }).click();
  await deck.getByRole('region', { name: 'Draws' }).getByText('It draws').waitFor();
  expect(await page.evaluate(() => (window as any).same)).toBe(true);
  expect(problems.filter((p) => !/no theme/.test(p))).toEqual([]);
  await end();
}, 60_000);

test('tools are arranged, shown beside the chat, shared, and deleted with a way back', async () => {
  const { panel, page, project, shot, problems, end } = await begin('arrange', { files: { '.vibeness/features/b-tool/feature.json': '{"id":"b-tool","name":"B","description":"","api":1}', '.vibeness/features/b-tool/ui.tsx': TOOL('B')['ui.tsx'].replace("title: 'Counter'", "title: 'Tool B'") } });
  writeFeature(local(project), 'a-tool', TOOL('A'), { name: 'A' });
  // Git sees only what is shared.
  expect(git(project, 'status', '--porcelain')).toBe('');
  const deck = panel.getByRole('dialog', { name: 'Tools' });
  const openDeck = () => panel.getByRole('button', { name: /^Tools/ }).click();
  await openDeck();
  const titles = () => deck.getByRole('heading', { level: 3 }).allInnerTexts();
  await until('both', async () => (await titles()).join().startsWith('Counter,Tool B'));
  await deck.getByRole('button', { name: 'More for Counter' }).click();
  await deck.getByRole('menuitem', { name: 'Move down' }).click();
  await until('the order', async () => (await titles())[0] === 'Tool B');
  await deck.getByRole('region', { name: 'Counter' }).locator('.deck-grip').dragTo(deck.getByRole('region', { name: 'Tool B' }));
  await until('the order', async () => (await titles())[0] === 'Counter');

  const pin = async (title: string, place: string) => {
    await deck.getByRole('button', { name: `Where to show ${title}` }).click();
    await deck.getByRole('menuitemradio', { name: new RegExp(`^${place}`) }).click();
  };
  await pin('Counter', 'Above the message');
  await pin('Tool B', 'Button');
  await deck.getByRole('button', { name: 'Close the tools' }).click();
  await panel.getByRole('region', { name: 'Counter' }).getByRole('button', { name: 'A 0' }).click();
  await panel.getByRole('button', { name: 'Tool B' }).click();
  await panel.getByRole('dialog', { name: 'Tool B' }).getByRole('button', { name: 'B 0' }).waitFor();
  await shot('deck-pinned');
  await page.keyboard.press('Escape');
  await openDeck();
  await pin('Tool B', 'In the \\+ menu');
  await page.keyboard.press('Escape');
  await panel.getByRole('button', { name: 'Add to the message' }).click();
  await panel.getByRole('menuitem', { name: 'Tool B' }).click();
  await deck.waitFor();

  // After loading the page again, everything is where it was.
  await page.reload();
  await panel.getByRole('region', { name: 'Counter' }).getByRole('button', { name: 'A 0' }).waitFor();
  await openDeck();
  expect((await titles())[0]).toBe('Counter');
  await deck.getByRole('button', { name: 'More for Counter' }).click();
  await deck.getByRole('menuitem', { name: 'Share with the project' }).click();
  await until('git to see it', () => git(project, 'status', '--porcelain', '-uall').includes('.vibeness/features/a-tool/ui.tsx'));
  await deck.getByRole('region', { name: 'Counter' }).getByText('shared').waitFor();
  await deck.getByRole('button', { name: 'More for Counter' }).click();
  await deck.getByRole('menuitem', { name: 'Delete' }).click();
  await shot('deck-delete');
  await deck.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await deck.getByText('Deleted “Counter”').waitFor();
  expect(existsSync(path.join(project, '.vibeness/features/a-tool'))).toBe(false);
  await deck.getByRole('button', { name: 'Undo' }).click();
  await deck.getByRole('region', { name: 'Counter' }).getByText('shared').waitFor();
  await page.keyboard.press('Escape');

  await panel.getByRole('button', { name: 'Add to the message' }).click();
  await panel.getByRole('menuitem', { name: 'New tool' }).click();
  await shot('deck-make');
  expect(await panel.getByLabel('Message', { exact: true }).innerText()).toContain('Make a tool for this project:');
  expect(problems).toEqual([]);
  await end();
}, 60_000);

test('what an answer has changed is shown, taken back and brought back', async () => {
  const { panel, project, home, say, send, shot, problems, end } = await begin('changes');
  const read = (name: string) => readFileSync(path.join(project, name), 'utf8');
  writeFileSync(path.join(project, 'mine.txt'), 'of the user\n');
  await say('hello', 'hello (1)');
  await say('write shop.ts one two', 'Wrote shop.ts');
  const card = panel.getByRole('region', { name: 'Changes of this answer' });
  await card.getByText('shop.ts changed').waitFor();
  expect(await card.count()).toBe(1);
  await card.getByRole('button', { name: /shop\.ts changed/ }).click();
  await card.getByRole('listitem').getByRole('button').click();
  await card.getByText('+one two').waitFor();
  await shot('changes');
  await card.getByRole('button', { name: 'Undo' }).click();
  await card.getByText('shop.ts undone').waitFor();
  expect([read('shop.ts'), read('mine.txt')]).toEqual(['one\ntwo\nthree\n', 'of the user\n']);
  await shot('changes-undone');
  await card.getByRole('button', { name: 'Redo' }).click();
  await card.getByText('shop.ts changed').waitFor();
  expect(read('shop.ts')).toBe('one two\n');
  // Changed since in the same place: nothing is touched, and it says so.
  writeFileSync(path.join(project, 'shop.ts'), 'of the user\n');
  await card.getByRole('button', { name: 'Undo' }).click();
  await card.getByText('Nothing was changed').waitFor();
  expect(read('shop.ts')).toBe('of the user\n');

  // Two in a row: each has its own.
  await send('count 20 20');
  await send('write new.ts x');
  await panel.getByRole('log').getByText('Wrote new.ts').waitFor();
  await card.getByText('new.ts changed').waitFor();
  expect(await card.count()).toBe(2);
  // Nothing of it is in the repository of the user.
  expect(git(project, 'log', '--oneline').split('\n')).toHaveLength(1);
  expect(git(project, 'diff', '--cached', '--name-only')).toBe('');
  expect(readdirSync(path.join(home, 'files/changes')).filter((f) => f !== 'going.json')).toHaveLength(1);
  expect(problems).toEqual([]);
  await end();
}, 40_000);

test('the page may do only what the panel can: its own chats, tools of its project, changes of its answers', async () => {
  const { project, site, home, end } = await begin('rights');
  const panel = new Remote(site.core, site.token);
  const chat = await panel.call<string>('chats.create', { folder: project, title: 'x' });
  await panel.call('chats.send', { chat, text: 'write a.ts x' });
  await until('the answer', () => statusIn(home, chat) === 'idle' && textOf(chatOf(home, chat)) === 'Wrote a.ts');
  // Ids and names that lead elsewhere.
  mkdirSync(path.join(folder, 'outside'), { recursive: true });
  writeFileSync(path.join(folder, 'outside/feature.json'), '{}');
  writeFeature(local(project), 'mine', TOOL('Mine'));
  for (const id of ['../../../outside', '..', '', 'nothing', 'page', '__proto__'])
    for (const [action, args] of [['project.remove', { id }], ['project.place', { id, at: 'shared' }]] as const) await expect(panel.call(action, args)).rejects.toThrow('no such feature');
  for (const at of ['../../x', '__proto__', 'constructor']) await expect(panel.call('project.place', { id: 'mine', at })).rejects.toThrow('no such place');
  for (const name of ['../../../outside', '1.shared.../x', `1.shared.nothing`]) await expect(panel.call('project.restore', { name })).rejects.toThrow('cannot be brought back');
  expect(existsSync(path.join(folder, 'outside/feature.json'))).toBe(true);
  // Turning features off, copying them or changing which chats there are elsewhere is not for a page.
  for (const [action, args] of [['features.set', { id: 'mine', on: false }], ['features.customize', { id: 'notes' }], ['agents.account', { agent: 'claude.agent' }], ['chats.restore', { chat: '../../x' }], ['chats.rename', { chat: 'nothing', title: 'x' }], ['changes.diff', { chat, answer: '__proto__', file: 'a.ts' }], ['changes.toggle', { chat: '../x', answer: 'a' }]] as const)
    await expect(panel.call(action, args)).rejects.toThrow();
  const answer = chatOf(home, chat).messages.at(-1)!.id;
  await until('the changes', () => panel.call('changes.diff', { chat, answer, file: 'a.ts' }).then(() => true));
  await expect(panel.call('changes.diff', { chat, answer, file: 'shop.ts' })).rejects.toThrow('not changed');
  // Tools are asked about: those that came with Vibeness are not, those of the project are.
  expect(chatOf(home, chat).from).toEqual({ kind: 'page' });

  const status = async (at: string, init: RequestInit = {}) => (await fetch(`${site.url}${at}`, init)).status;
  expect(await status('/__vibeness/panel')).toBe(200);
  for (const headers of [{ host: 'evil.example' }, { host: 'localhost.evil.example' }, { 'sec-fetch-site': 'cross-site' }] as Array<Record<string, string>>)
    for (const at of ['/__vibeness/panel', '/__vibeness/assets/main.js', `/__vibeness/events?token=${site.token}`]) expect([headers, at, await status(at, { headers })]).toEqual([headers, at, 403]);
  expect(await status(`/__vibeness/events?token=${site.token}`, { headers: { origin: 'https://evil.example' } })).toBe(403);
  expect(await status('/__vibeness/events')).toBe(403);
  for (const at of ['/__vibeness/assets/..%2f..%2frelease.json', '/__vibeness/nothing']) expect(await status(at)).toBe(404);
  await end();
}, 40_000);

test('two dev servers of one project do not write in one home', async () => {
  const project = repository(path.join(folder, 'twice'), { 'index.html': PAGE });
  const vibeness = path.join(folder, 'twice-user');
  // Its home is then the usual one.
  const one = await startSite(release, '', { project, env: { DEVTOOLS_HOME: undefined, VIBENESS_HOME: vibeness, CACHE: path.join(folder, 'c1') } });
  const two = await startSite(release, '', { project, env: { DEVTOOLS_HOME: undefined, VIBENESS_HOME: vibeness, CACHE: path.join(folder, 'c2') } });
  const homes = readdirSync(path.join(vibeness, 'devtools')).sort();
  expect(homes).toEqual([expect.stringMatching(/^twice-[0-9a-f]{10}$/), expect.stringMatching(/^twice-[0-9a-f]{10}-2$/)]);
  const chat = await new Remote(one.core, one.token).call<string>('chats.create', { folder: project, title: 'x' });
  expect((await new Remote(two.core, two.token).states())['base.chats']).toEqual([]);
  expect(existsSync(path.join(vibeness, 'devtools', homes[0]!, 'data/chats', `${chat}.jsonl`))).toBe(true);
  // Nothing of it is where a server could give it to anybody, or git could see it.
  expect(git(project, 'status', '--porcelain')).toBe('');
  expect([...new Bun.Glob('**/*').scanSync({ cwd: path.join(project, '.vibeness'), dot: true })]).toEqual(['local/.gitignore']);
  one.stop();
  two.stop();
  rmSync(project, { recursive: true, force: true });
}, 40_000);
