import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { commitAt, git, GitError, line, list, says, type GitOptions, type Repo } from './git.ts';
import type { ChangedFile, Copy, Merge } from './types.ts';

/*
 * Everything that is done to working copies. The user gets the result as one commit, or nothing changes at all. A copy is
 * removed only when git keeps its last state.
 */

/** The user may look at only a part of the repository. In a copy, files that are missing would count as deleted. */
const WHOLE: Pick<GitOptions, 'config'> = { config: ['core.sparseCheckout=false', 'core.fsmonitor=false'] };

/** For commits that nobody sees. The one the user gets has the user's name. */
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Vibeness',
  GIT_AUTHOR_EMAIL: 'vibeness@localhost',
  GIT_COMMITTER_NAME: 'Vibeness',
  GIT_COMMITTER_EMAIL: 'vibeness@localhost',
};

const slug = (text: string) =>
  text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');

// ── Making one ──

/** Where a copy will be. Tasks of other profiles and programs may have the same number and title. */
export async function planCopy(folder: string, { root: repo, branch: target }: Repo, id: string, title: string): Promise<Copy> {
  const base = await line(repo, ['rev-parse', 'HEAD']);
  const key = createHash('sha256').update(repo).digest('hex').slice(0, 6);
  const place = path.join(folder, `${path.basename(repo)}-${key}`);
  mkdirSync(place, { recursive: true, mode: 0o700 });
  // Refs can be files, and some disks do not tell T1 from t1.
  const taken = (await git(repo, ['for-each-ref', '--format=%(refname)', 'refs/heads/vibeness', 'refs/vibeness'])).toLowerCase().split('\n').map((ref) => path.posix.basename(ref));
  const wanted = [id.toLowerCase(), slug(title)].filter(Boolean).join('-');
  let name = wanted;
  for (let n = 2; taken.includes(name) || existsSync(path.join(place, name)); n++) name = `${wanted}-${n}`;
  return { repo, target, base, dir: path.join(realpathSync(place), name), branch: `vibeness/${name}` };
}

export const createCopy = async ({ repo, dir, branch, base }: Copy) => void (await git(repo, ['worktree', 'add', '-q', '--no-track', '-b', branch, dir, base], WHOLE));

// ── Looking at one ──

/** Git takes the nearest repository above a folder. Without its `.git`, a copy would be a part of whatever that is. */
async function checkCopy({ dir, repo }: Copy): Promise<void> {
  const common = async (folder: string) => realpathSync(path.resolve(folder, await line(folder, ['rev-parse', '--git-common-dir'])));
  const top = realpathSync(await line(dir, ['rev-parse', '--show-toplevel']));
  if (top !== realpathSync(dir) || (await common(dir)) !== (await common(repo))) throw new Error(`${dir} is not a working copy of ${repo} any more`);
}

/** Everything in the copy as a tree, committed or not, without touching the agent's own index. */
async function snapshot({ dir }: Copy): Promise<string> {
  const temp = mkdtempSync(path.join(tmpdir(), 'vibeness-index-'));
  try {
    const env = { GIT_INDEX_FILE: path.join(temp, 'index') };
    await git(dir, ['read-tree', 'HEAD'], { env, ...WHOLE });
    // In a repository within the copy, git would look with the settings that are there. `reposWithin` looks at them.
    const within = (await git(dir, ['ls-files', '-s', '-z'], { env })).split('\0').flatMap((entry) => (entry.startsWith('160000 ') ? [entry.slice(entry.indexOf('\t') + 1)] : []));
    const others = within.filter((at) => existsSync(path.join(dir, at, '.git'))).map((at) => `:(exclude,literal)${at}`);
    await git(dir, ['add', '-A', '--', '.', ...others], { env, ...WHOLE });
    return await line(dir, ['write-tree'], { env });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** A commit with everything in the copy. Written directly, and on no branch. */
async function commitOf({ dir }: Copy, tree: string, message: string): Promise<string> {
  const head = await line(dir, ['rev-parse', 'HEAD']);
  if (tree === (await line(dir, ['rev-parse', 'HEAD^{tree}']))) return head;
  return line(dir, ['commit-tree', tree, '-p', head], { env: IDENTITY, input: message });
}

/**
 * Repositories within the copy whose content is not in the tree: git keeps only the number of their commit. Submodules
 * that are as they came lose nothing.
 */
async function reposWithin({ dir }: Copy, tree: string): Promise<string[]> {
  const linksOf = async (name: string) =>
    new Map(list(await git(dir, ['ls-tree', '-r', '-z', name])).flatMap((entry) => (entry.startsWith('160000 ') ? [[entry.slice(entry.indexOf('\t') + 1), entry.split(/[ \t]/)[2]!] as const] : [])));
  const links = [...(await linksOf(tree))].filter(([at]) => existsSync(path.join(dir, at, '.git')));
  if (links.length === 0) return [];
  const before = await linksOf('HEAD');
  const found = [];
  for (const [at, commit] of links)
    if (before.get(at) !== commit || !(await isUntouched(path.join(dir, at), commit))) found.push(at);
  return found;
}

/**
 * Whether a repository within the copy has exactly the files of this commit. The agent may have written its settings, and
 * they can name programs that git runs. So git looks at the files with settings of our own, and only borrows the objects.
 */
async function isUntouched(folder: string, commit: string): Promise<boolean> {
  const temp = mkdtempSync(path.join(tmpdir(), 'vibeness-within-'));
  try {
    const mark = path.join(folder, '.git');
    const at = lstatSync(mark).isDirectory() ? mark : path.resolve(folder, readFileSync(mark, 'utf8').replace(/^gitdir: /, '').trim());
    const objects = path.join(at, 'objects');
    if (!existsSync(objects) || objects.includes('\n')) return false;
    await git(temp, ['init', '-q', '--bare', '.']);
    writeFileSync(path.join(temp, 'objects/info/alternates'), `${objects}\n`);
    const look = (...args: string[]) => git(temp, [`--git-dir=${temp}`, `--work-tree=${folder}`, ...args], { config: ['core.bare=false', 'core.fsmonitor=false'] });
    await look('read-tree', commit);
    // Repositories in this one would have to be looked at in the same way, and are not.
    if ((await look('ls-files', '-s')).split('\n').some((entry) => entry.startsWith('160000 '))) return false;
    // Says no with 1 when files have changed; the next line says which.
    await look('update-index', '-q', '--refresh').catch(() => {});
    return `${await look('diff-files', '--name-only')}${await look('ls-files', '--others', '--exclude-standard')}` === '';
  } catch {
    return false;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

const targetOf = ({ repo, target }: Copy) => commitAt(repo, `refs/heads/${target}`);

/** The commit that the copy and the target last had in common; moves when the target is brought in. */
async function forkPoint(copy: Copy): Promise<string> {
  return (await targetOf(copy)) ? line(copy.dir, ['merge-base', 'HEAD', `refs/heads/${copy.target}`]) : copy.base;
}

export async function diffOf(copy: Copy, file: string): Promise<string> {
  await checkCopy(copy);
  return git(copy.dir, ['diff-tree', '-r', '-p', '--no-ext-diff', '--no-textconv', await forkPoint(copy), await snapshot(copy), '--', `:(literal)${file}`]);
}

/** What would happen on accepting. */
export type Check = Exclude<Merge, { state: 'clean' }> | { state: 'clean'; tree: string; onto: string };

export interface Look {
  files: ChangedFile[];
  check: Check;
  ignored: string[];
  seen: string;
}

/** Changes nothing. */
export async function lookAt(copy: Copy): Promise<Look> {
  await checkCopy(copy);
  const seen = await snapshot(copy);
  const [counts, check, status] = await Promise.all([
    forkPoint(copy).then((fork) => git(copy.dir, ['diff-tree', '-r', '--numstat', '-z', fork, seen])),
    checkMerge(copy, seen),
    git(copy.dir, ['status', '--porcelain=v1', '-z', '--ignored', '--no-renames', '--ignore-submodules=all'], WHOLE),
  ]);
  const files = list(counts).map((entry): ChangedFile => {
    const [added, removed, ...file] = entry.split('\t');
    return { path: file.join('\t'), added: Number(added) || 0, removed: Number(removed) || 0, binary: added === '-' };
  });
  return { files, check, ignored: list(status).flatMap((entry) => (entry.startsWith('!! ') ? [entry.slice(3)] : [])), seen };
}

async function checkMerge(copy: Copy, seen: string): Promise<Check> {
  const { repo, target } = copy;
  const blocked = (reason: string) => ({ state: 'blocked', reason }) as const;
  const onto = await targetOf(copy);
  if (!onto) return blocked(`There is no branch ${target} any more.`);
  const within = await reposWithin(copy, seen);
  if (within.length > 0) return blocked(`There are repositories in the copy, and git does not take over what is in them: ${within.join(', ')}.`);

  const { tree, conflicts } = await mergeTrees(copy, onto, await commitOf(copy, seen, 'Result of a task'));
  const files = conflicts.length > 0 ? conflicts : await filesWithMarks(copy, onto, tree);
  if (files.length > 0) return { state: 'conflict', files };
  if (tree === (await line(repo, ['rev-parse', `${onto}^{tree}`]))) return { state: 'empty' };

  const place = await placeOf(copy);
  if (place === 'busy') return blocked(`Git is in the middle of something with ${target}, such as a rebase. Finish that first.`);
  if (place === copy.dir) return blocked(`The agent has changed to the branch ${target} in its copy.`);
  if (place) {
    const dirty = await dirtyFiles(place, onto, tree);
    if (dirty.length > 0) return { state: 'dirty', files: dirty };
  }
  return { state: 'clean', tree, onto };
}

/** Uncommitted files of the user that the result would write over, also those that git ignores. */
async function dirtyFiles(place: string, onto: string, tree: string): Promise<string[]> {
  const changed = async (...filter: string[]) => list(await git(place, ['diff-tree', '-r', '--name-only', ...filter, '-z', onto, tree]));
  const all = new Set(await changed());
  const status = list(await git(place, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'])).map((entry) => entry.slice(3));
  const inTheWay = (await changed('--diff-filter=A')).filter((file) => lstatSync(path.join(place, file), { throwIfNoEntry: false }));
  return [...new Set([...status.filter((file) => all.has(file)), ...inTheWay])];
}

async function mergeTrees({ repo }: Copy, onto: string, result: string): Promise<{ tree: string; conflicts: string[] }> {
  const read = (text: string) => {
    const [tree, ...files] = list(text);
    return { tree: tree!, conflicts: [...new Set(files)] };
  };
  try {
    return read(await git(repo, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', onto, result]));
  } catch (error) {
    // 1 means conflicts, with a tree and the files; anything else is a real error.
    if (error instanceof GitError && error.code === 1 && /^[0-9a-f]{40,64}\0/.test(error.stdout)) return read(error.stdout);
    throw error;
  }
}

/** Files that the result changes and that still have the marks of a conflict. */
async function filesWithMarks({ repo }: Copy, onto: string, tree: string): Promise<string[]> {
  const changed = list(await git(repo, ['diff-tree', '-r', '--name-only', '--diff-filter=d', '-z', onto, tree]));
  // Both marks, as git writes them: a line of seven signs alone may be the underline of a heading.
  const find = async (mark: string) => {
    const found: string[] = [];
    // There is a limit to how long a command can be.
    for (let i = 0; i < changed.length; i += 500)
      try {
        const files = changed.slice(i, i + 500).map((file) => `:(literal)${file}`);
        found.push(...list(await git(repo, ['grep', '-l', '-z', '-I', '-E', `^${mark} [0-9a-f]{40}`, tree, '--', ...files])).map((file) => file.slice(tree.length + 1)));
      } catch (error) {
        if (!(error instanceof GitError) || error.code !== 1) throw error;
      }
    return found;
  };
  const ends = new Set(await find('>{7}'));
  return (await find('<{7}')).filter((file) => ends.has(file));
}

/** The folder in which the target is checked out: the user's, or another working copy of the user. */
async function placeOf({ repo, target }: Copy): Promise<string | 'busy' | null> {
  const ref = `refs/heads/${target}`;
  const all = (await git(repo, ['worktree', 'list', '--porcelain', '-z'])).split('\0\0').filter(Boolean).map((entry) => entry.split('\0'));
  for (const entry of all) {
    const dir = entry[0]!.slice('worktree '.length);
    if (!existsSync(dir)) continue;
    if (entry.includes(`branch ${ref}`)) return dir;
    if (!entry.includes('detached')) continue;
    // While it is rebased, a branch is checked out nowhere, and git sets it at the end.
    const at = await line(dir, ['rev-parse', '--absolute-git-dir']);
    for (const name of ['rebase-merge/head-name', 'rebase-apply/head-name', 'BISECT_START']) {
      const file = path.join(at, name);
      if (existsSync(file) && [ref, target].includes(readFileSync(file, 'utf8').trim())) return 'busy';
    }
  }
  return null;
}

// ── Taking over ──

/** The one commit that the user gets, not on the branch yet. */
export const resultOf = ({ repo }: Copy, { tree, onto }: { tree: string; onto: string }, message: string) =>
  line(repo, ['commit-tree', tree, '-p', onto], { input: message.replaceAll('\0', '') });

/** Whether the target has this commit. */
export const hasCommit = async (copy: Copy, commit: string): Promise<boolean> =>
  (await targetOf(copy)) !== null && says(copy.repo, ['merge-base', '--is-ancestor', commit, `refs/heads/${copy.target}`]);

/** All or nothing. Git refuses when the target has moved since the check. */
export async function putOnTarget(copy: Copy, commit: string, onto: string): Promise<void> {
  const place = await placeOf(copy);
  if (place === 'busy') throw new Error(`Git is in the middle of something with ${copy.target}`);
  if (place) await git(place, ['merge', '--ff-only', '--no-overwrite-ignore', '--no-autostash', '-q', commit]);
  else await git(copy.repo, ['update-ref', '-m', 'vibeness: accept task', `refs/heads/${copy.target}`, commit, onto]);
}

/**
 * Brings the news of the target into the copy. Conflicts are left in the files for the agent, who solves them by editing:
 * in a sandbox it may not write to the repository itself. `marked` have the usual marks, `other` could not get any.
 */
export async function bringTargetIn(copy: Copy): Promise<{ onto: string; marked: string[]; other: string[] }> {
  await checkCopy(copy);
  const { dir, repo, target } = copy;
  const onto = await targetOf(copy);
  if (!onto) throw new Error(`There is no branch ${target} any more`);
  const seen = await snapshot(copy);
  const within = await reposWithin(copy, seen);
  if (within.length > 0) throw new Error(`There are repositories in the copy: ${within.join(', ')}`);
  const mine = await commitOf(copy, seen, 'Before the merge');
  const { tree, conflicts } = await mergeTrees(copy, mine, onto);
  // What is not in the snapshot is ignored by git, and would be written over without a word.
  const lost = list(await git(repo, ['diff-tree', '-r', '--name-only', '--diff-filter=A', '-z', mine, tree])).filter((file) => lstatSync(path.join(dir, file), { throwIfNoEntry: false }));
  if (lost.length > 0) throw new Error(`${target} has files now that git ignores in the copy: ${lost.join(', ')}`);
  if (!(await says(dir, ['merge-base', '--is-ancestor', onto, mine]))) {
    const merge = await line(dir, ['commit-tree', tree, '-p', mine, '-p', onto], { env: IDENTITY, input: `Merge ${target}` });
    // Everything that was in the files is in `mine`.
    await git(dir, ['reset', '-q', '--hard', merge], WHOLE);
  }
  const marked = await filesWithMarks(copy, onto, tree);
  return { onto, marked, other: conflicts.filter((file) => !marked.includes(file)) };
}

// ── Removing ──

/** Keeps the last state under `refs/vibeness/` and says where. Null when there is nothing any more. */
export async function keep(copy: Copy): Promise<string | null> {
  const { repo, dir, branch } = copy;
  let commit: string | null;
  if (existsSync(dir)) {
    await checkCopy(copy);
    const tree = await snapshot(copy);
    const within = await reposWithin(copy, tree);
    if (within.length > 0) throw new Error(`Git cannot keep the repositories in ${dir}: ${within.join(', ')}. Move them somewhere else first.`);
    commit = await commitOf(copy, tree, 'Last state of a task');
    // Asked again, the same state needs no second place.
  } else commit = await commitAt(repo, `refs/heads/${branch}`);
  if (!commit) return null;
  const name = `refs/vibeness/${branch.slice('vibeness/'.length)}`;
  for (let n = 1; ; n++) {
    const ref = n === 1 ? name : `${name}-${n}`;
    const there = await commitAt(repo, ref);
    if (there && (await holds(repo, there, commit))) return ref;
    if (there) continue;
    // Zeros: only if nobody else has made it in the meantime.
    await git(repo, ['update-ref', ref, commit, '0'.repeat(commit.length)]);
    return ref;
  }
}

/** Whether `one` has the files and the history of `other`. */
async function holds(repo: string, one: string, other: string): Promise<boolean> {
  if (await says(repo, ['merge-base', '--is-ancestor', other, one])) return true;
  const treeOf = (commit: string) => line(repo, ['rev-parse', `${commit}^{tree}`]);
  if ((await treeOf(one)) !== (await treeOf(other))) return false;
  // `other` may be a commit made just now, for what was not committed.
  const parents = (await line(repo, ['rev-list', '--parents', '-n', '1', other])).split(' ').slice(1);
  for (const commit of parents) if (!(await says(repo, ['merge-base', '--is-ancestor', commit, one]))) return false;
  return true;
}

/** Only when `kept` has everything that is in the copy now. */
export async function removeCopy(copy: Copy, kept: string | null): Promise<void> {
  const { repo, dir, branch } = copy;
  const last = kept && (await commitAt(repo, kept));
  if (existsSync(dir)) {
    await checkCopy(copy);
    const tree = await snapshot(copy);
    if (!last || !(await holds(repo, last, await commitOf(copy, tree, 'Last state of a task')))) throw new Error(`${dir} has changed in the meantime`);
    await git(repo, ['worktree', 'remove', '--force', dir]);
  } else if ((await git(repo, ['worktree', 'list', '--porcelain', '-z'])).includes(`worktree ${dir}\0`)) await git(repo, ['worktree', 'remove', '--force', dir]);
  const tip = await commitAt(repo, `refs/heads/${branch}`);
  // The agent may have left its branch behind, with commits that are nowhere else.
  if (tip && last && (await says(repo, ['merge-base', '--is-ancestor', tip, last]))) await git(repo, ['update-ref', '-d', `refs/heads/${branch}`, tip]);
}

/** Of a copy that no agent has seen. */
export async function discardCopy(copy: Copy): Promise<void> {
  const { repo, dir, branch, base } = copy;
  // Git itself refuses when something in it is not as it came.
  if (existsSync(dir)) await git(repo, ['worktree', 'remove', dir]).catch(async () => removeCopy(copy, await keep(copy)));
  if ((await commitAt(repo, `refs/heads/${branch}`)) === base) await git(repo, ['update-ref', '-d', `refs/heads/${branch}`, base]);
}
