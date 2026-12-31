import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { bringTargetIn, createCopy, diffOf, discardCopy, hasCommit, keep, lookAt, planCopy, putOnTarget, removeCopy, resultOf } from '../features/tasks/copies.ts';
import { findRepo } from '../features/tasks/git.ts';
import { isInScope, overlaps, parseScope } from '../features/tasks/scope.ts';
import type { Copy, Review, Task } from '../features/tasks/types.ts';
import { accept as approve, AGENT, chatOf, drop, git, linesOf, Remote, repository, startCore, temp, until, writeFeature, openPanel } from './help.ts';
import { statusOf } from '../src/base/chat.ts';

let folder: string;
let release: string;
let home: string;
let repo: string;
let stops: Array<() => Promise<unknown>>;
beforeAll(async () => void (release = await buildRelease(path.join((folder = temp()), 'r'), '1')));
afterAll(() => drop(folder));

const CART = 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n';
beforeEach(() => {
  home = temp();
  stops = [];
  // A shell would trip over the name, and so would whoever takes it for an option.
  repo = repository(path.join(home, "-shop $(touch pwned) 'x'"), { 'src/cart.ts': CART, 'src/api.ts': 'api\n', '.gitignore': 'node_modules\n.env\n' });
});
afterEach(async () => {
  for (const stop of stops) await stop();
  drop(home);
});

const write = (dir: string, file: string, text: string | Uint8Array) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
const read = (dir: string, file: string) => readFileSync(path.join(dir, file), 'utf8');
const commit = (dir: string, message: string) => (git(dir, 'add', '-A'), git(dir, 'commit', '-q', '-m', message));

// ── Scopes ──

test('scopes as people write them', () => {
  expect(parseScope('src/ui/, ./docs/**\n\nREADME.md')).toEqual(['src/ui', 'docs', 'README.md']);
  expect(parseScope(['src', '.'])).toEqual([]);
  expect(parseScope(undefined)).toEqual([]);
  expect(parseScope('src/{a,b}/x, ..foo')).toEqual(['src/{a,b}/x', '..foo']);
  for (const [wrong, why] of [['../other', 'outside'], ['a/../../b', 'outside'], ['/etc', 'relative'], ['C:\\x', 'relative'], ['{a,b}'.repeat(12), 'too many']] as const) expect(() => parseScope(wrong)).toThrow(why);
});

test('which scopes meet, and what is in one', () => {
  const meet = (a: string, b: string) => {
    const [x, y] = [parseScope(a), parseScope(b)];
    expect(overlaps(x, y)).toBe(overlaps(y, x));
    return overlaps(x, y);
  };
  for (const [a, b] of [['src/ui', 'src/ui/App.tsx'], ['', 'docs'], ['src/**/*.css', 'src/ui'], ['**/*.css', 'src/ui/a.css'], ['src/*.{css,ts}', 'src/*.ts']] as const) expect([a, b, meet(a, b)]).toEqual([a, b, true]);
  for (const [a, b] of [['src/ui', 'src/server'], ['src/ui', 'src/ui-kit'], ['**/*.css', '**/*.ts']] as const) expect([a, b, meet(a, b)]).toEqual([a, b, false]);
  // Files are matched as Bun does it.
  const files = ['a.ts', 'src/a.ts', 'src/ui/a.css', 'src/ui/deep/b.css', 'src/b1.ts', 'src/[id]/x.ts', 'docs/a-b.md'];
  for (const pattern of ['*.ts', '**/*.ts', 'src/**/*.css', 'src/?.ts', 'src/[a-c]?.ts', 'src/[!a].ts', 'src/{ui,x}/*.css', '**/deep/**/*.css', 'docs/*-*.md'])
    for (const file of files) expect([pattern, file, isInScope(file, [pattern])]).toEqual([pattern, file, new Bun.Glob(pattern).match(file)]);
  // A folder that looks like a pattern, and a pattern for folders.
  expect(isInScope('src/[id]/x.ts', ['src/[id]'])).toBe(true);
  expect(isInScope('packages/a/src/x/y.ts', ['packages/*/src'])).toBe(true);
  // An agent writes these.
  const before = performance.now();
  expect(isInScope(`${'a'.repeat(200)}.ts`, [`${'*a'.repeat(60)}b.ts`])).toBe(false);
  expect(performance.now() - before).toBeLessThan(200);
});

// ── Working copies ──

const copyOf = async (id = 'T1', title = 'Fix the cart'): Promise<Copy> => {
  const copy = await planCopy(path.join(home, 'copies'), (await findRepo(repo))!, id, title);
  await createCopy(copy);
  return copy;
};
const stateOf = async (copy: Copy) => {
  const { check } = await lookAt(copy);
  return check.state === 'clean' ? { state: 'clean' } : check;
};
const merge = async (copy: Copy, message = 'Result') => {
  const { check } = await lookAt(copy);
  if (check.state !== 'clean') throw new Error(check.state);
  const result = await resultOf(copy, check, message);
  await putOnTarget(copy, result, check.onto);
  await removeCopy(copy, await keep(copy));
  return result;
};

test('a task works apart from the user and arrives as one commit', async () => {
  const copy = await copyOf();
  expect(copy).toMatchObject({ repo, target: 'main', branch: 'vibeness/t1-fix-the-cart' });
  write(copy.dir, 'src/cart.ts', CART.replace('one', 'ONE'));
  commit(copy.dir, 'step of the agent');
  write(copy.dir, 'src/новый файл.ts', 'new\n');
  write(copy.dir, '--output=pwned', 'new\n');
  write(copy.dir, 'node_modules/x.js', 'ignored');
  expect(git(repo, 'status', '--porcelain')).toBe('');
  const look = await lookAt(copy);
  expect(look.files).toEqual([
    { path: '--output=pwned', added: 1, removed: 0, binary: false },
    { path: 'src/cart.ts', added: 1, removed: 1, binary: false },
    { path: 'src/новый файл.ts', added: 1, removed: 0, binary: false },
  ]);
  expect(look.ignored).toEqual(['node_modules/']);
  expect(await diffOf(copy, 'src/cart.ts')).toContain('+ONE');
  expect(await diffOf(copy, '--output=pwned')).toContain('+new');
  // Looking changes nothing for the agent.
  expect(git(copy.dir, 'status', '--porcelain')).toContain('??');

  await merge(copy, 'Fix the cart');
  expect(git(repo, 'log', '--format=%s|%an')).toBe('Fix the cart|Ann\nfirst|Ann');
  expect(read(repo, 'src/новый файл.ts')).toBe('new\n');
  expect(git(repo, 'status', '--porcelain')).toBe('');
  expect(existsSync(copy.dir)).toBe(false);
  expect(git(repo, 'branch', '--list', 'vibeness/*')).toBe('');
  expect(git(repo, 'show', 'refs/vibeness/t1-fix-the-cart:src/cart.ts')).toStartWith('ONE');
  expect(existsSync(path.join(repo, 'pwned')) || existsSync(path.join(home, 'pwned'))).toBe(false);
});

test('merges with what happened in the meantime, and one task after the other', async () => {
  const [a, b] = [await copyOf('T1', 'A'), await copyOf('T2', 'B')];
  write(a.dir, 'src/cart.ts', CART.replace('seven', 'SEVEN'));
  write(b.dir, 'b.ts', 'b\n');
  write(repo, 'src/cart.ts', CART.replace('one', 'ONE'));
  commit(repo, 'meanwhile');
  expect((await lookAt(a)).files.map((f) => f.path)).toEqual(['src/cart.ts']);
  await merge(a, 'A');
  await merge(b, 'B');
  expect(read(repo, 'src/cart.ts')).toBe(CART.replace('one', 'ONE').replace('seven', 'SEVEN'));
  expect(git(repo, 'log', '--format=%s')).toBe('B\nA\nmeanwhile\nfirst');
});

test('a conflict leaves everything as it is, and the agent can solve it', async () => {
  const copy = await copyOf();
  write(copy.dir, 'src/cart.ts', 'agent\n');
  rmSync(path.join(copy.dir, 'src/api.ts'));
  write(copy.dir, 'extra.ts', 'of the agent\n');
  write(repo, 'src/cart.ts', 'user\n');
  write(repo, 'src/api.ts', 'user\n');
  commit(repo, 'meanwhile');
  const head = git(repo, 'rev-parse', 'HEAD');
  const conflict = { state: 'conflict', files: ['src/api.ts', 'src/cart.ts'] };
  expect(await stateOf(copy)).toEqual(conflict as any);
  expect(git(repo, 'rev-parse', 'HEAD')).toBe(head);
  expect(git(repo, 'status', '--porcelain')).toBe('');
  expect(read(copy.dir, 'src/cart.ts')).toBe('agent\n');

  expect(await bringTargetIn(copy)).toEqual({ onto: head, marked: ['src/cart.ts'], other: ['src/api.ts'] });
  expect(read(copy.dir, 'src/cart.ts')).toContain('<<<<<<<');
  expect(read(copy.dir, 'src/api.ts')).toBe('user\n');
  expect(read(copy.dir, 'extra.ts')).toBe('of the agent\n');
  // Not before the marks are gone; and asked again, it still knows them.
  expect(await stateOf(copy)).toEqual({ state: 'conflict', files: ['src/cart.ts'] });
  expect((await bringTargetIn(copy)).marked).toEqual(['src/cart.ts']);
  write(copy.dir, 'src/cart.ts', 'both\n');
  expect((await lookAt(copy)).files.map((f) => f.path)).toEqual(['extra.ts', 'src/cart.ts']);
  await merge(copy);
  expect(read(repo, 'src/cart.ts')).toBe('both\n');
});

test('bringing the target in writes over nothing that git ignores', async () => {
  const copy = await copyOf();
  write(copy.dir, 'src/cart.ts', 'agent\n');
  write(copy.dir, '.env', 'only here\n');
  write(repo, '.env', 'of the project\n');
  git(repo, 'add', '-f', '.env');
  git(repo, 'commit', '-q', '-m', 'env');
  await expect(bringTargetIn(copy)).rejects.toThrow('.env');
  expect(read(copy.dir, '.env')).toBe('only here\n');
  expect(read(copy.dir, 'src/cart.ts')).toBe('agent\n');
});

test('never touches uncommitted work of the user', async () => {
  const copy = await copyOf();
  write(copy.dir, 'src/cart.ts', 'agent\n');
  write(copy.dir, 'src/new.ts', 'agent\n');
  write(repo, 'src/new.ts', 'draft of the user\n');
  write(repo, 'src/cart.ts', 'draft\n');
  expect(await stateOf(copy)).toEqual({ state: 'dirty', files: ['src/cart.ts', 'src/new.ts'] });
  git(repo, 'checkout', '-q', 'src/cart.ts');
  rmSync(path.join(repo, 'src/new.ts'));
  // Also not a file that git ignores for the user, and no longer for the task.
  write(copy.dir, '.gitignore', 'node_modules\n');
  write(copy.dir, '.env', 'of the agent\n');
  write(repo, '.env', 'secret of the user\n');
  const look = await lookAt(copy);
  expect(look.check).toEqual({ state: 'dirty', files: ['.env'] });
  // Git would stop it, too.
  const tree = git(copy.dir, 'rev-parse', `${look.seen}^{tree}`);
  const onto = git(repo, 'rev-parse', 'HEAD');
  await expect(putOnTarget(copy, await resultOf(copy, { tree, onto }, 'x'), onto)).rejects.toThrow('.env');
  expect(read(repo, '.env')).toBe('secret of the user\n');
  rmSync(path.join(copy.dir, '.env'));

  // In other files it does not matter, staged or not.
  write(repo, 'src/api.ts', 'draft\n');
  write(repo, 'staged.ts', 'staged\n');
  git(repo, 'add', 'staged.ts');
  await merge(copy);
  expect(read(repo, 'src/api.ts')).toBe('draft\n');
  expect(git(repo, 'status', '--porcelain')).toBe('M src/api.ts\nA  staged.ts\n?? .env');
  expect(read(repo, 'src/cart.ts')).toBe('agent\n');
  expect(read(repo, '.env')).toBe('secret of the user\n');
});

test('goes to its own branch, wherever that is', async () => {
  git(repo, 'tag', 'main');
  const [a, b, c] = [await copyOf('T1', 'A'), await copyOf('T2', 'B'), await copyOf('T3', 'C')];
  expect(a.target).toBe('main');
  for (const [copy, name] of [[a, 'a'], [b, 'b'], [c, 'c']] as const) write(copy.dir, `${name}.ts`, `${name}\n`);
  git(repo, 'switch', '-q', '-c', 'experiment');
  await merge(a);
  expect(git(repo, 'show', 'refs/heads/main:a.ts')).toBe('a');
  expect(existsSync(path.join(repo, 'a.ts'))).toBe(false);
  // The user has it in another folder: there the files have to change, too, and drafts are safe.
  const other = path.join(home, 'other');
  git(repo, 'worktree', 'add', '-q', other, 'main');
  write(other, 'b.ts', 'draft\n');
  expect(await stateOf(b)).toEqual({ state: 'dirty', files: ['b.ts'] });
  rmSync(path.join(other, 'b.ts'));
  await merge(b);
  expect(read(other, 'b.ts')).toBe('b\n');
  expect(git(other, 'status', '--porcelain')).toBe('');
  // In the middle of a rebase the branch is checked out nowhere.
  write(other, 'x.ts', 'x\n');
  commit(other, 'x');
  try {
    git(other, 'rebase', '--force-rebase', '--exec', 'false', 'HEAD~1');
  } catch {}
  expect(await stateOf(c)).toMatchObject({ state: 'blocked', reason: expect.stringContaining('rebase') });
  git(other, 'rebase', '--abort');
  expect(await stateOf(c)).toEqual({ state: 'clean' });
  git(repo, 'worktree', 'remove', other);
  git(repo, 'update-ref', '-d', 'refs/heads/main');
  expect(await stateOf(c)).toMatchObject({ state: 'blocked', reason: expect.stringContaining('no branch main') });
});

test('nothing happens when the branch has moved since the check', async () => {
  const copy = await copyOf();
  write(copy.dir, 'a.ts', 'a\n');
  const { check } = await lookAt(copy);
  if (check.state !== 'clean') throw new Error(check.state);
  const result = await resultOf(copy, check, 'x');
  write(repo, 'late.ts', 'late\n');
  commit(repo, 'late');
  await expect(putOnTarget(copy, result, check.onto)).rejects.toThrow();
  git(repo, 'switch', '-q', '-c', 'experiment');
  await expect(putOnTarget(copy, result, check.onto)).rejects.toThrow();
  expect(git(repo, 'log', '-1', '--format=%s', 'main')).toBe('late');
  expect(await hasCommit(copy, result)).toBe(false);
});

test('a copy goes only when git keeps all of it', async () => {
  const copy = await copyOf();
  write(copy.dir, 'idea.md', 'keep me\n');
  const kept = await keep(copy);
  expect(kept).toBe('refs/vibeness/t1-fix-the-cart');
  expect(await keep(copy)).toBe(kept);
  write(copy.dir, 'idea.md', 'more\n');
  await expect(removeCopy(copy, kept)).rejects.toThrow('has changed');
  await expect(removeCopy(copy, null)).rejects.toThrow('has changed');
  expect(read(copy.dir, 'idea.md')).toBe('more\n');
  // A second place, and the first stays.
  const again = await keep(copy);
  expect(again).toBe('refs/vibeness/t1-fix-the-cart-2');
  // The agent has left its branch, which has a commit that is nowhere else.
  write(copy.dir, 'only.md', 'on the branch\n');
  commit(copy.dir, 'on the branch');
  git(copy.dir, 'switch', '-q', '--detach', 'HEAD~1');
  await removeCopy(copy, await keep(copy));
  expect(existsSync(copy.dir)).toBe(false);
  expect(git(repo, 'show', `${kept}:idea.md`)).toBe('keep me');
  expect(git(repo, 'show', `${again}:idea.md`)).toBe('more');
  expect(git(repo, 'show', `refs/heads/${copy.branch}:only.md`)).toBe('on the branch');
  expect(git(repo, 'status', '--porcelain')).toBe('');
});

test('the same number and title again takes nothing away from the one before', async () => {
  const names = [];
  for (const text of ['first', 'second']) {
    const copy = await copyOf();
    write(copy.dir, 'idea.md', `${text}\n`);
    const kept = await keep(copy);
    await removeCopy(copy, kept);
    names.push(kept);
  }
  // And while one is there.
  const [x, y] = [await copyOf('T9'), await copyOf('T9')];
  expect(new Set([x.dir, y.dir, x.branch, y.branch]).size).toBe(4);
  expect(names.map((name) => git(repo, 'show', `${name}:idea.md`))).toEqual(['first', 'second']);
});

test('what the agent has committed survives a folder that was deleted by hand', async () => {
  const copy = await copyOf();
  write(copy.dir, 'idea.md', 'committed\n');
  commit(copy.dir, 'idea');
  rmSync(copy.dir, { recursive: true });
  // Working copies of the user that are not there at the moment are none of our business.
  git(repo, 'worktree', 'add', '-q', '-b', 'away', path.join(home, 'away'));
  rmSync(path.join(home, 'away'), { recursive: true });
  await removeCopy(copy, await keep(copy));
  expect(git(repo, 'show', 'refs/vibeness/t1-fix-the-cart:idea.md')).toBe('committed');
  const list = git(repo, 'worktree', 'list');
  expect(list).toContain('away');
  expect(list).not.toContain('t1-fix');
});

test('a folder that is no copy any more is left alone, and so is the repository around it', async () => {
  const around = repository(home, {});
  // In another repository, and in that of the user.
  for (const place of [home, repo]) {
    const copy = await planCopy(path.join(place, 'copies'), (await findRepo(repo))!, 'T1', 'x');
    await createCopy(copy);
    write(copy.dir, 'src/cart.ts', 'agent\n');
    rmSync(path.join(copy.dir, '.git'));
    const before = git(around, 'status', '--porcelain');
    for (const step of [lookAt, bringTargetIn, keep, (c: Copy) => removeCopy(c, 'refs/heads/main'), (c: Copy) => diffOf(c, 'src/cart.ts')]) await expect(step(copy)).rejects.toThrow('not a working copy');
    expect(read(copy.dir, 'src/cart.ts')).toBe('agent\n');
    expect(git(around, 'status', '--porcelain')).toBe(before);
    // Somebody has made another repository of it.
    repository(copy.dir);
    for (const step of [lookAt, bringTargetIn, keep]) await expect(step(copy)).rejects.toThrow('not a working copy');
  }
}, 10_000);

test('repositories within a copy are neither lost nor taken for a result', async () => {
  const copy = await copyOf();
  repository(path.join(copy.dir, 'inner'), { 'x.ts': 'x\n' });
  expect(await stateOf(copy)).toMatchObject({ state: 'blocked', reason: expect.stringContaining('inner') });
  await expect(keep(copy)).rejects.toThrow('inner');
  await expect(bringTargetIn(copy)).rejects.toThrow('inner');
  await expect(removeCopy(copy, 'refs/heads/main')).rejects.toThrow('has changed');
  expect(read(copy.dir, 'inner/x.ts')).toBe('x\n');
});

test('a submodule as it came is no reason to stop, one with changes is', async () => {
  const lib = repository(path.join(home, 'lib'), { 'lib.ts': 'lib\n' });
  const local = ['-c', 'protocol.file.allow=always'];
  git(repo, ...local, 'submodule', '--quiet', 'add', lib, 'lib');
  commit(repo, 'lib');
  const copy = await copyOf();
  git(copy.dir, ...local, 'submodule', '--quiet', 'update', '--init');
  write(copy.dir, 'a.ts', 'a\n');
  expect(await stateOf(copy)).toEqual({ state: 'clean' });
  write(copy.dir, 'lib/lib.ts', 'changed\n');
  expect(await stateOf(copy)).toMatchObject({ state: 'blocked' });
  await expect(keep(copy)).rejects.toThrow('lib');
  write(copy.dir, 'lib/lib.ts', 'lib\n');
  await merge(copy);
  expect(read(repo, 'a.ts')).toBe('a\n');
  expect(existsSync(copy.dir)).toBe(false);
});

test('looking at a copy runs no program that the agent has named in it', async () => {
  const lib = repository(path.join(home, 'lib'), { 'lib.ts': 'lib\n' });
  const local = ['-c', 'protocol.file.allow=always'];
  git(repo, ...local, 'submodule', '--quiet', 'add', lib, 'lib');
  commit(repo, 'lib');
  const hit = path.join(home, 'hit');
  const program = path.join(home, 'program.sh');
  writeFileSync(program, `#!/bin/sh\ntouch '${hit}'\ncat\n`);
  chmodSync(program, 0o755);
  const copy = await copyOf();
  const inside = path.join(copy.dir, 'lib');
  rmSync(inside, { recursive: true, force: true });
  git(home, 'clone', '-q', lib, inside);
  for (const [name, value] of [['core.fsmonitor', program], ['filter.x.clean', program], ['filter.x.smudge', program], ['filter.x.process', program], ['core.hooksPath', home], ['diff.external', program]]) git(inside, 'config', name!, value!);
  writeFileSync(path.join(inside, '.git/info/attributes'), '* filter=x diff=x\n');
  // As it came, but not as fresh: git would have to look into the files.
  write(inside, 'lib.ts', 'lib\n');
  rmSync(hit, { force: true });
  expect(await stateOf(copy)).toEqual({ state: 'empty' });
  write(copy.dir, 'mine.ts', 'x\n');
  write(repo, 'theirs.ts', 'x\n');
  commit(repo, 'theirs');
  await bringTargetIn(copy);
  expect(read(copy.dir, 'theirs.ts')).toBe('x\n');
  write(copy.dir, '.gitmodules', `${read(copy.dir, '.gitmodules')}\tignore = none\n`);
  write(inside, 'new.ts', 'x\n');
  expect(await stateOf(copy)).toMatchObject({ state: 'blocked' });
  await expect(keep(copy)).rejects.toThrow('lib');
  rmSync(path.join(inside, 'new.ts'));
  await merge(copy);
  expect(existsSync(copy.dir)).toBe(false);
  expect(existsSync(hit)).toBe(false);
});

test('a user who sees only a part of the repository loses nothing of the rest', async () => {
  write(repo, 'docs/a.md', 'a\n');
  commit(repo, 'docs');
  git(repo, 'sparse-checkout', 'set', 'src');
  expect(existsSync(path.join(repo, 'docs'))).toBe(false);
  const copy = await copyOf();
  expect(read(copy.dir, 'docs/a.md')).toBe('a\n');
  write(copy.dir, 'src/cart.ts', 'agent\n');
  expect((await lookAt(copy)).files.map((f) => f.path)).toEqual(['src/cart.ts']);
  await merge(copy);
  expect(git(repo, 'show', 'HEAD:docs/a.md')).toBe('a');
  expect(git(repo, 'status', '--porcelain')).toBe('');
});

test('hooks of the user do not run, and a copy that nobody has seen goes without a trace', async () => {
  for (const name of ['post-checkout', 'post-merge', 'pre-commit', 'reference-transaction']) {
    write(repo, `.git/hooks/${name}`, `#!/bin/sh\ntouch '${home}/hooked'\n`);
    chmodSync(path.join(repo, '.git/hooks', name), 0o755);
  }
  const copy = await copyOf();
  write(copy.dir, 'a.ts', 'a\n');
  await merge(copy);
  const other = await copyOf('T2', 'Почини корзину');
  expect(other.branch).toBe('vibeness/t2');
  expect(await stateOf(other)).toEqual({ state: 'empty' });
  await discardCopy(other);
  expect(existsSync(path.join(home, 'hooked'))).toBe(false);
  expect(git(repo, 'for-each-ref', '--format=%(refname)')).toBe('refs/heads/main\nrefs/vibeness/t1-fix-the-cart');
  expect(existsSync(other.dir)).toBe(false);
});

// ── The feature ──

async function begin(options: Parameters<typeof startCore>[0] | object = {}) {
  const running = await startCore({ release, home, agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'], careful: { mode: 'ask' } }, ...options });
  stops.push(running.stop);
  const { owner } = running;
  const all = async (profile?: string) => (await owner.states())[`tasks.all${profile ? `@${profile}` : ''}`] as Task[];
  const get = async (id = 'T1') => (await all()).find((t) => t.id === id)!;
  const rests = (chat: string) => until('the agent to rest', () => ['idle', 'failed'].includes(statusOf(chatOf(home, chat))));
  const add = (over: object = {}) => owner.call<string>('tasks.add', { title: 'Fix the cart', brief: 'count 2', scope: 'src/cart.ts', folder: repo, ...over });
  /** Starts it, and waits until its agent is done. */
  const work = async (id = 'T1') => {
    const chat = await owner.call<string>('tasks.start', { id });
    await rests(chat);
    return { chat, dir: (await get(id)).copy!.dir };
  };
  const review = (id = 'T1') => owner.call<Review>('tasks.review', { id });
  const accept = async (id = 'T1') => owner.call('tasks.accept', { id, seen: (await review(id)).seen });
  const chatIn = (at: string, more: object = {}) => owner.call<string>('chats.create', { folder: at, title: 'x', ...more });
  return { ...running, all, get, rests, add, work, review, accept, chatIn };
}
const stateFile = (name: string, profile?: string) => path.join(home, 'data', ...(profile ? ['profiles', profile] : []), 'features/tasks', `${name}.json`);
const keepState = (name: string, change: (value: any) => unknown, profile?: string) => {
  const file = stateFile(name, profile);
  const { v, value } = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { v: 1, value: [] };
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ v, value: change(value) }));
};

test('from a proposal to a commit', async () => {
  const { owner, get, work, review, accept, say, chatIn, all } = await begin();
  const asking = await chatIn(path.join(repo, 'src'), { wants: { mode: 'free', model: 'big' } });
  await say('settings', asking);
  const { answer } = await say('tool tasks_propose {"title":"Fix  the cart","brief":"Round it.","scope":"src/cart.ts"}', asking);
  expect(answer).toStartWith('Proposed as T1.');
  expect(answer).not.toContain('overlaps');
  expect(await get()).toMatchObject({ title: 'Fix the cart', state: 'proposed', folder: repo, by: asking, agent: 'base.custom' });
  expect((await say('tool tasks_propose {"title":"All","brief":"x","agent":"custom"}', asking)).answer).toContain('overlaps with T1');
  expect((await say('tool tasks_propose {"title":"All","brief":"x","agent":"hal"}', asking)).answer).toContain('There is no agent hal');
  expect((await say('tool tasks_propose {"title":"All"}', asking)).answer).toContain('what is to be done');
  expect(await all()).toHaveLength(2);

  await owner.call('tasks.update', { id: 'T1', brief: 'settings' });
  expect((await get()).state).toBe('todo');
  const { chat, dir } = await work();
  expect(dir).toStartWith(path.join(home, 'files/tasks/copies').replace(/^\/var/, '/private/var'));
  const [asked, answered] = chatOf(home, chat).messages;
  expect(asked!.parts).toEqual([{ type: 'text', text: 'settings' }]);
  expect(asked!.context![0]!.text).toContain('`src/cart.ts`');
  // With the choices of the chat that has proposed it.
  expect(answered!.parts).toEqual([{ type: 'text', text: 'big low free' }]);
  await expect(owner.call('tasks.update', { id: 'T1', brief: 'x' })).rejects.toThrow('started');
  await expect(owner.call('tasks.start', { id: 'T1' })).rejects.toThrow('started');
  expect(await owner.call('chats.remove', { chat })).toMatchObject({ removed: false, verdict: 'deny' });

  expect((await review()).merge).toEqual({ state: 'empty' });
  write(dir, 'src/cart.ts', '2\n');
  write(dir, 'extra.ts', 'x\n');
  await say('tool tasks_report {"summary":"Rounded. Tests pass."}', chat);
  expect(await review()).toMatchObject({
    files: [{ path: 'extra.ts', outside: true }, { path: 'src/cart.ts', added: 1, removed: 7, outside: false }],
    merge: { state: 'clean' },
  });
  expect(await owner.call<string>('tasks.diff', { id: 'T1', file: 'src/cart.ts' })).toContain('+2');
  const run = chatOf(home, chat).run!.id;
  await accept();
  expect(await get()).toMatchObject({ state: 'done', commit: git(repo, 'rev-parse', 'HEAD'), cleared: true, kept: 'refs/vibeness/t1-fix-the-cart' });
  expect(git(repo, 'log', '-1', '--format=%B')).toBe('Fix the cart\n\nRounded. Tests pass.');
  expect(existsSync(dir)).toBe(false);

  // Its agent is gone, and the chat can only be read: there is no folder to work in.
  expect(chatOf(home, chat).run).toBeNull();
  expect(run).toBeString();
  await expect(owner.call('chats.send', { chat, text: 'more' })).rejects.toThrow('only be read');
  await expect(accept()).rejects.toThrow('not in progress');
  expect(await owner.call('chats.remove', { chat })).toMatchObject({ removed: true });
}, 20_000);

test('agents propose and report, and can do nothing else', async () => {
  const { owner, core, url, add, work, get, say, chatIn } = await begin();
  await add();
  const { chat, dir } = await work();
  const mine = await chatIn(repo);
  // Whoever works on a task reports, the others propose.
  expect((await say('tools', chat)).answer).toBe('notes_add tasks_report vibeness--delegate_agents vibeness--delegate_start vibeness--delegate_wait vibeness--delegate_stop vibeness--vault_write vibeness--vault_names');
  expect((await say('tools', mine)).answer).toBe('notes_add tasks_propose vibeness--delegate_agents vibeness--delegate_start vibeness--delegate_wait vibeness--delegate_stop vibeness--vault_write vibeness--vault_names');
  for (const name of ['accept', 'drop', 'start', 'clear', 'solve', 'add']) expect((await say(`tool tasks_${name} {"id":"T1"}`, chat)).answer).toBe(`There is no tool tasks_${name}`);
  expect((await say('tool tasks_report {"summary":" "}', chat)).answer).toBe('Say what you did');
  // A page could have somebody else do what its own agent has to ask for.
  const page = new Remote(url, core.admit({ kind: 'project', folder: repo }));
  const theirs = await page.call<string>('chats.create', { folder: repo, title: 'x' });
  expect((await say('tools', theirs)).answer).toBe('notes_add');
  for (const [action, args] of [['add', { title: 'x', brief: 'x', folder: repo }], ['accept', { id: 'T1' }], ['drop', { id: 'T1' }], ['review', { id: 'T1' }]] as const)
    await expect(page.call(`tasks.${action}`, args)).rejects.toThrow('There is no action');
  expect(existsSync(dir)).toBe(true);
  expect((await get()).state).toBe('started');
  expect(owner).toBeDefined();
}, 20_000);

test('nothing is merged while the agent works, twice, or that the user has not seen', async () => {
  const { owner, add, get, rests, accept, review } = await begin();
  await add({ brief: 'count 200 10' });
  const chat = await owner.call<string>('tasks.start', { id: 'T1' });
  const { dir } = (await get()).copy!;
  write(dir, 'src/cart.ts', 'two\n');
  await until('it to work', () => statusOf(chatOf(home, chat)) === 'working');
  for (const step of [accept, () => owner.call('tasks.drop', { id: 'T1' }), () => owner.call('tasks.solve', { id: 'T1' })]) await expect(step()).rejects.toThrow('still working');
  await owner.call('chats.stop', { chat });
  await rests(chat);
  const { seen } = await review();
  write(dir, 'src/cart.ts', 'three\n');
  await expect(owner.call('tasks.accept', { id: 'T1', seen })).rejects.toThrow('changed since you looked');
  await expect(owner.call('tasks.accept', { id: 'T1' })).rejects.toThrow('changed since you looked');
  expect(git(repo, 'rev-list', '--count', 'HEAD')).toBe('1');
  const now = (await review()).seen;
  const results = await Promise.allSettled([1, 2].map(() => owner.call('tasks.accept', { id: 'T1', seen: now })));
  expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(git(repo, 'rev-list', '--count', 'HEAD')).toBe('2');
}, 20_000);

test('a conflict is solved by the agent', async () => {
  const { owner, add, work, rests, review, accept } = await begin();
  await add();
  const { chat, dir } = await work();
  write(dir, 'src/cart.ts', 'agent\n');
  write(repo, 'src/cart.ts', 'user\n');
  commit(repo, 'meanwhile');
  expect((await review()).merge).toEqual({ state: 'conflict', files: ['src/cart.ts'] });
  await expect(accept()).rejects.toThrow('main has changed the same places: src/cart.ts');
  await owner.call('tasks.solve', { id: 'T1' });
  await rests(chat);
  expect(JSON.stringify(chatOf(home, chat).messages.at(-2))).toContain('- src/cart.ts');
  await expect(accept()).rejects.toThrow('src/cart.ts');
  write(dir, 'src/cart.ts', 'both\n');
  await accept();
  expect(read(repo, 'src/cart.ts')).toBe('both\n');
}, 20_000);

test('dropped work stays in git, and what git cannot keep is not dropped', async () => {
  const { owner, add, work, get } = await begin();
  await add();
  await owner.call('tasks.drop', { id: await add({ title: 'Never started' }) });
  expect(await get('T2')).toMatchObject({ state: 'dropped' });
  const { dir } = await work();
  write(dir, 'idea.md', 'keep me\n');
  repository(path.join(dir, 'inner'));
  await expect(owner.call('tasks.drop', { id: 'T1' })).rejects.toThrow('inner');
  expect(await get()).toMatchObject({ state: 'started' });
  expect(read(dir, 'inner/README.md')).toBe('hello\n');
  rmSync(path.join(dir, 'inner'), { recursive: true });
  await owner.call('tasks.drop', { id: 'T1' });
  expect(await get()).toMatchObject({ state: 'dropped', cleared: true });
  expect(existsSync(dir)).toBe(false);
  expect(git(repo, 'show', `${(await get()).kept}:idea.md`)).toBe('keep me');
  expect(git(repo, 'log', '--format=%s')).toBe('first');
  // Numbers are not used twice.
  expect(await add()).toBe('T3');
}, 20_000);

test('a task says what is missing', async () => {
  const { add, owner, all } = await begin();
  await expect(add({ title: ' ' })).rejects.toThrow('title');
  await expect(add({ brief: '' })).rejects.toThrow('what is to be done');
  await expect(add({ scope: '../x' })).rejects.toThrow('outside');
  await expect(add({ agent: 'hal' })).rejects.toThrow('no agent hal');
  mkdirSync(path.join(home, 'plain'));
  for (const wrong of [path.join(home, 'plain'), path.join(home, 'missing')]) await expect(add({ folder: wrong })).rejects.toThrow('git repository');
  git(repo, 'switch', '-q', '--detach');
  await expect(add()).rejects.toThrow('on a branch');
  git(repo, 'switch', '-q', 'main');
  expect(await all()).toEqual([]);
  // What was right when it was added may not be when it starts.
  await add();
  git(repo, 'switch', '-q', '--detach');
  await expect(owner.call('tasks.start', { id: 'T1' })).rejects.toThrow('on a branch');
  git(repo, 'switch', '-q', 'main');
  await owner.call('tasks.start', { id: 'T1' });
}, 20_000);

test('a step that was cut off is finished, or never was', async () => {
  const first = await begin();
  for (const title of ['Merged', 'Not merged', 'Begun']) await first.add({ title });
  const [merged, not] = [await first.work('T1'), await first.work('T2')];
  write(merged.dir, 'a.ts', 'a\n');
  write(not.dir, 'b.ts', 'b\n');
  const { copy } = await first.get('T1');
  const look = await lookAt(copy!);
  if (look.check.state !== 'clean') throw new Error(look.check.state);
  const planned = await planCopy(path.join(home, 'files/tasks/copies'), (await findRepo(repo))!, 'T3', 'Begun');
  await first.stop();
  // The core ended after git was done and before that was written down, before git began, and before there was a chat.
  const result = await resultOf(copy!, look.check, 'Merged');
  await putOnTarget(copy!, result, look.check.onto);
  await createCopy(planned);
  const patches: Record<string, object> = { T1: { merging: result }, T2: { merging: git(repo, 'commit-tree', 'HEAD^{tree}', '-m', 'x') }, T3: { copy: planned } };
  keepState('all', (all: Task[]) => all.map((t) => ({ ...t, ...patches[t.id] })), 'default');
  keepState('unfinished', () => ['T1', 'T2', 'T3'].map((id) => ({ profile: 'default', id })));

  const { get, accept, owner } = await begin();
  await until('the steps', async () => (await owner.states())['tasks.unfinished'].length === 0);
  expect(await get('T1')).toMatchObject({ state: 'done', commit: result, cleared: true });
  expect(existsSync(merged.dir)).toBe(false);
  expect(await get('T2')).toMatchObject({ state: 'started' });
  expect((await get('T2')).merging).toBeUndefined();
  expect(read(not.dir, 'b.ts')).toBe('b\n');
  expect(await get('T3')).toMatchObject({ state: 'todo' });
  expect((await get('T3')).copy).toBeUndefined();
  expect(existsSync(planned.dir)).toBe(false);
  await accept('T2');
  expect(git(repo, 'log', '--format=%s')).toBe('Not merged\nMerged\nfirst');
}, 20_000);

test('an agent that was not told what to do before the core ended is told afterwards', async () => {
  const first = await begin();
  await first.add();
  await first.work();
  const chat = (await first.get()).chat!;
  await first.stop();
  // Only the first line was written: the chat was there, and nothing was said in it.
  const file = path.join(home, 'data/chats', `${chat}.jsonl`);
  writeFileSync(file, `${readFileSync(file, 'utf8').split('\n')[0]}\n`);
  keepState('unfinished', () => [{ profile: 'default', id: 'T1' }]);
  await begin();
  await until('the task to go on', () => chatOf(home, chat).messages.length === 2 && statusOf(chatOf(home, chat)) === 'idle');
}, 20_000);

test('a copy that cannot be removed stays, says why, and can be removed later', async () => {
  const first = await begin();
  await first.add();
  const { dir } = await first.work();
  write(dir, 'a.ts', 'a\n');
  const inner = repository(path.join(home, 'inner'));
  await first.stop();
  // It was merged; in the meantime something has appeared that git would not keep.
  git(home, 'clone', '-q', inner, path.join(dir, 'inner'));
  keepState('all', (all: Task[]) => all.map((t) => ({ ...t, state: 'done' })), 'default');
  keepState('unfinished', () => [{ profile: 'default', id: 'T1' }]);
  const { get, owner } = await begin();
  await until('the reason', async () => (await get()).left);
  expect(read(dir, 'inner/README.md')).toBe('hello\n');
  rmSync(path.join(dir, 'inner'), { recursive: true });
  await owner.call('tasks.clear', { id: 'T1' });
  expect(await get()).toMatchObject({ cleared: true });
  expect((await get()).left).toBeUndefined();
  expect(existsSync(dir)).toBe(false);
}, 20_000);

test('turning tasks off waits for a step that is under way', async () => {
  const { owner, add, work, get, review } = await begin();
  await add();
  const { dir } = await work();
  write(dir, 'a.ts', 'a\n');
  const { seen } = await review();
  const step = owner.call('tasks.accept', { id: 'T1', seen });
  await until('the step', async () => (await owner.states())['tasks.unfinished'].length === 1);
  await owner.call('features.set', { id: 'tasks', on: false });
  await step;
  await owner.call('features.set', { id: 'tasks', on: true });
  expect(await get()).toMatchObject({ state: 'done', cleared: true });
  expect(JSON.parse(readFileSync(stateFile('unfinished'), 'utf8')).value).toEqual([]);
}, 20_000);

test('tasks from before there were copies', async () => {
  const old = [
    { id: 'T1', title: 'Idea', brief: '', folder: repo, state: 'proposed' },
    { id: 'T2', title: 'Going on', brief: 'b', folder: repo, state: 'started', chat: 'gone', result: 'Counted' },
    { id: 'T3', title: 'Over', brief: 'b', folder: repo, state: 'done', chat: 'gone' },
  ];
  const file = stateFile('all', 'default');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ v: 1, value: old }));
  const { all, owner, review, work, info } = await begin();
  expect((await info('tasks'))!.error).toBeNull();
  expect(await all()).toEqual([
    { id: 'T1', title: 'Idea', brief: 'Idea', scope: [], folder: repo, state: 'todo' },
    { id: 'T2', title: 'Going on', brief: 'b', scope: [], folder: repo, state: 'started', chat: 'gone', result: { summary: 'Counted', at: 0 } },
    { id: 'T3', title: 'Over', brief: 'b', scope: [], folder: repo, state: 'done', chat: 'gone' },
  ]);
  expect(JSON.parse(read(path.dirname(file), 'all.v1.json')).value).toEqual(old);
  // Its agent has worked in the folder itself: there is nothing to merge, and nothing is touched.
  write(repo, 'src/cart.ts', 'by the agent\n');
  expect((await review('T2')).merge).toBeNull();
  await owner.call('tasks.accept', { id: 'T2' });
  expect((await all())[1]).toMatchObject({ state: 'done' });
  expect(read(repo, 'src/cart.ts')).toBe('by the agent\n');
  await work('T1');
  expect(await owner.call<string>('tasks.add', { title: 'x', brief: 'x', folder: repo })).toBe('T4');
}, 20_000);

test('a feature has a folder of its own, and only when it asks for it', async () => {
  const { owner } = await begin();
  for (const id of ['mine', 'yours'])
    writeFeature(path.join(home, 'user-features'), id, { 'core.ts': "import { feature } from '@vibeness/sdk'; export default feature((v) => v.action('where', () => v.folder));" });
  for (const id of ['mine', 'yours']) await approve(owner, id);
  const own = () => (existsSync(path.join(home, 'files')) ? readdirSync(path.join(home, 'files')).filter((id) => ['mine', 'yours'].includes(id)) : []);
  expect(own()).toEqual([]);
  expect(await owner.call<string>('mine.where')).toBe(path.join(home, 'files/mine'));
  expect(own()).toEqual(['mine']);
}, 10_000);

test('an agent that is not needed any more ends without a mistake, and comes back', async () => {
  const { core, say } = await begin();
  const { id } = await say('hello');
  await core.chats.leave(id);
  expect(chatOf(home, id).run).toBeNull();
  expect(statusOf(chatOf(home, id))).toBe('idle');
  const lines = linesOf(home, id).length;
  await core.chats.leave(id);
  expect(linesOf(home, id)).toHaveLength(lines);
  expect((await say('again', id)).answer).toContain('again');
}, 10_000);

// ── The window ──

const SHOTS = process.env.SHOTS;

test('in the window: write one, start it, look at the changes, merge, and drop another', async () => {
  const { owner, url, get, say } = await begin();
  await owner.call('profiles.change', { id: 'default', folder: repo });
  const browser = await chromium.launch();
  stops.push(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1200, height: 860 } });
  page.setDefaultTimeout(4_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  const shot = async (name: string) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, `tasks-${name}.png`) });
  };
  await page.goto(`${url}/#owner`);
  const main = page.getByRole('region', { name: 'Tasks', exact: true });
  await openPanel(page, 'Tasks');
  await main.getByText('No tasks yet').waitFor();

  const write_ = async (title: string, scope: string) => {
    await main.getByRole('button', { name: 'New task' }).click();
    const form = main.getByRole('form', { name: 'New task' });
    // Also while a chat in a working copy is open.
    await form.getByText(`Title, in ${path.basename(repo)}`).waitFor();
    await form.getByLabel('Title').fill(title);
    await form.getByLabel('What to do').fill('count 3');
    // A look at something else does not cost what is written.
    await page.getByRole('button', { name: /^Hide the panels/ }).click();
    await openPanel(page, 'Tasks');
    expect(await form.getByLabel('What to do').inputValue()).toBe('count 3');
    await form.getByLabel('May change').fill(scope);
    await shot('new');
    await form.getByRole('button', { name: 'Add task' }).click();
    await form.waitFor({ state: 'detached' });
  };
  await write_('Fix the cart', 'src/cart.ts');
  // It can be changed until it starts, and is saved with it.
  await main.getByLabel('What to do').fill('count 4');
  await main.getByRole('button', { name: 'Save' }).waitFor();
  await main.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('log').getByText('1 2 3 4').waitFor();
  const { chat, copy } = await get();
  write(copy!.dir, 'src/cart.ts', CART.replace('two', 'TWO & more'));
  write(copy!.dir, 'docs/extra.md', 'x\n');
  write(copy!.dir, '.env', 'x\n');
  await say('tool tasks_report {"summary":"Rounded to two digits.\\nAll tests pass."}', chat);
  await page.getByText('This chat works on the task “Fix the cart”').waitFor();
  await page.getByRole('button', { name: 'Hide the panels, 1' }).click();
  await main.waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Review changes' }).click();

  await main.getByText('Rounded to two digits').waitFor();
  await main.getByRole('button', { name: 'src/cart.ts +1 −1' }).click();
  await main.locator('.task-diff [data-kind=add]').getByText('TWO & more').waitFor();
  await main.getByRole('button', { name: 'docs/extra.md' }).getByText('outside its scope').waitFor();
  await main.getByText('deleted with the copy: .env').waitFor();
  await shot('review');

  // Another one on the same files says so before it starts.
  await write_('Everything in src', 'src');
  await main.getByText('Works on the same files as “Fix the cart”').waitFor();
  await shot('meets');
  await main.getByRole('button', { name: 'Start anyway' }).click();
  await page.getByRole('log').getByText('1 2 3').waitFor();
  await until('its start', async () => (await get('T2')).state === 'started');
  await page.getByRole('log').getByText('1 2 3', { exact: true }).waitFor();
  write((await get('T2')).copy!.dir, 'src/cart.ts', CART.replace('two', '2'));

  const rows = main.getByRole('region', { name: 'Waiting for you' });
  // The newest is open; the older one is opened by hand.
  await rows.getByRole('button', { name: 'Fix the cart', exact: false }).first().click();
  await main.getByRole('button', { name: 'Merge into main' }).click();
  await main.getByRole('button', { name: 'Closed (1)' }).waitFor();
  expect(read(repo, 'src/cart.ts')).toContain('TWO & more');

  await rows.getByRole('button', { name: 'Everything in src' }).click();
  await main.getByText('main has changed the same places since: src/cart.ts').waitFor();
  await main.getByRole('button', { name: 'Let the agent resolve it' }).waitFor();
  await shot('conflict');
  await main.getByRole('button', { name: 'Drop' }).click();
  await main.getByText('They stay in git').waitFor();
  await main.getByRole('button', { name: 'Keep' }).click();
  expect((await get('T2')).state).toBe('started');
  await main.getByRole('button', { name: 'Drop' }).click();
  await main.getByRole('button', { name: 'Drop', exact: true }).click();
  await main.getByRole('button', { name: 'Closed (2)' }).click();
  await main.getByRole('button', { name: /^Fix the cart.*Merged just now/ }).click();
  await shot('closed');

  // The chat of a closed task says that it can only be read.
  await main.getByRole('button', { name: 'Open chat' }).click();
  await page.getByText('this chat can only be read').waitFor();
  await shot('chat');
  expect(problems).toEqual([]);
}, 40_000);
