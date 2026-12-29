import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const MARK = '__vibeness_path__';

/** The PATH of a terminal: asks the shell of the user, as it would start in a new window. */
export function readShellPath(shell: string): string | null {
  const { stdout } = spawnSync(shell, ['-ilc', `printf '${MARK}%s${MARK}' "$PATH"`], {
    encoding: 'utf8',
    // A shell that waits for something must not keep the window from opening.
    timeout: 2_500,
    // Shells for people do not mind the usual signal.
    killSignal: 'SIGKILL',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  // Other programs in the settings of the shell may print, too.
  return stdout?.split(MARK)[1]?.trim() || null;
}

/** Started from Finder, a program gets neither the PATH of the user nor a language: no agents, and `?` for Cyrillic. */
export function likeInTerminal(env: NodeJS.ProcessEnv): void {
  if (process.platform === 'win32') return;
  const lists = [readShellPath(env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash')), env.PATH];
  env.PATH = [...new Set(lists.flatMap((list) => (list ?? '').split(path.delimiter)).filter(Boolean))].join(path.delimiter);
  if (!env.LC_ALL && !env.LC_CTYPE && !env.LANG) env.LANG = 'en_US.UTF-8';
}

export const isFree = (port: number) =>
  new Promise<boolean>((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false)).listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });

/** The same at every start: what a window keeps for itself, such as drafts, belongs to the address with the port. */
export async function keptPort(home: string): Promise<number> {
  const file = path.join(home, 'port');
  const known = existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0;
  if (Number.isInteger(known) && known > 1023 && known < 65536 && (await isFree(known))) return known;
  for (;;) {
    // Below those that systems hand out by themselves.
    const port = 21_000 + Math.floor(Math.random() * 9_000);
    if (!(await isFree(port))) continue;
    // Somebody else has the known one now, but perhaps not the next time.
    if (!known) {
      mkdirSync(home, { recursive: true });
      writeFileSync(file, String(port));
    }
    return port;
  }
}
