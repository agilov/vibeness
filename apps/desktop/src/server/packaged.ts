import { spawnSync } from 'node:child_process';
import path from 'node:path';

/**
 * Vibeness as an application, started from Finder or a launcher. Such a program does not get the PATH
 * that the user has set up for the terminal, so it would find neither the agents nor Node.
 */
export const IS_PACKAGED = process.env.VIBENESS_PACKAGED === '1';

const MARK = '__vibeness_path__';

/** The PATH of a terminal: asks the user's shell, as it would start in a new window. */
export function readShellPath(shell: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const { stdout } = spawnSync(shell, ['-ilc', `printf '${MARK}%s${MARK}' "$PATH"`], {
    env,
    encoding: 'utf8',
    // A shell that waits for something must not keep the window from opening.
    timeout: 2_500,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  // Other programs in the shell's settings may print, too.
  return stdout?.split(MARK)[1]?.trim() || null;
}

/** Both lists without repetitions; the user's own order comes first. */
export function joinPaths(...lists: Array<string | null | undefined>): string {
  return [...new Set(lists.flatMap((l) => (l ?? '').split(path.delimiter)).filter(Boolean))].join(path.delimiter);
}

/**
 * Ends the core with its window, also when the window crashed and could not say goodbye: the window
 * holds the other end of our standard input, and the system closes it for the dead.
 */
export function endWithParent(): void {
  process.stdin.once('end', () => process.kill(process.pid, 'SIGTERM'));
  process.stdin.resume();
}

if (IS_PACKAGED && process.platform !== 'win32') {
  const shell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
  process.env.PATH = joinPaths(readShellPath(shell), process.env.PATH);
}
