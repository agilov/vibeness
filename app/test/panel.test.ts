import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { startSite, withPanel } from './devtools.ts';
import { AGENT, chatOf, drop, git, Remote, repository, startCore, statusIn, temp, textOf, until, writeFeature } from './help.ts';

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

interface Begin {
  files?: Record<string, string>;
  env?: Record<string, string | undefined>;
  scheme?: 'dark' | 'light';
}
/** A project of its own, its dev server, and the panel in the page. */
async function begin(name: string, { files = {}, env, scheme = 'dark' }: Begin = {}) {
  const project = repository(path.join(folder, name), { 'index.html': PAGE, 'shop.ts': 'one\ntwo\nthree\n', ...files });
  const home = path.join(folder, `${name}-home`);
  const site = await startSite(release, home, project, undefined, env);
  stops.push(site.stop);
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 }, colorScheme: scheme });
  page.setDefaultTimeout(5_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  // As the user has left it: floating, of a size that is easy to compare.
  await page.addInitScript(() => {
    if (window === window.top && !sessionStorage.getItem('vibeness:shell')) sessionStorage.setItem('vibeness:shell', JSON.stringify({ dock: 'float', folded: false, hidden: false, wanted: { w: 400, h: 560, dockW: 420, x: 16, y: 16, fromRight: true, fromBottom: true } }));
  });
  await withPanel(page);
  await page.goto(site.url);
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
  /** The frame, or nothing while it is folded. */
  const box = () => page.locator('iframe[title=Vibeness]').boundingBox();
  return { project, home, site, page, panel, field, problems, send, say, shot, box, end: () => page.close().then(() => site.stop()) };
}
const TOOL = (text: string) => ({
  'ui.tsx': `import { Button } from '@vibeness/ui'; import { useState } from 'react'; import { feature } from '@vibeness/sdk/window'; import { Card, log } from '@vibeness/sdk/window';
export default feature((v) => {
  function View() {
    const [n, setN] = useState(0);
    return <Button size="sm" onClick={() => { setN(n + 1); window.parent.document.body.dataset.tool = String(n + 1); log(v, 'counted', { n: n + 1 }); }}>${text} {n}</Button>;
  }
  v.add(Card, { title: 'Counter', about: 'Counts', render: View }, { name: 'card' });
});`,
});
const local = (project: string) => path.join(project, '.vibeness/local/features');

test('the header: chats with new, rename, remove and undo; the window around it', async () => {
  const { panel, page, home, say, shot, box, problems, end } = await begin('header');
  await panel.getByRole('heading', { name: 'What’s up next?' }).waitFor();
  await shot('empty');
  // Nothing comes along: every tool there is belongs to the project.
  await panel.getByRole('button', { name: 'Tools', exact: true }).click();
  const deck = panel.getByRole('dialog', { name: 'Tools' });
  await deck.getByRole('button', { name: /^Make a tool for this project/ }).waitFor();
  await shot('deck-empty');
  expect(await deck.getByRole('region').count()).toBe(0);
  await deck.getByRole('button', { name: 'Close the tools' }).click();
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
  expect(await box()).toMatchObject({ width: 398 });
  await page.keyboard.press('Escape');
  await until('the end', async () => (await box()) === null);
  await page.getByRole('button', { name: 'Open Vibeness' }).click();
  await panel.getByRole('button', { name: 'Layout' }).click();
  await panel.getByRole('menuitemradio', { name: 'Dock right' }).click();
  // At the side it cannot be hidden or moved.
  await panel.getByRole('button', { name: 'Hide' }).waitFor({ state: 'detached' });
  expect(await box()).toMatchObject({ y: 0, height: 900 });
  const pull = async () => {
    const at = (await panel.locator('.pan-space').boundingBox())!;
    await page.mouse.move(at.x + at.width / 2, at.y + 4);
    await page.mouse.down();
    // The panel tells the page. A hand is slower than that, and this one is not.
    await page.waitForTimeout(150);
    await page.mouse.move(at.x + at.width / 2 - 200, at.y - 96, { steps: 5 });
    await page.mouse.up();
  };
  const docked = await box();
  await pull();
  expect(await box()).toEqual(docked);
  await panel.getByRole('button', { name: 'Layout' }).click();
  await panel.getByRole('menuitemradio', { name: 'Floating window' }).click();
  await panel.getByRole('button', { name: 'Hide' }).waitFor();
  await page.waitForTimeout(400);
  const before = (await box())!;
  await pull();
  await until('it to move', async () => Math.abs((await box())!.x - before.x + 200) < 8 && Math.abs((await box())!.y - before.y + 100) < 8);
  await panel.locator('.pan-space').dblclick({ position: { x: 5, y: 0 }, force: true });
  await until('the end', async () => (await box()) === null);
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
  await panel.getByRole('link', { name: 'Other ways to install it' }).waitFor();
  await panel.getByText('curl -fsSL https://chatgpt.com/codex/install.sh | sh').waitFor();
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
  writeFeature(tools, 'draws', { 'ui.tsx': `import { feature } from '@vibeness/sdk/window'; import { Card } from '@vibeness/sdk/window'; export default feature((v) => v.add(Card, { title: 'Draws', render: () => { throw new Error('no theme'); } }, { name: 'card' }));` }, { name: 'Draws' });
  writeFeature(tools, 'voice', TOOL('Other'), { name: 'My voice' });
  await deck.getByRole('region', { name: 'Syntax' }).getByText(/ui\.tsx/).waitFor();
  await deck.getByRole('region', { name: 'Draws' }).getByText('no theme').waitFor();
  await deck.getByRole('region', { name: 'My voice' }).getByText('There is a feature voice already').waitFor();
  // Its half in the page works, the one in the dev server does not.
  await deck.getByRole('alert').getByText('no database').waitFor();
  await shot('deck');
  // What was counted is still there, and so is the page.
  await tile.getByRole('button', { name: 'Count 1' }).click();
  // The button that helps is there without a click, whatever the length of the text.
  const fixes = deck.getByRole('region', { name: 'Syntax' }).getByRole('button', { name: 'Fix with the agent' });
  const inside = await fixes.evaluate((b) => { const at = b.getBoundingClientRect(); const box = b.closest('.deck-body')!.getBoundingClientRect(); return at.bottom <= box.bottom; });
  expect([inside, await deck.getByRole('region', { name: 'Syntax' }).getByRole('button', { name: 'Show all' }).count()]).toEqual([true, 0]);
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
    ['starts', 'broken', 'no database'],
    ['syntax', 'broken', expect.stringMatching(/ui\.tsx:1/)],
    ['project:voice', 'broken', expect.stringContaining('voice already')],
  ]);
  expect(JSON.stringify(heard)).not.toContain(site.token);
  expect(heard.tools[0].files).toBe('.vibeness/local/features/counter');
  expect(heard.history.map((h: any) => [h.tool, h.what, h.detail])).toEqual([['counter', 'counted', '{"n":1}'], ['counter', 'counted', '{"n":2}']]);
  await say('context', /nothing|none/);

  // Repaired, it works, and nothing was loaded again.
  await panel.getByRole('button', { name: /^Tools/ }).click();
  await deck.getByRole('region', { name: 'Draws' }).getByRole('button', { name: 'Fix with the agent' }).click();
  await panel.getByRole('button', { name: 'Remove @draws' }).or(panel.locator('.comp').getByText('draws')).first().waitFor();
  const words = await field.innerText();
  expect(words).toContain('This tool fails, fix it:');
  // What helps, and nothing of React or of addresses.
  expect(words).toContain('no theme\n    in render (ui.tsx)');
  expect(words).not.toMatch(/http|react|token/i);
  writeFeature(tools, 'draws', { 'ui.tsx': `import { feature } from '@vibeness/sdk/window'; import { Card } from '@vibeness/sdk/window'; export default feature((v) => v.add(Card, { title: 'Draws', render: () => 'It draws' }, { name: 'card' }));` });
  await panel.getByRole('button', { name: /^Tools/ }).click();
  await deck.getByRole('region', { name: 'Draws' }).getByText('It draws').waitFor();
  expect(await page.evaluate(() => (window as any).same)).toBe(true);
  expect(problems.filter((p) => !/no theme/.test(p))).toEqual([]);
  await end();
}, 60_000);

test('an action that fails says so at its tool, until it works', async () => {
  const { panel, page, project, field, shot, problems, end } = await begin('actions');
  const files = {
    'ui.tsx': "import { Button } from '@vibeness/ui'; import { feature } from '@vibeness/sdk/window'; import { Card } from '@vibeness/sdk/window'; export default feature((v) => { v.add(Card, { title: 'Users', render: () => <Button size=\"sm\" onClick={() => void v.call('load').catch(() => {})}>Load</Button> }, { name: 'card' }); });",
    'core.ts': "import { existsSync } from 'node:fs'; import { feature } from '@vibeness/sdk'; export default feature((v) => v.action('load', () => { if (!existsSync('users.json')) throw new Error('There is no users.json'); }));",
  };
  writeFeature(local(project), 'users', files, { name: 'Users' });
  // Actions run where the dev server does.
  files['core.ts'] = files['core.ts'].replace("'users.json')) throw", `${JSON.stringify(path.join(project, 'users.json'))})) throw`);
  writeFeature(local(project), 'users', files);
  await panel.getByRole('button', { name: /^Tools/ }).click();
  const tile = panel.getByRole('region', { name: 'Users' });
  await tile.getByRole('button', { name: 'Load' }).click();
  await tile.getByRole('alert').getByText('load: There is no users.json').waitFor();
  await shot('deck-action');
  await tile.getByRole('button', { name: 'Fix with the agent' }).click();
  expect(await field.innerText()).toContain('The action "load" of core.ts has failed: There is no users.json');
  await panel.getByRole('button', { name: /^Tools/ }).click();
  await tile.getByRole('alert').waitFor();
  writeFileSync(path.join(project, 'users.json'), '{}');
  await tile.getByRole('button', { name: 'Load' }).click();
  await tile.getByRole('alert').waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  expect(problems).toEqual([]);
  await end();
}, 40_000);

test('tools of the version before are not lost without a word', async () => {
  const old = '.vibeness/devtools/shared/page-theme.tool.tsx';
  const { panel, project, home, field, shot, problems, end } = await begin('old-tools', { files: { [old]: "import { defineTool } from 'virtual:vibeness-web-sdk';\nexport default defineTool({});\n", '.vibeness/devtools/local/users.tool.tsx': 'throw new Error("run");\n', '.vibeness/devtools/local/users.server.ts': '\n' } });
  await panel.getByRole('button', { name: /^Tools/ }).click();
  const note = panel.getByRole('note').filter({ hasText: '2 tools are in the old format' });
  await note.waitFor();
  await shot('deck-old');
  await note.getByRole('button', { name: 'Convert' }).click();
  expect(await field.innerText()).toMatch(/Convert the tools of the old format to the new one: shared\/page-theme\.tool\.tsx, local\/users\.tool\.tsx/);
  await field.press('Enter');
  await panel.getByRole('log').getByText('Convert the tools').first().waitFor();
  const chat = await until('the message', () => readdirSync(path.join(home, 'data/chats')).find((f) => f.endsWith('.jsonl')));
  const sent = chatOf(home, chat.replace('.jsonl', '')).messages[0]!.chips![0]!;
  expect(sent.kind === 'note' && sent.text).toContain("`slot: 'dock'` is `place: 'chip'`");
  expect(readFileSync(path.join(project, old), 'utf8')).toContain('defineTool');
  // Converted, there is nothing to say.
  rmSync(path.join(project, '.vibeness/devtools'), { recursive: true });
  await panel.getByRole('button', { name: /^Tools/ }).click();
  await panel.getByRole('dialog', { name: 'Tools' }).waitFor();
  expect(await panel.getByText('in the old format and').count()).toBe(0);
  expect(problems).toEqual([]);
  await end();
}, 40_000);

test('it can be dictated to, and what went wrong with a link goes when one goes on', async () => {
  const { panel, page, say, problems, end } = await begin('voice');
  const inFrame = page.frames().find((f) => f.url().includes('/__vibeness/panel'))!;
  expect(await inFrame.evaluate(() => (document as any).featurePolicy.allowsFeature('microphone'))).toBe(true);
  await panel.getByRole('button', { name: 'Dictate' }).waitFor();
  await say('hello', 'hello (1)');
  const paste = (text: string) => inFrame.evaluate((t) => {
    const data = new DataTransfer();
    data.setData('text/plain', t);
    document.querySelector('[aria-label="Message"]')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
  const link = `vibeness://move/${'x'.repeat(22)}`;
  const wrong = panel.getByRole('alert').getByText('not offered any more');
  await paste(link);
  await wrong.waitFor();
  await say('more', 'more (2)');
  expect(await wrong.count()).toBe(0);
  await paste(link);
  await wrong.waitFor();
  await panel.getByRole('button', { name: 'New chat' }).click();
  await wrong.waitFor({ state: 'detached' });
  expect(problems).toEqual([]);
  await end();
}, 40_000);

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

  // After loading the page again, everything is where it was, also the open deck.
  await page.reload();
  await deck.getByRole('button', { name: 'Close the tools' }).click();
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
  await card.locator('[data-kind=add]').getByText('one two').waitFor();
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
  // At the end of the chat, where the user is.
  await until('the reason to be seen', () => card.getByRole('alert').evaluate((p) => {
    const at = p.getBoundingClientRect();
    const seen = p.closest('[role=log]')!.getBoundingClientRect();
    return at.top >= seen.top && at.bottom <= seen.bottom;
  }));
  await shot('changes-refused');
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
  expect(readdirSync(path.join(home, 'files/changes/kept'))).toHaveLength(1);
  expect(problems).toEqual([]);
  await end();
}, 40_000);

test('what somebody else has changed meanwhile is not taken back with it, unless the user says so', async () => {
  const { panel, project, home, say, send, shot, problems, end } = await begin('meanwhile', { files: { 'b.ts': 'b\n', 'c.ts': 'c\n' } });
  const read = (name: string) => readFileSync(path.join(project, name), 'utf8');
  const card = panel.getByRole('region', { name: 'Changes of this answer' });
  await say('hello', 'hello (1)');
  const going = () => readFileSync(path.join(home, 'files/changes/going.json'), 'utf8');
  await until('the end of the first answer', () => going() === '{}');
  // The user saves two files while the agent writes one.
  await send('write shop.ts agent');
  await until('git to have looked', () => going().includes('"tree"'));
  for (const name of ['b.ts', 'c.ts']) writeFileSync(path.join(project, name), 'user\n');
  await card.getByText('shop.ts changed').waitFor();
  await card.getByText('2 more meanwhile').waitFor();
  await card.getByRole('button', { name: /shop\.ts changed/ }).click();
  await card.getByText('You may have changed them, or another chat.').waitFor();
  await shot('meanwhile');
  await card.getByRole('button', { name: 'Undo' }).click();
  await card.getByText('shop.ts undone').waitFor();
  expect(['shop.ts', 'b.ts', 'c.ts'].map(read)).toEqual(['one\ntwo\nthree\n', 'user\n', 'user\n']);
  await card.getByRole('button', { name: 'Redo' }).click();
  await card.getByText('shop.ts changed').waitFor();
  await card.getByLabel('Take b.ts back, too').check();
  await card.getByRole('button', { name: 'Undo' }).click();
  await card.getByText('2 files undone').waitFor();
  expect(['shop.ts', 'b.ts', 'c.ts'].map(read)).toEqual(['one\ntwo\nthree\n', 'b\n', 'user\n']);
  await shot('meanwhile-undone');
  // Only those come back.
  writeFileSync(path.join(project, 'c.ts'), 'user again\n');
  await card.getByRole('button', { name: 'Redo' }).click();
  await card.getByText('shop.ts changed').waitFor();
  expect(['shop.ts', 'b.ts', 'c.ts'].map(read)).toEqual(['agent\n', 'user\n', 'user again\n']);

  // A command says nothing of files. So nothing is taken back before the user has looked.
  await panel.getByRole('button', { name: 'New chat' }).click();
  await say('shell c.ts command', 'Wrote c.ts');
  await card.getByText('c.ts changed meanwhile').waitFor();
  await card.getByRole('button', { name: 'Undo' }).click();
  await card.getByText('Tick what to take back').waitFor();
  await card.getByText('One of its commands may have changed it').waitFor();
  await shot('meanwhile-command');
  expect(read('c.ts')).toBe('command\n');
  await card.getByLabel('Take c.ts back, too').check();
  await card.getByRole('button', { name: 'Undo' }).click();
  await card.getByText('c.ts undone').waitFor();
  expect(read('c.ts')).toBe('user again\n');
  expect(existsSync(path.join(home, 'files/changes/repos'))).toBe(true);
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

test('a chat goes to the desktop from the list, and one that has come from there is like the others', async () => {
  const { panel, project, home, site, say, problems, end } = await begin('moving');
  const desktop = await startCore({ release, home: `${home}-desktop`, moves: path.join(`${home}-desktop`, 'moves'), agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'], careful: { mode: 'ask' } } });
  stops.push(() => void desktop.stop());
  await say('hello', 'hello (1)');
  const menu = panel.getByRole('menu', { name: 'Chats' });
  const more = async (title: string, what: string) => {
    await panel.getByRole('button', { name: /^Chats: / }).click();
    await menu.getByRole('button', { name: `More for ${title}` }).click();
    await menu.getByRole('menuitem', { name: what }).click();
  };
  await more('hello', 'Move to Vibeness');
  await panel.getByRole('button', { name: 'Keep it here' }).waitFor();
  // It stands still now, and the panel says why.
  await more('hello', 'Rename');
  await menu.getByLabel('Name of the chat').fill('Other');
  await menu.getByLabel('Name of the chat').press('Enter');
  await panel.getByRole('alert').getByText('is being moved').waitFor();
  await panel.getByRole('alert').getByRole('button', { name: 'OK' }).click();
  const page = new Remote(site.core, site.token);
  const [{ id }] = (await page.states())['base.chats'];
  const link = await page.call<string>('chats.offer', { chat: id });
  await desktop.owner.call('chats.receive', { link });
  // It is not here any more: there is room for the next one.
  await panel.getByRole('heading', { name: 'What’s up next?' }).waitFor();
  expect(await panel.getByRole('button', { name: /^Chats: / }).count()).toBe(0);
  // What went away cannot be brought back behind the back of the one that has it.
  await expect(page.call('chats.restore', { chat: id })).rejects.toThrow('cannot be brought back');

  const own = await desktop.owner.call<string>('chats.create', { folder: project, title: 'From the desktop' });
  await desktop.say('hi', own);
  await page.call('chats.receive', { link: await desktop.owner.call('chats.offer', { chat: own }) });
  await more('From the desktop', 'Rename');
  await menu.getByLabel('Name of the chat').fill('Mine now');
  await menu.getByLabel('Name of the chat').press('Enter');
  await menu.getByRole('menuitemradio', { name: /Mine now/ }).click();
  await panel.getByRole('log').getByText('hi (1)').waitFor();
  await more('Mine now', 'Remove');
  await menu.getByRole('button', { name: 'Remove', exact: true }).click();
  await panel.getByRole('button', { name: 'Undo' }).click();
  await panel.getByRole('log').getByText('hi (1)').waitFor();
  expect(problems).toEqual([]);
  await end();
}, 40_000);

test('a tool that throws where nobody catches does not end the dev server, and a new config keeps the panel and its agent', async () => {
  const { panel, page, project, home, site, field, send, problems, end } = await begin('restart', { files: { 'vite.config.mjs': readFileSync(path.join(import.meta.dir, 'site/vite.config.mjs'), 'utf8') } });
  writeFeature(local(project), 'late', { 'core.ts': "import { feature } from '@vibeness/sdk'; export default feature(() => { setTimeout(() => { throw new Error('too late'); }, 50); void Promise.reject(new Error('and alone')); });" }, { name: 'Late' });
  await panel.getByRole('button', { name: /^Tools/ }).click();
  await panel.getByRole('region', { name: 'Late' }).getByText(/too late|and alone/).waitFor();
  await page.keyboard.press('Escape');
  await send('count 150 20');
  await panel.getByRole('log').getByText('1 2 3').waitFor();
  writeFileSync(path.join(project, 'vite.config.mjs'), `${readFileSync(path.join(project, 'vite.config.mjs'), 'utf8')}\n// changed\n`);
  await panel.getByRole('log').getByText('149 150').waitFor({ timeout: 15_000 });
  const [chat] = readdirSync(path.join(home, 'data/chats')).filter((f) => f.endsWith('.jsonl'));
  // The same process has said all of it.
  expect(textOf(chatOf(home, chat!.replace('.jsonl', ''))).trim()).toBe(Array.from({ length: 150 }, (_, i) => i + 1).join(' '));
  await field.waitFor();
  // The key is the same, so whoever had the panel open goes on.
  expect(await (await fetch(`${site.url}/__vibeness/panel`)).text()).toContain(site.token);
  expect(problems).toEqual([]);
  await end();
}, 40_000);

test('two dev servers of one project do not write in one home', async () => {
  const project = repository(path.join(folder, 'twice'), { 'index.html': PAGE });
  const vibeness = path.join(folder, 'twice-user');
  // Its home is then the usual one.
  const one = await startSite(release, '', project, vibeness, { DEVTOOLS_HOME: undefined, CACHE: path.join(folder, 'c1') });
  const two = await startSite(release, '', project, vibeness, { DEVTOOLS_HOME: undefined, CACHE: path.join(folder, 'c2') });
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
