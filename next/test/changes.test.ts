import { afterEach, beforeEach, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { compare, diffOf, rootOf, takeSnapshot, toggle } from '../features/changes/trees.ts';

let dir: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
const write = (file: string, text: string) => writeFileSync(path.join(dir, file), text);
const read = (file: string) => readFileSync(path.join(dir, file), 'utf8');
const lines = (over: Record<number, string> = {}) => Array.from({ length: 12 }, (_, i) => over[i] ?? `line ${i}`).join('\n') + '\n';

/** What an agent does between two snapshots. */
async function turn(work: () => void) {
  const before = await takeSnapshot(dir, 5_000);
  work();
  return (await compare(before, await takeSnapshot(dir, 5_000)))!;
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'vibeness changes ')));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Ann');
  git('config', 'user.email', 'ann@example.com');
  write('a.ts', lines());
  write('old.ts', 'old\n');
  git('add', '-A');
  git('commit', '-qm', 'first');
  // Work of the user from before, partly staged.
  write('mine.ts', 'mine\n');
  git('add', 'mine.ts');
  write('mine.ts', 'mine too\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('shows what an answer changed, takes it back and brings it back', async () => {
  const status = git('status', '--porcelain');
  const changes = await turn(() => {
    write('a.ts', lines({ 3: 'agent' }));
    write('новый.ts', 'new\n');
    rmSync(path.join(dir, 'old.ts'));
  });
  expect(changes.files).toEqual([
    { path: 'a.ts', added: 1, removed: 1, binary: false },
    { path: 'old.ts', added: 0, removed: 1, binary: false },
    { path: 'новый.ts', added: 1, removed: 0, binary: false },
  ]);
  expect(await diffOf(changes, 'a.ts')).toContain('+agent');

  const undone = await toggle(changes);
  expect(undone.undone).toBe(true);
  // Exactly as before, with what the user had staged.
  expect(git('status', '--porcelain')).toBe(status);
  expect(read('old.ts')).toBe('old\n');

  await toggle(undone);
  expect(read('a.ts')).toBe(lines({ 3: 'agent' }));
  expect(existsSync(path.join(dir, 'old.ts'))).toBe(false);
});

test('keeps what was changed later in the same file', async () => {
  const changes = await turn(() => write('a.ts', lines({ 1: 'agent' })));
  write('a.ts', lines({ 1: 'agent', 10: 'user' }));
  await toggle(changes);
  expect(read('a.ts')).toBe(lines({ 10: 'user' }));
});

test('touches nothing when the same place was changed later', async () => {
  const changes = await turn(() => {
    write('a.ts', lines({ 5: 'agent' }));
    write('b.ts', 'agent\n');
  });
  write('a.ts', lines({ 5: 'user' }));
  await expect(toggle(changes)).rejects.toThrow('a.ts');
  expect(read('a.ts')).toBe(lines({ 5: 'user' }));
  expect(read('b.ts')).toBe('agent\n');
});

test('does not follow links out of the project', async () => {
  mkdirSync(path.join(dir, 'sub'));
  write('sub/a.txt', 'before\n');
  const changes = await turn(() => write('sub/a.txt', 'agent\n'));
  const outside = realpathSync(mkdtempSync(path.join(tmpdir(), 'outside-')));
  writeFileSync(path.join(outside, 'a.txt'), 'agent\n');
  renameSync(path.join(dir, 'sub'), path.join(dir, 'was'));
  symlinkSync(outside, path.join(dir, 'sub'));
  await expect(toggle(changes)).rejects.toThrow('sub/a.txt');
  expect(readFileSync(path.join(outside, 'a.txt'), 'utf8')).toBe('agent\n');
  rmSync(outside, { recursive: true });
});

test('nothing without changes or without git', async () => {
  const snapshot = await takeSnapshot(dir, 5_000);
  expect(await compare(snapshot, await takeSnapshot(dir, 5_000))).toBeNull();
  expect(await rootOf(tmpdir())).toBeNull();
  expect(await takeSnapshot(tmpdir(), 5_000)).toBeNull();
});
