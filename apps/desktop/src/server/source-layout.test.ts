import { expect, test } from 'bun:test';
import os from 'node:os';
import path from 'node:path';
import { resolveSourceLayout } from './source-layout.ts';

const DESKTOP = path.resolve(import.meta.dir, '../..');

test('finds the monorepo from any directory inside it', () => {
  const expected = { repoRoot: path.resolve(DESKTOP, '../..'), desktopRoot: DESKTOP, hasSource: true };
  expect(resolveSourceLayout(DESKTOP)).toEqual(expected);
  expect(resolveSourceLayout(import.meta.dir)).toEqual(expected);
  expect(resolveSourceLayout(expected.repoRoot)).toEqual(expected);
});

test('falls back to the start directory outside a checkout', () => {
  const dir = os.tmpdir();
  expect(resolveSourceLayout(dir)).toEqual({ repoRoot: path.resolve(dir), desktopRoot: path.resolve(dir), hasSource: false });
});
