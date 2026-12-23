import { afterEach, beforeEach, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { acceptWork, bringTargetIn, changedFiles, checkMerge, createWorktree, diffOf, findRepo, removeWorktree, type Worktree } from './worktrees';

let home: string;
let repo: string;
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (dir: string, file: string, text: string) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), 'utf8');
const commit = (dir: string, message: string) => (git(dir, 'add', '-A'), git(dir, 'commit', '-q', '-m', message));
const start = (id = 't1', title = 'Fix the cart'): Promise<Worktree> => createWorktree(home, repo, id, title);

beforeEach(() => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), 'vibeness tasks ')));
  repo = path.join(home, 'shop');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 'Ann');
  git(repo, 'config', 'user.email', 'ann@example.com');
  write(repo, 'src/cart.ts', 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n');
  write(repo, 'src/api.ts', 'api\n');
  write(repo, '.gitignore', 'node_modules\n');
  commit(repo, 'first');
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

test('a task works apart from the user and arrives as one commit', async () => {
  const w = await start();
  expect(w).toMatchObject({ repo, target: 'main', branch: 'vibeness/t1-fix-the-cart' });
  write(w.dir, 'src/cart.ts', 'ONE\ntwo\nthree\nfour\nfive\nsix\nseven\n');
  commit(w.dir, 'step of the agent');
  write(w.dir, 'src/новый файл.ts', 'new\n');
  write(w.dir, 'node_modules/x.js', 'ignored');
  expect(git(repo, 'status', '--porcelain')).toBe('');

  expect(await changedFiles(w)).toEqual([
    { path: 'src/cart.ts', added: 1, removed: 1, binary: false },
    { path: 'src/новый файл.ts', added: 1, removed: 0, binary: false },
  ]);
  expect(await diffOf(w, 'src/cart.ts')).toContain('+ONE');
  // Looking changes nothing for the agent.
  expect(git(w.dir, 'status', '--porcelain')).toContain('??');

  await acceptWork(w, 'Fix the cart');
  expect(git(repo, 'log', '--format=%s|%an')).toBe('Fix the cart|Ann\nfirst|Ann');
  expect(read(repo, 'src/новый файл.ts')).toBe('new\n');
  expect(git(repo, 'status', '--porcelain')).toBe('');
  expect(existsSync(w.dir)).toBe(false);
  expect(git(repo, 'branch', '--list', 'vibeness/*')).toBe('');
  expect(git(repo, 'show', 'refs/vibeness/t1-fix-the-cart:src/cart.ts')).toStartWith('ONE');
});

test('merges with what happened on the target, without the changes of others in the diff', async () => {
  const w = await start();
  write(w.dir, 'src/cart.ts', 'one\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n');
  write(repo, 'src/cart.ts', 'ONE\ntwo\nthree\nfour\nfive\nsix\nseven\n');
  write(repo, 'src/other.ts', 'other\n');
  commit(repo, 'meanwhile');
  expect((await changedFiles(w)).map((f) => f.path)).toEqual(['src/cart.ts']);
  await acceptWork(w, 'Seven');
  expect(read(repo, 'src/cart.ts')).toBe('ONE\ntwo\nthree\nfour\nfive\nsix\nSEVEN\n');
});

test('a conflict leaves everything as it is, and the agent can solve it', async () => {
  const w = await start();
  write(w.dir, 'src/cart.ts', 'agent\n');
  write(repo, 'src/cart.ts', 'user\n');
  commit(repo, 'meanwhile');
  const head = git(repo, 'rev-parse', 'HEAD');
  expect(await checkMerge(w)).toEqual({ state: 'conflict', files: ['src/cart.ts'] });
  await expect(acceptWork(w, 'x')).rejects.toThrow('src/cart.ts');
  expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
  expect(git(repo, 'status', '--porcelain')).toBe('');
  expect(read(w.dir, 'src/cart.ts')).toBe('agent\n');

  write(w.dir, 'extra.ts', 'of the agent\n');
  expect(await bringTargetIn(w)).toEqual(['src/cart.ts']);
  expect(read(w.dir, 'src/cart.ts')).toContain('<<<<<<<');
  expect(read(w.dir, 'extra.ts')).toBe('of the agent\n');
  // Not before the marks are gone.
  expect(await checkMerge(w)).toEqual({ state: 'conflict', files: ['src/cart.ts'] });
  write(w.dir, 'src/cart.ts', 'both\n');
  expect((await checkMerge(w)).state).toBe('clean');
  expect((await changedFiles(w)).map((f) => f.path)).toEqual(['extra.ts', 'src/cart.ts']);
  await acceptWork(w, 'Both');
  expect(read(repo, 'src/cart.ts')).toBe('both\n');
});

test('never touches uncommitted work of the user', async () => {
  const w = await start();
  write(w.dir, 'src/cart.ts', 'agent\n');
  write(w.dir, 'src/new.ts', 'agent\n');
  write(repo, 'src/new.ts', 'draft of the user\n');
  expect(await checkMerge(w)).toEqual({ state: 'dirty', files: ['src/new.ts'] });
  await expect(acceptWork(w, 'x')).rejects.toThrow('uncommitted');
  expect(read(repo, 'src/new.ts')).toBe('draft of the user\n');

  // In other files it does not matter.
  rmSync(path.join(repo, 'src/new.ts'));
  write(repo, 'src/api.ts', 'draft\n');
  await acceptWork(w, 'Agent');
  expect(read(repo, 'src/api.ts')).toBe('draft\n');
  expect(read(repo, 'src/cart.ts')).toBe('agent\n');
});

test('goes to its own target when the user is on another branch', async () => {
  const w = await start();
  write(w.dir, 'src/cart.ts', 'agent\n');
  git(repo, 'switch', '-q', '-c', 'experiment');
  await acceptWork(w, 'Agent');
  expect(git(repo, 'show', 'main:src/cart.ts')).toBe('agent');
  expect(read(repo, 'src/cart.ts')).toStartWith('one');
});

test('two tasks one after the other', async () => {
  const [a, b] = [await start('t1', 'A'), await start('t2', 'B')];
  write(a.dir, 'a.ts', 'a\n');
  write(b.dir, 'b.ts', 'b\n');
  await acceptWork(a, 'A');
  await acceptWork(b, 'B');
  expect(git(repo, 'log', '--format=%s')).toBe('B\nA\nfirst');
  expect(git(repo, 'show', '--stat', '--format=', 'HEAD')).not.toContain('a.ts');
});

test('dropped work can be found again', async () => {
  const w = await start();
  write(w.dir, 'idea.md', 'keep me\n');
  await removeWorktree(w);
  expect(existsSync(w.dir)).toBe(false);
  expect(git(repo, 'show', 'refs/vibeness/t1-fix-the-cart:idea.md')).toBe('keep me');
  expect(git(repo, 'status', '--porcelain')).toBe('');
});

test('nothing done, no repository, and a title without Latin letters', async () => {
  const w = await start('t9', 'Почини корзину');
  expect(w.branch).toBe('vibeness/t9');
  expect(await checkMerge(w)).toEqual({ state: 'empty' });
  expect(await findRepo(home)).toBeNull();
  await expect(createWorktree(home, home, 't1', 'x')).rejects.toThrow('git repository');
});
