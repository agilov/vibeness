/**
 * `vibeness-next --release <folder> [--home <folder>] [--port <n>] [--agent "<command>"] [--for-window] [--unsigned]`
 *
 * `--for-window`: started by the shell of the desktop. Ends with it, and does for itself what a terminal does.
 * `--unsigned`: also runs releases that nobody has signed, for development.
 */
import os from 'node:os';
import path from 'node:path';
import { keptPort, likeInTerminal } from '../platform/packaged.ts';
import { Program } from './program.ts';

/** The public key of whoever makes releases. The build of the application puts it in; without one, no other release runs. */
declare const RELEASE_KEY: string | undefined;

const option = (name: string) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
};
const release = option('release');
const agent = option('agent')?.split(' ');
const forWindow = process.argv.includes('--for-window');
if (!release) {
  console.error('Usage: vibeness-next --release <folder> [--agent "<command>"] [--home <folder>] [--port <n>] [--for-window] [--unsigned]');
  process.exit(1);
}
if (forWindow) likeInTerminal(process.env);
const home = path.resolve(option('home') ?? process.env.VIBENESS_NEXT_HOME ?? path.join(os.homedir(), '.vibeness-next'));
const program = new Program({
  release: path.resolve(release),
  home,
  port: Number(option('port') ?? (forWindow ? await keptPort(home) : 1520)),
  agent: agent && { command: agent[0]!, args: agent.slice(1) },
  token: process.env.VIBENESS_NEXT_TOKEN,
  key: typeof RELEASE_KEY === 'string' ? RELEASE_KEY : undefined,
  unsigned: process.argv.includes('--unsigned'),
  log: (text) => console.error(`[program] ${text}`),
});
// Agents inherit the environment, and this key is not for them.
delete process.env.VIBENESS_NEXT_TOKEN;

let ending = false;
const end = () => {
  if (ending) return;
  ending = true;
  void program.stop().then(() => process.exit(0));
};
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, end);
// The shell holds the other end. The system closes it also for one that has crashed, and nobody is left behind.
if (forWindow) process.stdin.once('end', end).resume();

try {
  await program.start();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
console.log(`${program.url}/#${program.token}`);
