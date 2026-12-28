import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';

/** `stdout` and `code` for commands that say something with them. */
export class GitError extends Error {
  constructor(message: string, readonly code: unknown, readonly stdout: string) {
    super(message);
  }
}

/** They would lead git to another repository, when Vibeness itself was started from a hook. */
const ELSEWHERE = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX', 'GIT_NAMESPACE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES'];

/** What the user has set must not change what we read, and hooks of the user are for the user. */
const CONFIG = ['core.quotepath=off', 'diff.renames=false', 'color.ui=false', 'core.hooksPath=/dev/null', 'gc.auto=0', 'maintenance.auto=false'];

export interface GitOptions {
  /** Such as another index than the one the agent works with. */
  env?: NodeJS.ProcessEnv;
  input?: string;
  config?: string[];
}

/** Never through a shell. A name that may look like an option goes behind `--` or into a full `refs/…`. */
export function git(cwd: string, args: string[], { env = {}, input, config = [] }: GitOptions = {}): Promise<string> {
  if (!existsSync(cwd)) return Promise.reject(new Error(`The folder ${cwd} is gone`));
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !ELSEWHERE.includes(name)));
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      [...[...CONFIG, ...config].flatMap((setting) => ['-c', setting]), ...args],
      { cwd, env: { ...clean, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', ...env }, maxBuffer: 256 << 20 },
      (error, stdout, stderr) => (error ? reject(new GitError(stderr.trim() || stdout.trim() || error.message, error.code, stdout)) : resolve(stdout)),
    );
    // It may end before it has read everything.
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}

export const line = async (cwd: string, args: string[], options?: GitOptions) => (await git(cwd, args, options)).replace(/\n$/, '');
/** Of commands with `-z`. */
export const list = (text: string) => text.split('\0').filter(Boolean);

/** For commands that say no with 1. Any other end is an error. */
export const says = (cwd: string, args: string[]): Promise<boolean> =>
  git(cwd, args).then(
    () => true,
    (error) => {
      if (error instanceof GitError && error.code === 1) return false;
      throw error;
    },
  );

/** Null when there is no such commit. */
export const commitAt = (cwd: string, name: string): Promise<string | null> =>
  line(cwd, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`]).catch((error) => {
    if (error instanceof GitError) return null;
    throw error;
  });

export interface Repo {
  root: string;
  branch: string;
}

/** Null outside of git, before the first commit, and for a detached HEAD: there is nothing to merge into. */
export async function findRepo(folder: string): Promise<Repo | null> {
  try {
    const root = await line(folder, ['rev-parse', '--show-toplevel']);
    // Not the short name: beside a tag called main, that of the branch is heads/main.
    const head = await line(root, ['symbolic-ref', 'HEAD']);
    if (!head.startsWith('refs/heads/') || !(await commitAt(root, 'HEAD'))) return null;
    return { root, branch: head.slice('refs/heads/'.length) };
  } catch {
    return null;
  }
}
