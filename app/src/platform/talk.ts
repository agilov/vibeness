import { spawn } from 'node:child_process';
import os from 'node:os';

/**
 * For programs that speak JSON in lines: says something, and answers what comes back until `hear` returns anything but undefined. Then
 * the program is ended. Null if it ends before, or takes too long.
 */
export function talkTo<T>(command: string, args: string[], env: Record<string, string | null>, first: object, hear: (message: any, say: (message: object) => void) => T | undefined, { timeoutMs = 10_000, cwd = os.tmpdir() } = {}): Promise<T | null> {
  return new Promise((resolve) => {
    // As in `askProgram`: Vibeness itself may have been started by Claude Code.
    const all = Object.fromEntries(Object.entries({ ...process.env, ...env, CLAUDECODE: null }).filter(([, value]) => value !== null)) as NodeJS.ProcessEnv;
    // Usually in no project, so that nothing of one is read or run.
    const child = spawn(command, args, { env: all, cwd, stdio: ['pipe', 'pipe', 'ignore'] });
    const end = (value: T | null) => {
      clearTimeout(timer);
      child.kill();
      resolve(value);
    };
    const timer = setTimeout(() => end(null), timeoutMs);
    const say = (message: object) => void child.stdin.write(`${JSON.stringify(message)}\n`);
    let rest = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      const lines = (rest + text).split('\n');
      rest = lines.pop()!;
      for (const line of lines) {
        try {
          const found = hear(JSON.parse(line), say);
          if (found !== undefined) return end(found);
        } catch {
          // Not for us, or of another shape than we know.
        }
      }
    });
    child.stdin.on('error', () => {});
    child.on('error', () => end(null));
    child.on('close', () => end(null));
    say(first);
  });
}
