import { execFile } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Changes } from './types.ts';

/**
 * What changed in the project during an answer, and the way back. Git remembers the files before and after as two trees,
 * without a commit and without touching the index of the user.
 */
export interface Snapshot {
  root: string;
  tree: string;
}

/** They would lead git to another repository, when Vibeness itself was started from a hook. */
const ELSEWHERE = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX', 'GIT_NAMESPACE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES'];
/** What the user has set must not change what is read. A repository may name a program to be run as its monitor. */
const CONFIG = ['core.quotepath=off', 'color.ui=false', 'diff.renames=false', 'core.fsmonitor=false', 'core.hooksPath=/dev/null', 'gc.auto=0', 'maintenance.auto=false'];

function git(cwd: string, args: string[], env: NodeJS.ProcessEnv = {}, timeout = 20_000): Promise<Buffer> {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !ELSEWHERE.includes(name)));
  return new Promise((resolve, reject) => {
    execFile('git', [...CONFIG.flatMap((c) => ['-c', c]), ...args], { cwd, encoding: 'buffer', maxBuffer: 64 << 20, timeout, env: { ...clean, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', ...env } }, (error, out, errors) =>
      error ? reject(new Error(errors.toString().trim() || error.message)) : resolve(out),
    );
  });
}
const text = async (cwd: string, args: string[], env?: NodeJS.ProcessEnv) => (await git(cwd, args, env)).toString().trim();

/** Where the repository is, or null: without one there is nothing to undo. */
export const rootOf = (folder: string): Promise<string | null> => text(folder, ['rev-parse', '--show-toplevel']).catch(() => null);

/** Null also where it takes longer than `most` ms, as in a very large repository. */
export async function takeSnapshot(root: string, most: number): Promise<Snapshot | null> {
  const temp = mkdtempSync(path.join(tmpdir(), 'vibeness-changes-'));
  try {
    // Starting from the real index, git reads only files that are not the same as there.
    const index = path.resolve(root, await text(root, ['rev-parse', '--git-path', 'index']));
    const env = { GIT_INDEX_FILE: path.join(temp, 'index') };
    if (existsSync(index)) copyFileSync(index, env.GIT_INDEX_FILE);
    await git(root, ['add', '-A', '.'], env, most);
    return { root, tree: await text(root, ['write-tree'], env) };
  } catch {
    return null;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export async function compare(before: Snapshot | null, after: Snapshot | null): Promise<Changes | null> {
  if (!before || !after || before.root !== after.root || before.tree === after.tree) return null;
  const out = (await git(after.root, ['diff-tree', '-r', '--numstat', '-z', before.tree, after.tree])).toString();
  const files = out.split('\0').filter(Boolean).map((entry) => {
    const [added, removed, ...name] = entry.split('\t');
    return { path: name.join('\t'), added: Number(added) || 0, removed: Number(removed) || 0, binary: added === '-' };
  });
  return files.length > 0 ? { root: after.root, before: before.tree, after: after.tree, files, undone: false } : null;
}

export const diffOf = ({ root, before, after }: Changes, file: string): Promise<string> => text(root, ['diff-tree', '-r', '-p', before, after, '--', `:(literal)${file}`]);

interface Version {
  mode: string;
  content: Buffer;
}
const LINKS = ['120000', '160000'];

async function versionIn(root: string, tree: string, file: string): Promise<Version | null> {
  const entry = await text(root, ['ls-tree', '-z', tree, '--', file]);
  if (!entry) return null;
  const mode = entry.split(' ')[0]!;
  // Links and submodules are not files to read or to write.
  if (LINKS.includes(mode)) return { mode, content: Buffer.alloc(0) };
  // `--filters` gives the file as git would check it out, such as with the line ends of this system.
  return { mode, content: await git(root, ['cat-file', '--filters', `${tree}:${file}`]) };
}

/** Whether something on the way is a link: then a file of that name is somewhere else. */
function leadsAway(root: string, file: string): boolean {
  const parts = file.split('/');
  return parts.some((_, i) => lstatSync(path.join(root, ...parts.slice(0, i + 1)), { throwIfNoEntry: false })?.isSymbolicLink());
}

/**
 * Takes the changes back, or brings them back after that. What somebody has changed in the same files since stays. If both
 * are in the same place, nothing is touched at all.
 */
export async function toggle(changes: Changes): Promise<Changes> {
  const { root, undone } = changes;
  const [from, to] = undone ? [changes.before, changes.after] : [changes.after, changes.before];
  const steps: Array<() => void> = [];
  const blocked: string[] = [];
  const temp = mkdtempSync(path.join(tmpdir(), 'vibeness-undo-'));
  try {
    for (const { path: file } of changes.files) {
      const full = path.join(root, file);
      const [old, next] = [await versionIn(root, from, file), await versionIn(root, to, file)];
      if ([old, next].some((v) => v && LINKS.includes(v.mode)) || leadsAway(root, file)) {
        blocked.push(file);
        continue;
      }
      const now = existsSync(full) ? readFileSync(full) : null;
      const same = (a: Buffer | null | undefined, b: Buffer | null | undefined) => (a && b ? a.equals(b) : !a && !b);
      if (same(now, next?.content)) continue;
      let content = next?.content ?? null;
      if (!same(now, old?.content)) {
        const merged = now && old && next ? await merge(temp, now, old.content, next.content) : null;
        if (!merged) {
          blocked.push(file);
          continue;
        }
        content = merged;
      }
      steps.push(() => {
        if (!content) return rmSync(full, { force: true });
        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, content);
        chmodSync(full, next!.mode === '100755' ? 0o755 : 0o644);
      });
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  if (blocked.length > 0) throw new Error(`Nothing was changed: these files are links, or were changed in the same places since: ${blocked.join(', ')}`);
  for (const step of steps) step();
  return { ...changes, undone: !undone };
}

async function merge(temp: string, now: Buffer, old: Buffer, next: Buffer): Promise<Buffer | null> {
  const names = ['now', 'old', 'next'].map((n) => path.join(temp, n)) as [string, string, string];
  [now, old, next].forEach((content, i) => writeFileSync(names[i]!, content));
  // Fails with the number of conflicts, and for binary files.
  return git(temp, ['merge-file', '-p', ...names]).catch(() => null);
}
