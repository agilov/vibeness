import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DevtoolsChats } from './devtools-chats.ts';

let dir: string;
beforeEach(() => void (dir = mkdtempSync(path.join(tmpdir(), 'vibeness-owned-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('knows the chats of every project, as long as it exists', () => {
  const stores = ['one.json', 'two.json'].map((name) => path.join(dir, name));
  for (const store of stores) writeFileSync(store, '{}');
  const reader = new DevtoolsChats(dir);
  expect(reader.has('claude', 'a')).toBe(false);
  new DevtoolsChats(dir).save(stores[0], ['claude:a']);
  new DevtoolsChats(dir).save(stores[1], ['codex:b']);
  expect([reader.has('claude', 'a'), reader.has('codex', 'b'), reader.has('claude', 'b')]).toEqual([true, true, false]);
  rmSync(stores[1]);
  expect(reader.has('codex', 'b')).toBe(false);
  new DevtoolsChats(dir).save(stores[0], []);
  expect(new DevtoolsChats(dir).has('claude', 'a')).toBe(false);
});

test('ignores broken files, and leaves computers without Vibeness alone', () => {
  mkdirSync(path.join(dir, 'devtools-chats'));
  writeFileSync(path.join(dir, 'devtools-chats/x.json'), '{');
  expect(new DevtoolsChats(dir).has('claude', 'a')).toBe(false);
  new DevtoolsChats(path.join(dir, 'none')).save('/store', ['claude:a']);
  expect(existsSync(path.join(dir, 'none'))).toBe(false);
});
