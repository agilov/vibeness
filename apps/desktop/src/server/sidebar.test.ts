import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  addGroup, canMove, editGroup, EMPTY_LAYOUT, isGroup, move, pin, placeNew, readLayout, removeGroup, type SidebarItem, type SidebarLayout, step, unpin,
} from './sidebar';
import { SidebarStore } from './sidebar-store';

/** `a [g: b c] d` for a list of items. */
const show = (items: SidebarItem[]): string => items.map((i) => (isGroup(i) ? `[${i.group}: ${show(i.items)}]` : i.chat.slice(2))).join(' ');
const both = (l: SidebarLayout) => `${show(l.pinned)} | ${show(l.items)}`;
const chat = (id: string) => ({ chat: `l:${id}` });
const group = (id: string, ...items: SidebarItem[]) => ({ group: id, name: id, folded: false, items });
const layout = (items: SidebarItem[], pinned: SidebarItem[] = []): SidebarLayout => ({ pinned, items, hosts: ['l'] });

test('moves chats and groups within a list, into a group and out of it', () => {
  const l = layout([chat('a'), group('g', chat('b'), chat('c')), chat('d')]);
  expect(both(move(l, 'l:a', { area: 'items', group: null, index: 3 }))).toBe(' | [g: b c] d a');
  expect(both(move(l, 'l:d', { area: 'items', group: null, index: 0 }))).toBe(' | d a [g: b c]');
  expect(both(move(l, 'l:a', { area: 'items', group: 'g', index: 1 }))).toBe(' | [g: b a c] d');
  expect(both(move(l, 'l:b', { area: 'items', group: null, index: 3 }))).toBe(' | a [g: c] d b');
  expect(both(move(l, 'l:b', { area: 'items', group: 'g', index: 2 }))).toBe(' | a [g: c b] d');
  expect(both(move(l, 'g', { area: 'items', group: null, index: 0 }))).toBe(' | [g: b c] a d');
  // To where it is already.
  for (const index of [0, 1]) expect(move(l, 'l:a', { area: 'items', group: null, index })).toBe(l);
  expect(both(step(l, 'l:a', 1))).toBe(' | [g: b c] a d');
  expect(both(step(l, 'l:c', -1))).toBe(' | a [g: c b] d');
  expect(step(l, 'l:a', -1)).toBe(l);
  expect(step(l, 'l:d', 1)).toBe(l);
});

test('no fourth level, and no group in itself', () => {
  const l = layout([group('1', group('2', group('3', chat('a')))), group('x', group('y')), chat('b')]);
  const into = (id: string, g: string) => canMove(l, id, { area: 'items', group: g, index: 0 });
  expect(into('l:b', '3')).toBe(true);
  expect([into('x', '1'), into('x', '2'), into('x', '3')]).toEqual([true, false, false]);
  expect([into('y', '2'), into('y', '3')]).toEqual([true, false]);
  expect([into('1', '1'), into('1', '3'), into('x', 'y')]).toEqual([false, false, false]);
  expect(addGroup(l, 'n', 'New', { area: 'items', group: '3', index: 0 })).toBe(l);
  expect(both(addGroup(l, 'n', 'New', { area: 'items', group: 'y', index: 0 }))).toContain('[x: [y: [n: ]]]');
});

test('pinned ones are an area of their own', () => {
  let l = layout([chat('a'), group('g', chat('b'), chat('c'))], [chat('p')]);
  expect(canMove(l, 'l:a', { area: 'pinned', group: null, index: 0 })).toBe(false);
  expect(canMove(l, 'l:p', { area: 'items', group: 'g', index: 0 })).toBe(false);
  l = pin(pin(l, 'l:b'), 'l:a');
  expect(both(l)).toBe('p b a | [g: c]');
  l = move(l, 'l:a', { area: 'pinned', group: null, index: 0 });
  expect(both(l)).toBe('a p b | [g: c]');
  // Back to its group, or to the top if that is gone.
  expect(both(unpin(l, 'l:b'))).toBe('a p | [g: b c]');
  expect(both(unpin(removeGroup(l, 'g'), 'l:b'))).toBe('a p | b c');
  expect(both(unpin(unpin(l, 'l:p'), 'l:a'))).toBe('b | a p [g: c]');
});

test('deleting a group keeps what was in it, in its place', () => {
  const l = layout([chat('a'), group('g', chat('b'), group('h', chat('c'))), chat('d')]);
  expect(both(removeGroup(l, 'g'))).toBe(' | a b [h: c] d');
  expect(both(removeGroup(l, 'h'))).toBe(' | a [g: b c] d');
  expect(editGroup(l, 'h', { folded: true, name: 'H' }).items[1]).toMatchObject({ items: [{}, { group: 'h', folded: true, name: 'H' }] });
});

test('new chats come to the top; chats of a new machine keep their order below', () => {
  let l = placeNew(EMPTY_LAYOUT, ['l:a', 'l:b']);
  expect(both(l)).toBe(' | a b');
  l = placeNew(l, ['l:n', 'l:b', 'l:a']);
  expect(both(l)).toBe(' | n a b');
  l = placeNew(l, ['r:x', 'r:y', 'l:a']);
  expect(both(l)).toBe(' | n a b x y');
  expect(both(placeNew(l, ['r:z']))).toBe(' | z n a b x y');
  expect(placeNew(l, ['l:a'], ['l', 'r'])).toBe(l);
  // A machine without chats until now: its first one is new.
  l = placeNew(l, [], ['e']);
  expect(both(placeNew(l, ['e:1']))).toBe(' | 1 n a b x y');
});

test('reads anything, and keeps every chat once and no deeper than three groups', () => {
  expect(readLayout('x')).toEqual(EMPTY_LAYOUT);
  const deep = group('1', group('2', group('3', group('4', chat('a')), chat('b'))));
  const l = readLayout({ pinned: [chat('b'), 5, null], items: [deep, chat('a'), { group: 'e', name: '  ' }], hosts: ['l', 1] }, (id) => id === 'l:gone');
  expect(both(l)).toBe('b | [1: [2: [3: a]]] [e: ]');
  expect(l.items[1]).toMatchObject({ name: 'Group' });
  expect(both(readLayout(layout([chat('gone'), chat('c')]), (id) => id === 'l:gone'))).toBe(' | c');
});

test('a broken file costs the order only', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'vibeness-sidebar-'));
  try {
    const store = new SidebarStore(home);
    expect(store.get('default')).toEqual(EMPTY_LAYOUT);
    const l = layout([group('g', chat('a'))], [chat('b')]);
    store.save('default', l);
    expect(new SidebarStore(home).get('default')).toEqual(l);
    expect(store.get('other')).toEqual(EMPTY_LAYOUT);
    mkdirSync(path.join(home, 'sidebar'), { recursive: true });
    writeFileSync(path.join(home, 'sidebar/default.json'), '{');
    expect(store.get('default')).toEqual(EMPTY_LAYOUT);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
