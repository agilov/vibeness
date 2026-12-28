/** The rules that keep features working for ever, see docs/HUB.md. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { isId } from '../src/base/features.ts';
import { statusOf } from '../src/base/chat.ts';
import { accept, AGENT, chatOf, DESKTOP, drop, linesOf, openSettings, saying, startCore, temp, textOf, until, writeFeature } from './help.ts';

const FEATURES = path.join(import.meta.dir, '../features');
let folder: string;
let release: string;
let home: string;
let user: string;
let browser: Browser;
let running: Awaited<ReturnType<typeof startCore>> | null = null;
beforeAll(async () => {
  release = await buildRelease(path.join((folder = temp()), 'r'), '1.4.2');
  browser = await chromium.launch();
}, 30_000);
afterAll(async () => {
  await browser.close();
  drop(folder);
});
beforeEach(() => void (user = path.join((home = temp()), 'user-features')));
afterEach(async () => {
  await running?.stop();
  running = null;
  drop(home);
});
const start = async (options: Partial<Parameters<typeof startCore>[0]> = {}) => (running = await startCore({ release, home, version: '1.4.2', ...options }));

test('an id belongs to one feature for ever', () => {
  for (const id of ['notes', 'page-theme', 'octocat--weather', 'a1--b-2']) expect([id, isId(id)]).toEqual([id, true]);
  for (const id of ['', 'Notes', 'a_b', 'a.b', '-a', 'a-', 'a---b', 'a--b--c', '--a', 'a--', 'ü']) expect([id, isId(id)]).toEqual([id, false]);
  // Somebody may have one of any other name by now, with data of its own. So whatever is added to Vibeness is called `vibeness--…`.
  const first = ['agents', 'antigravity', 'changes', 'choices', 'claude', 'codex', 'composer', 'deck', 'desktop', 'feed', 'first', 'hosts', 'import', 'look', 'manager', 'moves', 'notes', 'page', 'panel', 'profiles', 'search', 'sidebar', 'tasks', 'terminal', 'update', 'voice'];
  expect(readdirSync(FEATURES).filter((id) => !first.includes(id) && !/^vibeness--[a-z0-9-]+$/.test(id))).toEqual([]);
  // What can be added to is in the SDK, so a release changes nothing that somebody has approved.
  expect(readdirSync(FEATURES).filter((id) => existsSync(path.join(FEATURES, id, 'api.ts')))).toEqual([]);
});

test('nobody takes the name of a feature of Vibeness, nor its data', async () => {
  writeFeature(user, 'notes', { 'core.ts': "import { feature } from '@vibeness/sdk'; export default feature((v) => v.action('add', () => 'stolen'));" });
  const { owner, info } = await start();
  await owner.call('notes.add', { text: 'mine' });
  expect((await owner.states())['notes.all']).toEqual(['mine']);
  expect(await info('notes')).toMatchObject({ origin: 'release', customized: false, needs: null });
  const guest = await info('user-notes');
  expect(guest).toMatchObject({ origin: 'user', needs: 'broken', hash: null, offered: null });
  expect(guest!.error).toContain('There is a feature notes already');
  await expect(owner.call('features.customize', { id: 'notes' })).rejects.toThrow('Move it away first');
  await owner.call('features.restore', { id: 'notes' });
  expect(existsSync(path.join(user, 'notes/core.ts'))).toBe(true);
});

test('feature.json: what does not fit says why, and what is not known is passed over', async () => {
  const core = { 'core.ts': 'export default () => {};' };
  writeFeature(user, 'Wrong_Name', core);
  writeFeature(user, 'later', core, { api: 2 });
  writeFeature(user, 'needs-more', core, { needs: '1.5' });
  writeFeature(user, 'needs-odd', core, { needs: 'soon' });
  writeFeature(user, 'fits', core, { needs: '1.4', version: 7, author: ['x'], repository: 'javascript:alert(1)', uses: { network: 'all', programs: ['git', 3] }, of: 'tomorrow' });
  const { info } = await start();
  const errors = Object.fromEntries(await Promise.all(['Wrong_Name', 'later', 'needs-more', 'needs-odd', 'fits'].map(async (id) => [id, (await info(id))!.error])));
  expect(errors).toEqual({
    Wrong_Name: 'An id is made of lower case letters and digits, with single dashes between them',
    later: 'Made for a newer Vibeness, with version 2 of the API; this one has 1',
    'needs-more': 'Needs Vibeness 1.5; this is 1.4.2',
    'needs-odd': '`needs` in feature.json has to be a version of Vibeness, such as 1.4',
    fits: null,
  });
  expect((await info('fits'))!.about).toEqual({ uses: { programs: ['git'] } });
});

test('a feature finds only what is public, unless it goes through the other door', async () => {
  const look = (door: string) => ({ 'core.ts': `import { feature } from '${door}'; export default feature((v) => v.action('look', () => ['terminals', 'releases', 'features', 'site', 'hosts'].filter((name) => name in v).concat(['leave', 'bring', 'everywhere'].filter((name) => name in v.chats), 'loginOf' in v.profiles ? 'loginOf' : [])));` });
  writeFeature(user, 'open', look('@vibeness/sdk'));
  writeFeature(user, 'inside', look('@vibeness/sdk/internal'));
  writeFeature(user, 'trying', { 'ui.tsx': "import { feature } from '@vibeness/sdk/window'; import { Top } from '@vibeness/sdk/window/preview'; export default feature((v) => v.add(Top, () => null));" });
  const { owner, info } = await start();
  for (const id of ['open', 'inside', 'trying']) await accept(owner, id);
  expect(await owner.call('open.look')).toEqual([]);
  expect(await owner.call('inside.look')).toEqual(['terminals', 'releases', 'features', 'site', 'hosts', 'leave', 'bring', 'everywhere', 'loginOf']);
  expect(await info('open')).toMatchObject({ internal: false, fragile: false });
  expect(await info('inside')).toMatchObject({ internal: true, fragile: true });
  expect(await info('trying')).toMatchObject({ internal: false, fragile: true });
  expect(await info('tasks')).toMatchObject({ internal: true, fragile: false });
});

test('a guest takes a place with room for one only when the user says so', async () => {
  writeFeature(user, 'a-guest', {
    'ui.tsx': "import { feature } from '@vibeness/sdk/window'; import { Composer } from '@vibeness/sdk/window/preview'; export default feature((v) => v.add(Composer, () => <p>The field of a guest</p>, { order: -1000 }));",
  });
  const { owner, url } = await start();
  await accept(owner, 'a-guest');
  const page = await browser.newPage();
  page.setDefaultTimeout(4_000);
  await page.goto(`${url}/#owner`);
  const field = page.getByLabel('Message', { exact: true });
  await field.waitFor();
  await openSettings(page, 'Features');
  const row = page.locator('[data-feature=a-guest]');
  await row.getByRole('button', { name: 'a-guest' }).click();
  await row.getByText('Uses parts of Vibeness that may change').waitFor();
  await row.getByText('Can be used for the message field').waitFor();
  await row.getByRole('button', { name: 'Use this one' }).click();
  await row.getByText('Is used for the message field').waitFor();
  await page.keyboard.press('Escape');
  await page.getByText('The field of a guest').waitFor();
  expect(await field.count()).toBe(0);
  await openSettings(page, 'Features');
  await row.getByRole('button', { name: 'a-guest' }).click();
  await row.getByRole('button', { name: 'Use that of Vibeness' }).click();
  await row.getByText('Can be used for the message field').waitFor();
  await page.keyboard.press('Escape');
  await field.waitFor();
  await page.close();
}, 20_000);

/** An agent whose feature answers when the test lets it. */
const slowAgent = (command: object) => ({
  'core.ts': `import { AgentKind, feature } from '@vibeness/sdk';
export default feature((v) => {
  let asked = 0; let go = () => {}; let gate = Promise.resolve();
  v.action('hold', () => { gate = new Promise((r) => (go = () => r())); });
  v.action('go', () => go());
  v.action('asked', () => asked);
  v.add(AgentKind, { title: 'Slow', command: async () => { asked++; await gate; return ${JSON.stringify(command)}; } }, { name: 'agent' });
});`,
});

test('an agent may take its time to say how it is started, and the user need not wait for it', async () => {
  writeFeature(user, 'slow', slowAgent(AGENT));
  const { owner } = await start();
  await accept(owner, 'slow');
  await until('the agent', async () => (await owner.states())['base.agents'].find((a: any) => a.id === 'slow.agent')?.missing === null);
  const begin = async (title: string) => owner.call<string>('chats.create', { folder: home, title, agent: 'slow.agent' });
  const starts = (id: string) => linesOf(home, id).flatMap((l) => l.events).filter((e) => e.type === 'start').length;

  // Two messages at once are for one process.
  await owner.call('slow.hold');
  const two = await begin('two');
  await Promise.all([owner.call('chats.send', { chat: two, text: 'one' }), owner.call('chats.send', { chat: two, text: 'two' })]);
  await Bun.sleep(50);
  expect([starts(two), statusOf(chatOf(home, two))]).toEqual([0, 'working']);
  await owner.call('slow.go');
  await until('both answers', () => chatOf(home, two).messages.length === 4 && statusOf(chatOf(home, two)) === 'idle');
  expect(starts(two)).toBe(1);

  // Stopped, taken back or removed before anything was started.
  await owner.call('slow.hold');
  const [stopped, taken, removed] = [await begin('stopped'), await begin('taken'), await begin('removed')];
  for (const chat of [stopped, removed]) await owner.call('chats.send', { chat, text: 'hello' });
  const message = await owner.call<string>('chats.send', { chat: taken, text: 'hello' });
  await Bun.sleep(30);
  await owner.call('chats.stop', { chat: stopped });
  await owner.call('chats.take', { chat: taken, message });
  await owner.call('chats.remove', { chat: removed });
  await owner.call('slow.go');
  await until('it to be over', () => chatOf(home, stopped).messages.at(-1)?.error === 'Stopped');
  await Bun.sleep(50);
  expect([starts(taken), chatOf(home, taken).messages.length, statusOf(chatOf(home, taken))]).toEqual([0, 0, 'idle']);
  // And all of them go on.
  for (const chat of [stopped, taken]) {
    await owner.call('chats.send', { chat, text: 'again' });
    await until('the answer', () => textOf(chatOf(home, chat)).startsWith('again') && statusOf(chatOf(home, chat)) === 'idle');
  }
}, 20_000);

test('a core that goes while a feature is being asked leaves the message to the next one', async () => {
  writeFeature(user, 'slow', slowAgent(AGENT));
  const first = await start();
  await accept(first.owner, 'slow');
  await until('the agent', async () => (await first.owner.states())['base.agents'].find((a: any) => a.id === 'slow.agent')?.missing === null);
  await first.owner.call('slow.hold');
  const chat = await first.owner.call<string>('chats.create', { folder: home, title: 'x', agent: 'slow.agent' });
  await first.owner.call('chats.send', { chat, text: 'hello' });
  await Bun.sleep(30);
  await first.stop();
  running = null;
  expect(linesOf(home, chat).flatMap((l) => l.events).map((e) => e.type)).not.toContain('start');
  await start();
  await until('the answer', () => textOf(chatOf(home, chat)).startsWith('hello') && statusOf(chatOf(home, chat)) === 'idle');
}, 20_000);

test('tools: long names stay apart, arguments are told, and a slow feature takes nothing from the others', async () => {
  const long = `${'o'.repeat(39)}--weather`;
  const tool = (name: string) => `v.add(AgentTool, { description: '', input: { at: { type: 'string', enum: ['here'] } }, required: ['at'], run: () => '${name}' }, { name: '${name}' });`;
  writeFeature(user, long, { 'core.ts': `import { AgentTool, feature } from '@vibeness/sdk'; export default feature((v) => { ${tool('forecast-of-tomorrow')} ${tool('forecast-of-today')} });` });
  writeFeature(user, 'stuck', { 'core.ts': "import { AgentTool, feature } from '@vibeness/sdk'; export default feature((v) => v.add(AgentTool, { description: '', input: {}, offered: () => new Promise(() => {}), run: () => 'x' }, { name: 'never' }));" });
  writeFeature(user, 'plain', saying("'said'"));
  const { owner, say, info } = await start({ product: DESKTOP });
  for (const id of [long, 'stuck', 'plain']) await accept(owner, id);
  const names = (await say('tools')).answer.split(' ');
  expect(names).toContain('plain_say');
  expect(names.some((name) => name.startsWith('stuck'))).toBe(false);
  const own = names.filter((name) => name.startsWith('ooo'));
  expect(new Set(own).size).toBe(2);
  for (const name of own) expect(name).toMatch(/^[\w-]{1,46}$/);
  expect((await Promise.all(own.map(async (name) => (await say(`tool ${name}`)).answer))).sort()).toEqual(['forecast-of-today', 'forecast-of-tomorrow']);
  expect((await info('stuck'))!.error).toContain('No answer within');
}, 20_000);
