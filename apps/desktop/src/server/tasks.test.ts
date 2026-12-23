import { afterEach, beforeEach, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isInScope, overlaps, parseScope } from './scope';
import { Tasks, type TaskChats } from './tasks';

test('scopes as people write them', () => {
  expect(parseScope('src/ui/, ./docs/**\n\nREADME.md')).toEqual(['src/ui', 'docs', 'README.md']);
  expect(parseScope(['src', '.'])).toEqual([]);
  expect(parseScope(undefined)).toEqual([]);
  expect(() => parseScope('../other')).toThrow('outside');
  expect(() => parseScope('/etc')).toThrow('relative');
});

test('which scopes meet', () => {
  const meet = (a: string, b: string) => overlaps(parseScope(a), parseScope(b)) && overlaps(parseScope(b), parseScope(a));
  expect(meet('src/ui', 'src/ui/App.tsx')).toBe(true);
  expect(meet('src/ui', 'src/server')).toBe(false);
  expect(meet('src/ui', 'src/ui-kit')).toBe(false);
  expect(meet('', 'docs')).toBe(true);
  expect(meet('src/**/*.css', 'src/ui')).toBe(true);
  expect(meet('**/*.css', 'src/ui/a.css')).toBe(true);
  expect(meet('**/*.css', '**/*.ts')).toBe(false);
  expect(isInScope('src/ui/a.css', ['src/**/*.css'])).toBe(true);
  expect(isInScope('src/ui/a.ts', ['src/**/*.css', 'docs'])).toBe(false);
});

let home: string;
let repo: string;
let tasks: Tasks;
let running: boolean;
let sent: string[];
const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const chats: TaskChats = {
  start: ({ message }) => (sent.push(message), `thr_${sent.length}`),
  stop: () => {},
  send: (_, message) => (sent.push(message), true),
  state: () => ({ running, asks: false }),
};
const draft = (over = {}) => ({ title: 'Fix the cart', brief: 'Round the total.', scope: 'src/cart.ts', folder: repo, ...over });

beforeEach(() => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), 'vibeness-tasks-')));
  repo = path.join(home, 'shop');
  mkdirSync(path.join(repo, 'src'), { recursive: true });
  writeFileSync(path.join(repo, 'src/cart.ts'), 'one\n');
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Ann');
  git('config', 'user.email', 'a@example.com');
  git('add', '-A');
  git('commit', '-q', '-m', 'first');
  [running, sent] = [false, []];
  tasks = new Tasks(home, 'p', chats);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

test('from a proposal to a commit', async () => {
  const { id } = await tasks.create(draft({ proposedBy: 'thr_x', folder: path.join(repo, 'src') }));
  expect(tasks.list()[0]).toMatchObject({ id: 't1', state: 'proposed', folder: repo, waitsForUser: false });
  tasks.update(id, { brief: 'Round it to two digits.' });
  const { threadId, worktree } = await tasks.start(id);
  expect(sent[0]).toStartWith('Round it to two digits.');
  expect(sent[0]).toContain('`src/cart.ts`');
  expect(tasks.projectOf(path.join(worktree!.dir, 'src'))).toBe(repo);
  expect(() => tasks.update(id, { brief: 'x' })).toThrow('started');
  await expect(tasks.start(id)).rejects.toThrow('started');

  running = true;
  expect(tasks.list()[0]).toMatchObject({ working: true, waitsForUser: false });
  await expect(tasks.accept(id)).rejects.toThrow('still working');
  writeFileSync(path.join(worktree!.dir, 'src/cart.ts'), 'two\n');
  writeFileSync(path.join(worktree!.dir, 'extra.ts'), 'x\n');
  tasks.report(threadId!, 'Rounded. Tests pass.');
  running = false;
  expect(tasks.list()[0]).toMatchObject({ waitsForUser: true });
  expect(await tasks.review(id)).toEqual({
    files: [
      { path: 'extra.ts', added: 1, removed: 0, binary: false, outside: true },
      { path: 'src/cart.ts', added: 1, removed: 1, binary: false, outside: false },
    ],
    merge: { state: 'clean' },
  });

  const done = await tasks.accept(id);
  expect(done).toMatchObject({ state: 'done', commit: git('rev-parse', 'HEAD') });
  expect(git('log', '-1', '--format=%B')).toBe('Fix the cart\n\nRounded. Tests pass.');
  await expect(tasks.accept(id)).rejects.toThrow('not in progress');
  // After a restart it is all still there, and numbers are not used twice.
  tasks = new Tasks(home, 'p', chats);
  expect(tasks.get(id).state).toBe('done');
  expect((await tasks.create(draft())).id).toBe('t2');
});

test('warns about tasks in progress on the same files', async () => {
  const a = await tasks.create(draft());
  const b = await tasks.create(draft({ title: 'All of src', scope: 'src' }));
  const c = await tasks.create(draft({ title: 'Docs', scope: 'docs' }));
  const meets = (id: string) => tasks.list().find((t) => t.id === id)!.overlapsWith;
  expect(meets(b.id)).toEqual([]);
  await tasks.start(a.id);
  expect(meets(b.id)).toEqual([a.id]);
  expect(meets(c.id)).toEqual([]);
  await tasks.drop(a.id);
  expect(meets(b.id)).toEqual([]);
});

test('lets the agent solve a conflict', async () => {
  const { id } = await tasks.create(draft());
  const { worktree } = await tasks.start(id);
  writeFileSync(path.join(worktree!.dir, 'src/cart.ts'), 'agent\n');
  writeFileSync(path.join(repo, 'src/cart.ts'), 'user\n');
  git('commit', '-qam', 'meanwhile');
  expect((await tasks.review(id)).merge).toEqual({ state: 'conflict', files: ['src/cart.ts'] });
  await tasks.solveConflicts(id);
  expect(sent.at(-1)).toContain('- src/cart.ts');
  writeFileSync(path.join(worktree!.dir, 'src/cart.ts'), 'both\n');
  await tasks.accept(id);
  expect(readFileSync(path.join(repo, 'src/cart.ts'), 'utf8')).toBe('both\n');
});

test('two clicks accept once', async () => {
  const { id } = await tasks.create(draft());
  const { worktree } = await tasks.start(id);
  writeFileSync(path.join(worktree!.dir, 'src/cart.ts'), 'two\n');
  const results = await Promise.allSettled([tasks.accept(id), tasks.accept(id)]);
  expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(git('rev-list', '--count', 'HEAD')).toBe('2');
});

test('says what is missing, and keeps a file it cannot read', async () => {
  await expect(tasks.create(draft({ title: ' ' }))).rejects.toThrow('title');
  await expect(tasks.create(draft({ brief: '' }))).rejects.toThrow('what is to be done');
  await expect(tasks.create(draft({ folder: home }))).rejects.toThrow('git repository');
  expect(() => tasks.report('thr_unknown', 'done')).toThrow('does not belong');
  await tasks.create(draft());
  writeFileSync(path.join(home, 'tasks/p.json'), '{ broken');
  expect(new Tasks(home, 'p', chats).list()).toEqual([]);
  expect(readdirSync(path.join(home, 'tasks')).some((f) => f.includes('broken'))).toBe(true);
  expect(existsSync(path.join(home, 'tasks/p.json'))).toBe(false);
});
