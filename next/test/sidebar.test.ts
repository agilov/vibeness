import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { dropAt, rowsOf, type PlacedRow } from '../features/sidebar/drop.ts';
import {
  addGroup, canMove, editGroup, EMPTY_LAYOUT, isGroup, move, pin, placeNew, readLayout, removeGroup, step, unpin, type SidebarItem, type SidebarLayout,
} from '../features/sidebar/layout.ts';
import { buildRelease } from '../scripts/release.ts';
import { statusOf } from '../src/base/chat.ts';
import { accept, AGENT, chatOf, drop, Remote, repository, startCore, temp, until, writeFeature } from './help.ts';

/** `a [g: b c] d` for a list of items. */
const show = (items: SidebarItem[]): string => items.map((i) => (isGroup(i) ? `[${i.group}: ${show(i.items)}]` : i.chat)).join(' ');
const both = (l: SidebarLayout) => `${show(l.pinned)} | ${show(l.items)}`;
const chat = (id: string) => ({ chat: id });
const group = (id: string, ...items: SidebarItem[]) => ({ group: id, name: id, folded: false, items });
const layout = (items: SidebarItem[], pinned: SidebarItem[] = []): SidebarLayout => ({ pinned, items });

describe('the layout', () => {
  test('moves chats and groups within a list, into a group and out of it', () => {
    const l = layout([chat('a'), group('g', chat('b'), chat('c')), chat('d')]);
    expect(both(move(l, 'a', { area: 'items', group: null, index: 3 }))).toBe(' | [g: b c] d a');
    expect(both(move(l, 'd', { area: 'items', group: null, index: 0 }))).toBe(' | d a [g: b c]');
    expect(both(move(l, 'a', { area: 'items', group: 'g', index: 1 }))).toBe(' | [g: b a c] d');
    expect(both(move(l, 'b', { area: 'items', group: null, index: 3 }))).toBe(' | a [g: c] d b');
    expect(both(move(l, 'b', { area: 'items', group: 'g', index: 2 }))).toBe(' | a [g: c b] d');
    expect(both(move(l, 'g', { area: 'items', group: null, index: 0 }))).toBe(' | [g: b c] a d');
    // To where it is already.
    for (const index of [0, 1]) expect(move(l, 'a', { area: 'items', group: null, index })).toBe(l);
    expect(both(step(l, 'a', 1))).toBe(' | [g: b c] a d');
    expect(both(step(l, 'c', -1))).toBe(' | a [g: c b] d');
    expect(step(l, 'a', -1)).toBe(l);
    expect(step(l, 'd', 1)).toBe(l);
  });

  test('no fourth level, and no group in itself', () => {
    const l = layout([group('1', group('2', group('3', chat('a')))), group('x', group('y')), chat('b')]);
    const into = (id: string, g: string) => canMove(l, id, { area: 'items', group: g, index: 0 });
    expect(into('b', '3')).toBe(true);
    expect([into('x', '1'), into('x', '2'), into('x', '3')]).toEqual([true, false, false]);
    expect([into('y', '2'), into('y', '3')]).toEqual([true, false]);
    expect([into('1', '1'), into('1', '3'), into('x', 'y')]).toEqual([false, false, false]);
    expect(addGroup(l, 'n', 'New', { area: 'items', group: '3', index: 0 })).toBe(l);
    expect(both(addGroup(l, 'n', 'New', { area: 'items', group: 'y', index: 0 }))).toContain('[x: [y: [n: ]]]');
  });

  test('pinned ones are an area of their own', () => {
    let l = layout([chat('a'), group('g', chat('b'), chat('c'))], [chat('p')]);
    expect(canMove(l, 'a', { area: 'pinned', group: null, index: 0 })).toBe(false);
    expect(canMove(l, 'p', { area: 'items', group: 'g', index: 0 })).toBe(false);
    l = pin(pin(l, 'b'), 'a');
    expect(both(l)).toBe('p b a | [g: c]');
    l = move(l, 'a', { area: 'pinned', group: null, index: 0 });
    expect(both(l)).toBe('a p b | [g: c]');
    // Back to its group, or to the top if that is gone.
    expect(both(unpin(l, 'b'))).toBe('a p | [g: b c]');
    expect(both(unpin(removeGroup(l, 'g'), 'b'))).toBe('a p | b c');
    expect(both(unpin(unpin(l, 'p'), 'a'))).toBe('b | a p [g: c]');
  });

  test('removing a group keeps what was in it, in its place', () => {
    const l = layout([chat('a'), group('g', chat('b'), group('h', chat('c'))), chat('d')]);
    expect(both(removeGroup(l, 'g'))).toBe(' | a b [h: c] d');
    expect(both(removeGroup(l, 'h'))).toBe(' | a [g: b c] d');
    expect(editGroup(l, 'h', { folded: true, name: 'H' }).items[1]).toMatchObject({ items: [{}, { group: 'h', folded: true, name: 'H' }] });
  });

  test('new chats come to the top, the newest first', () => {
    const l = placeNew(EMPTY_LAYOUT, ['a', 'b']);
    expect(both(l)).toBe(' | a b');
    expect(both(placeNew(l, ['n', 'm', 'b', 'a']))).toBe(' | n m a b');
    expect(placeNew(l, ['b'])).toBe(l);
  });

  test('reads anything, and keeps every chat once and no deeper than three groups', () => {
    expect(readLayout('x')).toEqual(EMPTY_LAYOUT);
    const deep = group('1', group('2', group('3', group('4', chat('a')), chat('b'))));
    const l = readLayout({ pinned: [chat('b'), 5, null], items: [deep, chat('a'), { group: 'e', name: '  ' }] });
    expect(both(l)).toBe('b | [1: [2: [3: a]]] [e: ]');
    expect(l.items[1]).toMatchObject({ name: 'Group' });
    expect(both(readLayout(layout([chat('gone'), chat('c')]), (id) => id === 'gone'))).toBe(' | c');
  });
});

describe('where a drop lands', () => {
  // a / g (open): b, h (open, empty) / f (folded, 2) / z, each 20 high
  const tree = [chat('a'), group('g', chat('b'), group('h')), { ...group('f', chat('x'), chat('y')), folded: true }, chat('gone'), chat('z')];
  const rows = rowsOf('items', tree, (id) => id !== 'gone', (_, folded) => !folded).map((r, n): PlacedRow => ({ ...r, top: n * 20, bottom: n * 20 + 20 }));
  const at = (y: number, level = 0, allowed: Parameters<typeof dropAt>[3] = () => true) => {
    const found = dropAt(rows, y, level, allowed);
    return found && `${found.place.group ?? 'top'}:${found.place.index}${'into' in found ? ' into' : ` @${found.line.y}/${found.line.depth}`}`;
  };

  test('the lines are those that can be seen', () => {
    expect(rows.map((r) => `${'>'.repeat(r.depth)}${r.id}:${r.index}`)).toEqual(['a:0', 'g:1', '>b:0', '>h:1', 'f:2', 'z:4']);
  });

  test('between two rows, at the ends, and into a folded group', () => {
    expect(at(2)).toBe('top:0 @0/0');
    expect(at(-50)).toBe('top:0 @0/0');
    expect(at(18)).toBe('top:1 @20/0');
    expect(at(38)).toBe('g:0 @40/1');
    expect(at(58)).toBe('g:1 @60/1');
    expect(at(90)).toBe('f:2 into');
    expect(at(84)).toBe('top:2 @80/0');
    expect(at(97)).toBe('top:3 @100/0');
    expect(at(900)).toBe('top:5 @120/0');
  });

  test('below the end of a group the pointer decides on the level', () => {
    expect([at(78, 0), at(78, 1), at(78, 2), at(78, 9)]).toEqual(['top:2 @80/0', 'g:2 @80/1', 'h:0 @80/2', 'h:0 @80/2']);
  });

  test('offers only what is allowed', () => {
    expect(at(78, 2, (p) => p.group !== 'h')).toBe('g:2 @80/1');
    expect(at(90, 0, (p) => p.group === null)).toBe('top:3 @100/0');
    expect(at(58, 1, () => false)).toBeNull();
    expect(dropAt([], 5, 0, () => true)).toBeNull();
  });
});

// ── With a core ──

const SHOTS = process.env.SHOTS;
let folder: string;
let release: string;
let browser: Browser;
beforeAll(async () => {
  folder = temp();
  release = await buildRelease(path.join(folder, '1'), '1');
  browser = await chromium.launch();
}, 30_000);
afterAll(async () => {
  await browser.close();
  drop(folder);
});

type Running = Awaited<ReturnType<typeof startCore>>;
const begin = (name: string) => startCore({ release, home: path.join(folder, name) });
/** Chats that were never written in need no agent. The last one is the newest. */
async function make(running: Running, home: string, titles: string[], profile?: string): Promise<Record<string, string>> {
  const made: Record<string, string> = {};
  for (const title of titles) {
    made[title] = await running.owner.call<string>('chats.create', { folder: home, title }, profile);
    await Bun.sleep(3);
  }
  return made;
}
const kept = async (owner: Remote, profile = 'default') => (await owner.states())[profile === 'default' ? 'sidebar.layout' : `sidebar.layout@${profile}`];

test('the core gives a place to new chats, drops those that are gone, and keeps profiles apart', async () => {
  const home = path.join(folder, 'core');
  let running = await begin('core');
  const { a, b } = await make(running, home, ['a', 'b']);
  const work = await running.owner.call<string>('profiles.add', { name: 'Work' });
  const { w } = await make(running, home, ['w'], work);
  expect(both(await kept(running.owner))).toBe(` | ${b} ${a}`);
  expect(both(await kept(running.owner, work))).toBe(` | ${w}`);

  // What a window sends is read with care: chats of others, chats that are gone, chats it does not know yet.
  const sent = { pinned: [chat(b!)], items: [group('g', chat('gone'), chat(w!))], more: 1 };
  await running.owner.call('sidebar.arrange', { profile: 'default', layout: sent }, work);
  expect(both(await kept(running.owner))).toBe(`${b} | ${a} [g: ]`);
  expect(both(await kept(running.owner, work))).toBe(` | ${w}`);
  const { rev } = await kept(running.owner);
  expect(await running.owner.call<number>('sidebar.arrange', { profile: 'default', layout: await kept(running.owner) })).toBe(rev);
  await expect(running.owner.call('sidebar.arrange', { profile: 'nobody', layout: sent })).rejects.toThrow('no profile');

  await running.owner.call('chats.remove', { chat: b });
  await running.owner.call('chats.remove', { chat: w });
  expect(both(await kept(running.owner))).toBe(` | ${a} [g: ]`);
  expect(both(await kept(running.owner, work))).toBe(' | ');
  const before = await kept(running.owner);
  await running.stop();
  running = await begin('core');
  expect(await kept(running.owner)).toEqual(before);
  await running.stop();
}, 20_000);

test('the list of chats tells of subagents, but not to a website', async () => {
  const home = path.join(folder, 'told');
  writeFeature(path.join(home, 'user-features'), 'site', {
    'core.ts': `import { AgentKind, feature } from '@vibeness/sdk';
      export default feature((v) => v.add(AgentKind, { title: 'Confined', careful: { mode: 'ask' }, command: () => (${JSON.stringify({ command: AGENT.command, args: [...AGENT.args, '--offers', 'config'] })}), confined: () => ({}) }, { name: 'agent' }));`,
  });
  let running = await begin('told');
  await accept(running.owner, 'site');
  const { owner } = running;
  const id = await owner.call<string>('chats.create', { folder: home, title: 'x' });
  await owner.call('chats.send', { chat: id, text: 'team' });
  await until('the question', () => chatOf(home, id).asks.length === 1);
  const seen = async (from: Remote) => (await from.states())['base.chats'].find((c: any) => c.id === id);
  expect((await seen(owner)).subagents).toEqual([
    { id: 'sub-1', parent: null, number: 1, title: 'Read the docs', state: 'done' },
    { id: 'sub-2', parent: null, number: 2, title: 'Try it', state: 'waiting' },
  ]);
  const site = await owner.call<string>('chats.create', { folder: home, title: 'site', agent: 'site.agent', from: { kind: 'guest', site: 'https://example.com' } });
  const guest = new Remote(running.url, running.core.admit({ kind: 'guest', chat: site }));
  await owner.call('chats.send', { chat: site, text: 'team' });
  await until('subagents', () => chatOf(home, site).subagents.length === 2);
  expect((await guest.states())['base.chats']).toEqual([expect.objectContaining({ id: site, agent: null, subagents: [] })]);
  expect((await guest.states())['sidebar.layout']).toBeUndefined();
  await running.stop();

  // Also of a chat that is not read any more.
  running = await begin('told');
  await running.stop();
  running = await begin('told');
  const states = async () => (await seen(running.owner)).subagents.map((a: any) => a.state);
  expect(running.core.chats.awake).toBe(0);
  expect(await states()).toEqual(['done', 'stopped']);
  await running.stop();
  // A list from before chats told of them is not used.
  const index = path.join(home, 'data/chats/index.json');
  const { chats } = JSON.parse(readFileSync(index, 'utf8'));
  for (const { summary } of Object.values<any>(chats)) delete summary.subagents;
  writeFileSync(index, JSON.stringify({ v: 1, chats }));
  running = await begin('told');
  expect(await states()).toEqual(['done', 'stopped']);
  await running.stop();
}, 20_000);

// ── In the window ──

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `sidebar-${name}.png`) });
};
async function open(running: Running, height = 760) {
  // With connections of its own, as another window has them.
  const context = await browser.newContext({ viewport: { width: 1200, height } });
  const page = await context.newPage();
  page.setDefaultTimeout(3_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('ERR_') && problems.push(m.text()));
  await page.goto(`${running.url}/#owner`);
  // The pages come with their features, and each moves the list down.
  for (const name of ['New chat', 'Search', 'Features', 'Profiles']) await page.locator('.side').getByRole('button', { name, exact: true }).waitFor();
  return { page, problems, close: () => context.close() };
}
const rowOf = (page: Page, title: string) => page.locator('[data-row]').filter({ has: page.locator('.vn-thread-title').getByText(title, { exact: true }) });
/** The sidebar as text: `>` for a level, `*` for pinned. */
const tree = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[role=tree]')].flatMap((t) =>
      [...t.querySelectorAll('[data-row]')].map((r) => `${t.ariaLabel === 'Pinned' ? '*' : ''}${'>'.repeat(Number(r.ariaLevel) - 1)}${r.querySelector('.vn-thread-title')?.textContent}`),
    ),
  );
async function becomes<T>(look: () => Promise<T>, wanted: T): Promise<void> {
  await until('', async () => Bun.deepEquals(await look(), wanted), 3_000).catch(() => {});
  expect((await look()) as unknown).toEqual(wanted);
}
const pick = async (page: Page, title: string, ...names: string[]) => {
  await rowOf(page, title).click({ button: 'right' });
  for (const name of names) await page.getByRole('menu').getByRole('menuitem', { name, exact: true }).click();
};
const makeGroup = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'New group', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page.keyboard.press('Enter');
  await rowOf(page, name).waitFor();
};
/** `part`: how far down the target the pointer goes, from 0 to 1. */
const dragTo = async (page: Page, from: Locator, to: Locator, part: number, { x = 20, let_go = true } = {}) => {
  const a = (await from.boundingBox())!;
  await page.mouse.move(a.x + 40, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 50, a.y + a.height / 2 + 8, { steps: 3 });
  const b = (await to.boundingBox())!;
  await page.mouse.move(b.x + x, b.y + b.height * part, { steps: 6 });
  await Bun.sleep(60);
  if (let_go) await page.mouse.up();
};

test('groups by dragging, no deeper than three, kept after a restart', async () => {
  const home = path.join(folder, 'drag');
  let running = await begin('drag');
  await make(running, home, ['four', 'three', 'two', 'one']);
  const { page, problems, close } = await open(running);
  await becomes(() => tree(page), ['one', 'two', 'three', 'four']);
  await dragTo(page, rowOf(page, 'three'), rowOf(page, 'one'), 0.1);
  await becomes(() => tree(page), ['three', 'one', 'two', 'four']);
  // Dragging was no click, also when it ends where it began.
  await dragTo(page, rowOf(page, 'three'), rowOf(page, 'three'), 0.5, { x: 90 });
  await Bun.sleep(100);
  expect(await rowOf(page, 'three').getAttribute('data-active')).toBe('false');
  expect(await page.locator('.vn-drag-ghost, .vn-drop-line').count()).toBe(0);

  for (const name of ['C', 'B', 'A']) await makeGroup(page, name);
  await becomes(async () => (await tree(page)).slice(0, 4), ['A', 'B', 'C', 'three']);
  // Into an open, empty group: right below its line, to the right.
  await dragTo(page, rowOf(page, 'B'), rowOf(page, 'A'), 0.9, { x: 40 });
  await dragTo(page, rowOf(page, 'C'), rowOf(page, 'B'), 0.9, { x: 60 });
  await dragTo(page, rowOf(page, 'three'), rowOf(page, 'C'), 0.9, { x: 80, let_go: false });
  await page.locator('.vn-drop-line').waitFor();
  await shot(page, 'dragging');
  await page.mouse.up();
  await becomes(async () => (await tree(page)).slice(0, 4), ['A', '>B', '>>C', '>>>three']);

  // A fourth level is not offered: right below C there is no other, and below its last chat it lands beside C.
  await makeGroup(page, 'D');
  await dragTo(page, rowOf(page, 'D'), rowOf(page, 'C'), 0.9, { x: 120, let_go: false });
  expect(await page.locator('.vn-drag-ghost').getAttribute('data-allowed')).toBe('false');
  await page.mouse.up();
  expect((await tree(page))[0]).toBe('D');
  await dragTo(page, rowOf(page, 'D'), rowOf(page, 'three'), 0.9, { x: 120 });
  await becomes(async () => (await tree(page)).slice(0, 5), ['A', '>B', '>>C', '>>>three', '>>D']);

  // A group moves with all that is in it.
  await dragTo(page, rowOf(page, 'A'), rowOf(page, 'four'), 0.9, { x: 5 });
  const now = ['one', 'two', 'four', 'A', '>B', '>>C', '>>>three', '>>D'];
  await becomes(() => tree(page), now);
  expect(problems).toEqual([]);
  await close();
  await running.stop();

  running = await begin('drag');
  const again = await open(running);
  await becomes(() => tree(again.page), now);
  await again.close();
  await running.stop();
}, 40_000);

test('a folded group takes a chat, opens for a moment, says what goes on in it, and gives its chats back', async () => {
  const running = await begin('fold');
  const made = await make(running, path.join(folder, 'fold'), ['c', 'b', 'a']);
  const { page, problems, close } = await open(running);
  await makeGroup(page, 'Work');
  await rowOf(page, 'Work').click();
  expect(await rowOf(page, 'Work').getAttribute('aria-expanded')).toBe('false');
  await dragTo(page, rowOf(page, 'a'), rowOf(page, 'Work'), 0.5);
  await becomes(() => tree(page), ['Work', 'b', 'c']);

  await dragTo(page, rowOf(page, 'b'), rowOf(page, 'Work'), 0.5, { let_go: false });
  await rowOf(page, 'a').waitFor();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await becomes(() => tree(page), ['Work', 'b', 'c']);
  expect(await page.evaluate(() => document.body.dataset.dragging)).toBeUndefined();

  await running.owner.call('chats.send', { chat: made.a, text: 'ask' });
  await page.locator('[data-row][data-state=waiting]').filter({ hasText: 'Work' }).waitFor();
  await rowOf(page, 'Work').click();
  await page.getByRole('treeitem', { name: 'a, waiting for approval' }).waitFor();
  expect(await rowOf(page, 'Work').getAttribute('data-state')).toBeNull();
  await pick(page, 'Work', 'Remove group');
  await becomes(() => tree(page), ['a', 'b', 'c']);
  expect(problems).toEqual([]);
  await close();
  await running.stop();
}, 30_000);

test('pinned ones are an area of their own', async () => {
  const running = await begin('pin');
  await make(running, path.join(folder, 'pin'), ['d', 'c', 'b', 'a']);
  const { page, problems, close } = await open(running);
  await makeGroup(page, 'Work');
  await pick(page, 'a', 'Move to…', 'Work');
  await becomes(() => tree(page), ['Work', '>a', 'b', 'c', 'd']);
  await pick(page, 'b', 'Pin');
  await pick(page, 'a', 'Pin');
  await becomes(() => tree(page), ['*b', '*a', 'Work', 'c', 'd']);
  await shot(page, 'pinned');
  // Among themselves, but not in or out.
  await dragTo(page, rowOf(page, 'a'), rowOf(page, 'b'), 0.1);
  await becomes(() => tree(page), ['*a', '*b', 'Work', 'c', 'd']);
  await dragTo(page, rowOf(page, 'c'), rowOf(page, 'b'), 0.1, { let_go: false });
  expect(await page.locator('.vn-drag-ghost').getAttribute('data-allowed')).toBe('false');
  await page.mouse.up();
  await dragTo(page, rowOf(page, 'b'), rowOf(page, 'd'), 0.5);
  await Bun.sleep(200);
  expect(await tree(page)).toEqual(['*a', '*b', 'Work', 'c', 'd']);
  await pick(page, 'a', 'Unpin');
  await becomes(() => tree(page), ['*b', 'Work', '>a', 'c', 'd']);
  expect(problems).toEqual([]);
  await close();
  await running.stop();
}, 30_000);

test('works with the keyboard alone, and shows in another window at once', async () => {
  const running = await begin('keys');
  await running.say('second');
  await running.say('first');
  const { page, problems, close } = await open(running);
  const second = await open(running);
  await becomes(() => tree(second.page), ['first', 'second']);
  await page.bringToFront();
  const focused = () => page.evaluate(() => document.activeElement?.closest('[data-row]')?.querySelector('.vn-thread-title')?.textContent);

  await rowOf(page, 'first').focus();
  // As fast as they come: none is lost, and none overtakes another.
  for (let i = 0; i < 5; i++) await page.keyboard.press(i % 2 ? 'Alt+ArrowUp' : 'Alt+ArrowDown');
  await becomes(() => tree(page), ['second', 'first']);
  await becomes(focused, 'first');
  await becomes(() => tree(second.page), ['second', 'first']);

  await page.keyboard.press('Shift+F10');
  await page.getByRole('menu').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('menu').waitFor({ state: 'detached' });
  await becomes(focused, 'first');
  // Move to… / New group, with the arrows. The last entry is one up from the first.
  await page.keyboard.press('Shift+F10');
  for (const key of ['ArrowDown', 'ArrowDown', 'Enter']) await page.keyboard.press(key);
  await page.getByRole('menuitem', { name: 'Back' }).waitFor();
  for (const key of ['ArrowUp', 'Enter']) await page.keyboard.press(key);
  await page.getByRole('textbox', { name: 'Name' }).waitFor();
  await page.keyboard.type('Cart');
  await page.keyboard.press('Enter');
  await becomes(() => tree(page), ['second', 'Cart', '>first']);
  await becomes(focused, 'Cart');

  await page.keyboard.press('ArrowLeft');
  await becomes(() => tree(second.page), ['second', 'Cart']);
  await page.keyboard.press('F2');
  await page.keyboard.type('Basket');
  await page.keyboard.press('Enter');
  await becomes(() => tree(second.page), ['second', 'Basket']);
  await becomes(focused, 'Basket');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('F2');
  await page.keyboard.type('Not this');
  await page.keyboard.press('Escape');
  await becomes(focused, 'second');
  await page.keyboard.press('F2');
  await page.keyboard.type('Another name');
  await page.keyboard.press('Enter');
  await becomes(() => tree(second.page), ['Another name', 'Basket']);
  await becomes(focused, 'Another name');
  await page.keyboard.press('Enter');
  await page.getByRole('log').getByText('second (1)').waitFor();
  // And the other way round: what was changed here last is not held on to.
  await rowOf(second.page, 'Basket').focus();
  await second.page.keyboard.press('Alt+ArrowUp');
  await becomes(() => tree(page), ['Basket', 'Another name']);
  expect([...problems, ...second.problems]).toEqual([]);
  await second.close();
  await close();
  await running.stop();
}, 30_000);

test('nothing moves by itself: a chat that has finished is marked until it is seen', async () => {
  const running = await begin('unread');
  const { id } = await running.say('older');
  await running.say('newer');
  const { page, problems, close } = await open(running);
  await page.getByRole('button', { name: 'idle newer' }).click();
  await running.owner.call('chats.send', { chat: id, text: 'count 20 10' });
  await page.locator('[data-row][data-state=running]').filter({ hasText: 'older' }).waitFor();
  await page.locator('[data-row][data-state=unread]').filter({ hasText: 'older' }).waitFor();
  expect(await tree(page)).toEqual(['newer', 'older']);
  await shot(page, 'unread');
  // Kept by this window; another one sees it for the first time.
  await page.reload();
  await page.locator('[data-row][data-state=unread]').filter({ hasText: 'older' }).waitFor();
  const second = await open(running);
  await rowOf(second.page, 'older').waitFor();
  expect(await second.page.locator('[data-state=unread]').count()).toBe(0);
  await second.close();
  await rowOf(page, 'older').click();
  await page.locator('[data-row][data-state=unread]').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'idle newer' }).click();
  await Bun.sleep(100);
  expect(await page.locator('[data-state=unread]').count()).toBe(0);

  await page.getByRole('button', { name: 'New chat' }).click();
  await page.getByLabel('Message', { exact: true }).fill('crash');
  await page.keyboard.press('Enter');
  await becomes(() => tree(page), ['crash', 'newer', 'older']);
  await page.getByRole('treeitem', { name: 'crash, failed' }).waitFor();
  expect(problems).toEqual([]);
  await close();
  await running.stop();
}, 30_000);

test('subagents are below their chat while they matter, and open from there', async () => {
  const home = path.join(folder, 'team');
  const running = await begin('team');
  const { id } = await running.say('other');
  const { page, problems, close } = await open(running);
  await page.getByLabel('Message', { exact: true }).fill('team');
  await page.keyboard.press('Enter');
  const second = page.getByRole('treeitem', { name: 'Subagent 2: Try it, waiting for approval' });
  await second.waitFor();
  const lines = () => page.locator('.vn-subagent-item').allInnerTexts().then((all) => all.map((t) => t.replace(/\s+/g, ' ')));
  await becomes(lines, ['2 Try it', '1 finished']);
  await page.getByRole('button', { name: '1 finished' }).click();
  await becomes(lines, ['1 Read the docs', '2 Try it', '1 finished']);
  await page.getByRole('button', { name: '1 finished' }).click();
  await shot(page, 'subagents');

  // From another chat, straight to the subagent.
  await rowOf(page, 'other').click();
  await page.getByRole('log').getByText('other (1)').waitFor();
  await second.click();
  await page.getByRole('region', { name: 'Subagent 2' }).waitFor();
  expect(await second.getAttribute('aria-selected')).toBe('true');
  expect(await rowOf(page, 'team').getAttribute('aria-selected')).toBe('false');
  // Whoever goes to another chat and back finds the chat, also without the sidebar.
  for (const title of ['other', 'team']) {
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByLabel('Search', { exact: true }).fill(title);
    await page.getByRole('button', { name: `${title} Chat` }).click();
    await page.getByRole('log').getByText(title, { exact: true }).waitFor();
  }
  expect(await page.getByRole('region', { name: 'Subagent 2' }).count()).toBe(0);
  await second.click();
  await page.getByRole('region', { name: 'Subagent 2' }).waitFor();
  await rowOf(page, 'team').click();
  await page.getByRole('region', { name: 'Subagent 2' }).waitFor({ state: 'detached' });
  await second.click();
  await page.getByRole('region', { name: 'Subagent 2' }).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Allow' }).click();
  await becomes(lines, ['2 finished']);
  // One that has finished stays in sight while it is open.
  await page.getByRole('button', { name: '2 finished' }).click();
  await page.getByRole('treeitem', { name: 'Subagent 1: Read the docs, finished' }).click();
  await page.getByRole('button', { name: '1 finished' }).click();
  await becomes(lines, ['1 Read the docs', '1 finished']);
  // A chat is dropped below the subagents of another, not between them.
  await dragTo(page, rowOf(page, 'team'), rowOf(page, 'other'), 0.9);
  await becomes(() => tree(page), ['other', 'team']);
  const last = page.locator('.vn-subagent-item').last();
  await dragTo(page, rowOf(page, 'other'), last, 0.9, { let_go: false });
  const [line, end] = [(await page.locator('.vn-drop-line').boundingBox())!, (await last.boundingBox())!];
  expect(Math.abs(line.y + 1 - (end.y + end.height))).toBeLessThan(2);
  await page.mouse.up();
  await becomes(() => tree(page), ['team', 'other']);
  expect(statusOf(chatOf(home, id))).toBe('idle');
  expect(problems).toEqual([]);
  await close();
  await running.stop();
}, 30_000);

test('each profile has its own order, also when it is changed right before the window goes to another', async () => {
  const home = path.join(folder, 'two');
  let running = await begin('two');
  const work = await running.owner.call<string>('profiles.add', { name: 'Work' });
  await make(running, home, ['h2', 'h1']);
  await make(running, home, ['w2', 'w1'], work);
  const { page, problems, close } = await open(running);
  const to = async (on: Page, name: string) => {
    await on.getByRole('group', { name: 'Profile', exact: true }).getByRole('combobox').click();
    await on.getByRole('option', { name, exact: true }).click();
  };
  await becomes(() => tree(page), ['h1', 'h2']);
  await makeGroup(page, 'Home');
  // The first change takes long, so the others could overtake it, and the window is in another profile by then.
  let slow = 800;
  await page.route('**/call', async (route) => {
    if (route.request().postData()?.includes('sidebar.arrange')) {
      const ms = slow;
      slow = 50;
      await Bun.sleep(ms);
    }
    await route.continue();
  });
  await rowOf(page, 'h1').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('Alt+ArrowUp');
  await page.keyboard.press('Alt+ArrowUp');
  await becomes(() => tree(page), ['h1', 'Home', 'h2']);
  await to(page, 'Work');
  await becomes(() => tree(page), ['w1', 'w2']);
  await Bun.sleep(1_500);
  await becomes(() => tree(page), ['w1', 'w2']);
  await rowOf(page, 'w1').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await becomes(() => tree(page), ['w2', 'w1']);
  await to(page, 'Personal');
  await becomes(() => tree(page), ['h1', 'Home', 'h2']);
  await Bun.sleep(600);
  expect(problems).toEqual([]);
  await close();
  await running.stop();

  running = await begin('two');
  const again = await open(running);
  await becomes(() => tree(again.page), ['h1', 'Home', 'h2']);
  await to(again.page, 'Work');
  await becomes(() => tree(again.page), ['w2', 'w1']);
  await again.close();
  await running.stop();
}, 40_000);

test('a chat is removed here or elsewhere, and one that is needed is not', async () => {
  const home = path.join(folder, 'remove');
  const running = await begin('remove');
  const { owner } = running;
  const { b, d } = await make(running, home, ['d', 'c', 'b', 'a']);
  const { page, problems, close } = await open(running);
  await makeGroup(page, 'Work');
  await pick(page, 'b', 'Move to…', 'Work');
  await rowOf(page, 'b').click();
  await owner.call('chats.remove', { chat: b });
  await becomes(() => tree(page), ['Work', 'a', 'c', 'd']);
  await page.getByRole('heading', { name: 'What shall we make?' }).waitFor();
  expect(show((await kept(owner)).items)).not.toContain(b!);

  await page.getByRole('button', { name: 'Remove a', exact: true }).click();
  await becomes(() => tree(page), ['Work', 'c', 'd']);
  await pick(page, 'c', 'Remove');
  await becomes(() => tree(page), ['Work', 'd']);

  await owner.call('tasks.add', { title: 'needed', brief: 'hello', folder: repository(path.join(home, 'project')) });
  await owner.call('tasks.start', { id: 'T1' });
  await becomes(() => tree(page), ['needed', 'Work', 'd']);
  await pick(page, 'needed', 'Remove');
  await page.getByRole('alertdialog').getByText('Finish the task first').waitFor();
  await shot(page, 'question');
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  await page.getByRole('alertdialog').waitFor({ state: 'detached' });
  expect(await tree(page)).toEqual(['needed', 'Work', 'd']);
  // What fails says so. The core is asked for a chat that it has just let go of.
  await page.route('**/call', async (route) => {
    if (route.request().postData()?.includes('chats.rename')) await owner.call('chats.remove', { chat: d });
    await route.continue();
  });
  await pick(page, 'd', 'Rename');
  await page.keyboard.type('x');
  await page.keyboard.press('Enter');
  await page.getByRole('alertdialog').getByText('There is no such chat').waitFor();
  expect(problems.filter((p) => !p.includes('Failed to load'))).toEqual([]);
  await close();
  await running.stop();
}, 30_000);

test('a long list scrolls while something is dragged, and the lines say more when asked', async () => {
  const running = await begin('long');
  await make(running, path.join(folder, 'long'), Array.from({ length: 40 }, (_, i) => `chat ${40 - i}`));
  const { page, problems, close } = await open(running, 500);
  const list = page.locator('.vn-threads-list');
  const box = (await list.boundingBox())!;
  const first = (await rowOf(page, 'chat 1').boundingBox())!;
  await page.mouse.move(first.x + 40, first.y + 10);
  await page.mouse.down();
  await page.mouse.move(first.x + 40, box.y + box.height - 10, { steps: 5 });
  await until('the end of the list', () => list.evaluate((el) => el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2), 20_000);
  await page.mouse.up();
  await until('the chat to be near the end', async () => (await tree(page)).indexOf('chat 1') >= 38);
  // The menu of the last line stays in the window.
  await rowOf(page, 'chat 40').click({ button: 'right' });
  const menu = (await page.getByRole('menu').boundingBox())!;
  expect(menu.y + menu.height).toBeLessThanOrEqual(500);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'What the lines show' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Folder name' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Agent' }).click();
  await page.keyboard.press('Escape');
  await rowOf(page, 'chat 40').getByText('Custom · long').waitFor();
  await page.reload();
  await rowOf(page, 'chat 40').getByText('Custom · long').waitFor();
  // The colour of the agent, as soon as there are two. This one is never started.
  expect(await page.locator('[data-agent]').count()).toBe(0);
  await running.owner.call('chats.create', { folder, title: 'A title that is much too long for the line it is in', agent: 'claude.agent' });
  await page.locator('[data-row][data-agent="claude.agent"]').getByText('Claude Code').waitFor();
  await list.evaluate((el) => el.scrollTo(0, 0));
  await page.locator('[data-row]').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to…' }).click();
  await shot(page, 'menu');
  await page.keyboard.press('Escape');
  // The same button closes what it has opened.
  const show = page.getByRole('button', { name: 'What the lines show' });
  await show.click();
  await page.getByRole('menu').waitFor();
  await show.click();
  await page.getByRole('menu').waitFor({ state: 'detached' });
  expect(problems).toEqual([]);
  await close();
  await running.stop();
}, 30_000);

test('a damaged order costs the order, never a chat', async () => {
  const home = path.join(folder, 'damaged');
  let running = await begin('damaged');
  await make(running, home, ['b', 'a']);
  await running.stop();
  const file = path.join(home, 'data/profiles/default/features/sidebar/layout.json');
  expect(JSON.parse(readFileSync(file, 'utf8')).value.items).toHaveLength(2);
  writeFileSync(file, '{');
  running = await begin('damaged');
  const { page, close } = await open(running);
  await becomes(() => tree(page), ['a', 'b']);
  await rowOf(page, 'b').focus();
  await page.keyboard.press('Alt+ArrowUp');
  await page.getByRole('alertdialog').getByText('The order was not kept').waitFor();
  await becomes(() => tree(page), ['a', 'b']);
  await shot(page, 'damaged');
  await close();
  await running.stop();
}, 20_000);
