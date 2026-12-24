import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * A working copy of the repository for every task, so that agents never write into each other's files or
 * into the user's folder. The user gets the result as one commit, or nothing changes at all.
 */

export interface Worktree {
  /** The user's checkout. */
  repo: string;
  /** Where the result goes. */
  target: string;
  /** The commit the copy started from. */
  base: string;
  dir: string;
  branch: string;
}

export interface ChangedFile {
  path: string;
  added: number;
  removed: number;
  /** Git shows no lines for these. */
  binary: boolean;
}

export class GitError extends Error {}

/** `env` lets a command use another index than the one the agent works with. */
function git(cwd: string, args: string[], env: NodeJS.ProcessEnv = {}, input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      // The user's settings must not change what we read.
      ['-c', 'core.quotepath=off', '-c', 'diff.renames=false', '-c', 'color.ui=false', ...args],
      { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', ...env }, maxBuffer: 64 << 20 },
      (err, stdout, stderr) => {
        if (err) reject(new GitError(stderr.trim() || stdout.trim() || err.message));
        else resolve(stdout);
      },
    );
    child.stdin?.end(input);
  });
}
const line = async (cwd: string, ...args: string[]) => (await git(cwd, args)).trim();
const lines = (text: string) => text.split('\n').filter(Boolean);
const succeeds = (promise: Promise<unknown>) => promise.then(() => true, () => false);

/** Null outside of git and for a detached HEAD. */
export const currentBranch = (folder: string): Promise<string | null> =>
  line(folder, 'symbolic-ref', '--short', 'HEAD').catch(() => null);

export async function findRepo(folder: string): Promise<{ root: string; branch: string } | null> {
  try {
    const root = await line(folder, 'rev-parse', '--show-toplevel');
    await line(root, 'rev-parse', '--verify', 'HEAD^{commit}');
    // Of a detached HEAD there is nothing to merge into.
    return { root, branch: await line(root, 'symbolic-ref', '--short', 'HEAD') };
  } catch {
    return null;
  }
}

const slug = (text: string) =>
  text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');

export async function createWorktree(home: string, folder: string, id: string, title: string): Promise<Worktree> {
  const found = await findRepo(folder);
  if (!found) throw new GitError('Tasks need a git repository with at least one commit, on a branch.');
  const { root: repo, branch: target } = found;
  const name = [id, slug(title)].filter(Boolean).join('-');
  const key = createHash('sha256').update(repo).digest('hex').slice(0, 6);
  const dir = path.join(home, 'worktrees', `${path.basename(repo)}-${key}`, name);
  const branch = `vibeness/${name}`;
  const base = await line(repo, 'rev-parse', 'HEAD');
  mkdirSync(path.dirname(dir), { recursive: true });
  await git(repo, ['worktree', 'add', '-q', '-b', branch, dir, base]);
  return { repo, target, base, dir, branch };
}

/** Where finished and dropped work stays, in case somebody wants it back. */
const keptRef = (w: Worktree) => `refs/vibeness/${w.branch.slice('vibeness/'.length)}`;

/** Everything in the copy as a tree, committed or not, without touching the agent's own index. */
async function snapshot(w: Worktree): Promise<string> {
  const temp = mkdtempSync(path.join(tmpdir(), 'vibeness-index-'));
  try {
    const env = { GIT_INDEX_FILE: path.join(temp, 'index') };
    await git(w.dir, ['read-tree', 'HEAD'], env);
    await git(w.dir, ['add', '-A', '.'], env);
    return (await git(w.dir, ['write-tree'], env)).trim();
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** The commit that the copy and the target last had in common; moves when the agent merges the target. */
const forkPoint = (w: Worktree) => line(w.dir, 'merge-base', 'HEAD', `refs/heads/${w.target}`);

export async function changedFiles(w: Worktree): Promise<ChangedFile[]> {
  const out = await git(w.dir, ['diff-tree', '-r', '--numstat', '-z', await forkPoint(w), await snapshot(w)]);
  return out.split('\0').filter(Boolean).map((entry) => {
    const [added, removed, ...file] = entry.split('\t');
    return { path: file.join('\t'), added: Number(added) || 0, removed: Number(removed) || 0, binary: added === '-' };
  });
}

export async function diffOf(w: Worktree, file?: string): Promise<string> {
  const pathspec = file === undefined ? [] : ['--', `:(literal)${file}`];
  return git(w.dir, ['diff-tree', '-r', '-p', await forkPoint(w), await snapshot(w), ...pathspec]);
}

export type MergeCheck =
  | { state: 'clean'; tree: string; onto: string }
  | { state: 'empty' }
  /** The target changed the same lines in the meantime. */
  | { state: 'conflict'; files: string[] }
  /** The user has uncommitted changes in files that the result changes, too. */
  | { state: 'dirty'; files: string[] };

/** What would happen on accepting. Changes nothing. */
export async function checkMerge(w: Worktree): Promise<MergeCheck> {
  const onto = await line(w.repo, 'rev-parse', `refs/heads/${w.target}`);
  const result = await commitOf(w, 'Result of a task');
  const { tree, conflicts } = await mergeTrees(w, onto, result);
  const unresolved = conflicts.length > 0 ? conflicts : await filesWithMarkers(w, onto, tree);
  if (unresolved.length > 0) return { state: 'conflict', files: unresolved };
  if (tree === (await line(w.repo, 'rev-parse', `${onto}^{tree}`))) return { state: 'empty' };

  if (await isCheckedOut(w)) {
    const changed = new Set((await git(w.repo, ['diff-tree', '-r', '--name-only', '-z', onto, tree])).split('\0').filter(Boolean));
    const status = (await git(w.repo, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'])).split('\0');
    const dirty = status.filter(Boolean).map((entry) => entry.slice(3)).filter((file) => changed.has(file));
    if (dirty.length > 0) return { state: 'dirty', files: dirty };
  }
  return { state: 'clean', tree, onto };
}

async function mergeTrees(w: Worktree, onto: string, result: string): Promise<{ tree: string; conflicts: string[] }> {
  try {
    const tree = await git(w.repo, ['merge-tree', '--write-tree', '--name-only', '--no-messages', onto, result]);
    return { tree: tree.trim(), conflicts: [] };
  } catch (err) {
    // Code 1 with a tree and the files in the output means conflicts; anything else is a real error.
    const [tree, ...files] = lines((err as Error).message);
    if (/^[0-9a-f]{40,64}$/.test(tree ?? '')) return { tree, conflicts: [...new Set(files)] };
    throw err;
  }
}

/** Files that the task changes and that still have the marks of a conflict. */
async function filesWithMarkers(w: Worktree, onto: string, tree: string): Promise<string[]> {
  const changed = (await git(w.repo, ['diff-tree', '-r', '--name-only', '--diff-filter=d', '-z', onto, tree])).split('\0').filter(Boolean);
  if (changed.length === 0) return [];
  // Both marks, as git writes them: a line of seven signs alone may be the underline of a heading.
  const find = async (mark: string) =>
    git(w.repo, ['grep', '-l', '-z', '-I', '-E', `^${mark} [0-9a-f]{40}`, tree, '--', ...changed.map((f) => `:(literal)${f}`)]).then(
      (out) => out.split('\0').filter(Boolean).map((f) => f.slice(tree.length + 1)),
      () => [], // Code 1: none
    );
  const ends = new Set(await find('>{7}'));
  return (await find('<{7}')).filter((f) => ends.has(f));
}

/**
 * Brings the news of the target into the copy. Conflicts are left in the files with the usual marks, for
 * the agent to solve by editing: a sandboxed agent may not write to the repository itself.
 */
export async function bringTargetIn(w: Worktree): Promise<string[]> {
  const onto = await line(w.repo, 'rev-parse', `refs/heads/${w.target}`);
  const mine = await commitOf(w, 'Before the merge');
  const { tree, conflicts } = await mergeTrees(w, mine, onto);
  const merge = (await git(w.dir, ['commit-tree', tree, '-p', mine, '-p', onto], IDENTITY, `Merge ${w.target}`)).trim();
  await git(w.dir, ['reset', '-q', '--hard', merge]);
  return conflicts;
}

const isCheckedOut = async (w: Worktree) => (await findRepo(w.repo))?.branch === w.target;

/** A commit with everything in the copy. Written directly: the user's commit hooks are for the user. */
async function commitOf(w: Worktree, message: string): Promise<string> {
  const head = await line(w.dir, 'rev-parse', 'HEAD');
  const tree = await snapshot(w);
  if (tree === (await line(w.dir, 'rev-parse', 'HEAD^{tree}'))) return head;
  return (await git(w.dir, ['commit-tree', tree, '-p', head], IDENTITY, message)).trim();
}

/** Only for commits nobody sees. The one the user gets has the user's name. */
const IDENTITY = {
  GIT_AUTHOR_NAME: 'Vibeness',
  GIT_AUTHOR_EMAIL: 'vibeness@localhost',
  GIT_COMMITTER_NAME: 'Vibeness',
  GIT_COMMITTER_EMAIL: 'vibeness@localhost',
};

/** Puts the result on the target as one commit and removes the copy. */
export async function acceptWork(w: Worktree, message: string): Promise<string> {
  const check = await checkMerge(w);
  if (check.state === 'empty') throw new GitError('There is nothing to merge.');
  if (check.state === 'conflict') throw new GitError(`${w.target} has changed the same places: ${check.files.join(', ')}`);
  if (check.state === 'dirty') throw new GitError(`You have uncommitted changes in the same files: ${check.files.join(', ')}`);

  const commit = (await git(w.repo, ['commit-tree', check.tree, '-p', check.onto], {}, message)).trim();
  // Both refuse to do anything when the target has moved since the check.
  if (await isCheckedOut(w)) await git(w.repo, ['-c', 'core.hooksPath=/dev/null', 'merge', '--ff-only', '-q', commit]);
  else await git(w.repo, ['update-ref', '-m', 'vibeness: accept task', `refs/heads/${w.target}`, commit, check.onto]);
  await removeWorktree(w);
  return commit;
}

/** Removes the copy. Its last state stays under `refs/vibeness/`. */
export async function removeWorktree(w: Worktree): Promise<void> {
  if (existsSync(w.dir)) {
    await git(w.repo, ['update-ref', keptRef(w), await commitOf(w, 'Last state of a task')]);
    await git(w.repo, ['worktree', 'remove', '--force', w.dir]);
  }
  await succeeds(git(w.repo, ['worktree', 'prune']));
  await succeeds(git(w.repo, ['branch', '-q', '-D', w.branch]));
}
