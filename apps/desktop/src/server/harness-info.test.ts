import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { HarnessInfoStore, readVersion } from './harness-info';

let home: string;
beforeEach(() => void (home = mkdtempSync(path.join(tmpdir(), 'vibeness-info-'))));
afterEach(() => rmSync(home, { recursive: true, force: true }));
const models = [{ modelId: 'a', name: 'A' }];

test('keeps what is known over a restart and over partial news', () => {
  const store = new HarnessInfoStore(home);
  store.save('p', 'claude', { models, modes: [{ id: 'plan', name: 'Plan' }], version: '1.0.0' });
  store.save('p', 'claude', { models: [], commands: [{ name: 'review' }] });
  expect(new HarnessInfoStore(home).get('p', 'claude')).toMatchObject({ models, version: '1.0.0', modes: [{ id: 'plan' }], commands: [{ name: 'review' }] });
  expect(store.get('other', 'claude')).toBeNull();
});

test('takes over the older file and survives a broken one', () => {
  writeFileSync(path.join(home, 'model-cache.json'), JSON.stringify({ version: 2, entries: { 'p:codex': { models, efforts: [], updatedAt: 5 } } }));
  expect(new HarnessInfoStore(home).get('p', 'codex')).toMatchObject({ models, modes: [], commands: [], updatedAt: 5 });
  writeFileSync(path.join(home, 'harness-info.json'), '{');
  expect(new HarnessInfoStore(home).get('p', 'codex')).toMatchObject({ models });
});

test('starts a harness only for a new version or after a week', () => {
  const store = new HarnessInfoStore(home);
  expect(store.needsProbe('p', 'agy', '1.0.0')).toBe(true);
  store.save('p', 'agy', { models });
  expect(store.needsProbe('p', 'agy', '1.0.0')).toBe(false);
  store.save('p', 'agy', { version: '1.0.0' });
  expect(store.needsProbe('p', 'agy', '1.0.0')).toBe(false);
  expect(store.needsProbe('p', 'agy', null)).toBe(false);
  expect(store.needsProbe('p', 'agy', '1.1.0')).toBe(true);
  const later = Date.now() + 8 * 86_400_000;
  store.save('p', 'agy', { version: '1.0.0' });
  expect(store.needsProbe('p', 'agy', '1.0.0', later)).toBe(true);
  // It did not start: not again today.
  store.probed('p', 'agy', later);
  expect(store.needsProbe('p', 'agy', '1.0.0', later + 3_600_000)).toBe(false);
  expect(store.needsProbe('p', 'agy', '1.0.0', later + 90_000_000)).toBe(true);
});

test('reads versions as programs print them', async () => {
  expect(await readVersion('bun')).toMatch(/^\d+\.\d+\.\d+/);
  expect(await readVersion('/nowhere/at-all')).toBeNull();
});
