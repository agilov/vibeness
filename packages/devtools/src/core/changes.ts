import { execFile } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TurnChanges } from './types.ts';

/**
 * What changed in the project during an answer, and the way back. Git remembers the files before and
 * after as two trees, without a commit and without touching the user's index.
 */

export interface Snapshot {
  root: string;
  tree: string;
}

function git(cwd: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['-c', 'core.quotepath=off', '-c', 'color.ui=false', '-c', 'diff.renames=false', ...args],
      { cwd, encoding: 'buffer', maxBuffer: 64 << 20, timeout: 20_000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', ...env } },
      (err, stdout, stderr) => (err ? reject(Object.assign(new Error(stderr.toString().trim() || err.message), { code: err.code })) : resolve(stdout)),
    );
  });
}
const text = async (cwd: string, args: string[], env?: NodeJS.ProcessEnv) => (await git(cwd, args, env)).toString().trim();

/** `null` where there is no git repository: then there is simply nothing to undo. */
export async function takeSnapshot(cwd: string): Promise<Snapshot | null> {
  const temp = mkdtempSync(path.join(tmpdir(), 'vibeness-changes-'));
  try {
    const root = await text(cwd, ['rev-parse', '--show-toplevel']);
    // Starting from the real index, git reads only files that are not the same as there.
    const index = path.resolve(root, await text(root, ['rev-parse', '--git-path', 'index']));
    const env = { GIT_INDEX_FILE: path.join(temp, 'index') };
    if (existsSync(index)) copyFileSync(index, env.GIT_INDEX_FILE);
    await git(root, ['add', '-A', '.'], env);
    return { root, tree: await text(root, ['write-tree'], env) };
  } catch {
    return null;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export async function compare(before: Snapshot | null, after: Snapshot | null): Promise<TurnChanges | undefined> {
  if (!before || !after || before.root !== after.root || before.tree === after.tree) return undefined;
  const out = (await git(after.root, ['diff-tree', '-r', '--numstat', '-z', before.tree, after.tree])).toString();
  const files = out.split('\0').filter(Boolean).map((entry) => {
    const [added, removed, ...name] = entry.split('\t');
    return { path: name.join('\t'), added: Number(added) || 0, removed: Number(removed) || 0, binary: added === '-' };
  });
  return files.length > 0 ? { root: after.root, before: before.tree, after: after.tree, files, undone: false } : undefined;
}

const TREE = /^[0-9a-f]{40,64}$/;
const check = (c: TurnChanges) => {
  if (!TREE.test(c.before) || !TREE.test(c.after)) throw new Error('These changes cannot be read any more.');
};

export async function diffOf(changes: TurnChanges, file: string): Promise<string> {
  check(changes);
  return text(changes.root, ['diff-tree', '-r', '-p', changes.before, changes.after, '--', `:(literal)${file}`]);
}

interface Version {
  mode: string;
  content: Buffer;
}

async function versionIn(root: string, tree: string, file: string): Promise<Version | null> {
  const entry = await text(root, ['ls-tree', '-z', tree, '--', file]);
  if (!entry) return null;
  // `--filters` gives the file as git would check it out, e.g. with the line ends of this system.
  return { mode: entry.split(' ')[0], content: await git(root, ['cat-file', '--filters', `${tree}:${file}`]) };
}

/**
 * Takes the changes back, or brings them back after that. What somebody has changed in the same files
 * since stays. If both are in the same place, nothing is touched at all.
 */
export async function toggleChanges(changes: TurnChanges): Promise<TurnChanges> {
  check(changes);
  const { root } = changes;
  const [from, to] = changes.undone ? [changes.before, changes.after] : [changes.after, changes.before];
  const steps: Array<() => void> = [];
  const blocked: string[] = [];
  const temp = mkdtempSync(path.join(tmpdir(), 'vibeness-undo-'));
  try {
    for (const { path: file } of changes.files) {
      const full = path.join(root, file);
      const [old, next] = [await versionIn(root, from, file), await versionIn(root, to, file)];
      const now = existsSync(full) ? readFileSync(full) : null;
      const same = (a: Buffer | null | undefined, b: Buffer | null | undefined) => (a && b ? a.equals(b) : !a && !b);
      if (same(now, next?.content)) continue;
      let content = next?.content ?? null;
      if ([old?.mode, next?.mode].some((mode) => mode === '120000' || mode === '160000')) {
        blocked.push(file); // Links and submodules are not files to write.
        continue;
      }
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
  if (blocked.length > 0) {
    throw new Error(`Nothing was changed: these files have been changed in the same places since: ${blocked.join(', ')}`);
  }
  for (const step of steps) step();
  return { ...changes, undone: !changes.undone };
}

async function merge(temp: string, now: Buffer, old: Buffer, next: Buffer): Promise<Buffer | null> {
  const names = ['now', 'old', 'next'].map((n) => path.join(temp, n));
  [now, old, next].forEach((content, i) => writeFileSync(names[i], content));
  // Fails with the number of conflicts, and for binary files.
  return git(temp, ['merge-file', '-p', ...names]).catch(() => null);
}
