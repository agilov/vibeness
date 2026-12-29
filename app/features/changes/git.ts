import { execFile } from 'node:child_process';

/** They would lead git to another repository, when Vibeness itself was started from a hook. */
const ELSEWHERE = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_PREFIX', 'GIT_NAMESPACE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES'];
/** What the user has set must not change what is read. A repository may name a program to be run as its monitor. */
const CONFIG = ['core.quotepath=off', 'color.ui=false', 'diff.renames=false', 'core.fsmonitor=false', 'core.hooksPath=/dev/null', 'gc.auto=0', 'maintenance.auto=false'];

export interface GitOptions {
  env?: NodeJS.ProcessEnv;
  input?: string;
  config?: string[];
  timeout?: number;
  /** Answers that are no mistake. */
  codes?: number[];
}

/** Never through a shell. Names are taken as they are, also `*.ts`. */
export function git(cwd: string, args: string[], { env = {}, input, config = [], timeout = 20_000, codes = [0] }: GitOptions = {}): Promise<Buffer> {
  if (timeout <= 0) return Promise.reject(new Error('There is no time left'));
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !ELSEWHERE.includes(name)));
  return new Promise((resolve, reject) => {
    const child = execFile('git', [...[...CONFIG, ...config].flatMap((c) => ['-c', c]), ...args], { cwd, encoding: 'buffer', maxBuffer: 256 << 20, timeout, env: { ...clean, GIT_LITERAL_PATHSPECS: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', ...env } }, (error, out, errors) =>
      error && !codes.includes(Number(error.code)) ? reject(new Error(errors.toString().trim() || error.message)) : resolve(out),
    );
    // It may end before it has read everything.
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}
export const text = async (cwd: string, args: string[], options?: GitOptions) => (await git(cwd, args, options)).toString();
/** For commands with `-z`, in both directions. */
export const list = (said: string) => said.split('\0').filter(Boolean);
export const lines = (names: string[]) => names.map((name) => `${name}\0`).join('');
