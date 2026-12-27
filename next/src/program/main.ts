/** `vibeness-next --release <folder> [--home <folder>] [--port <n>] [--agent "<command>"]` */
import os from 'node:os';
import path from 'node:path';
import { Program } from './program.ts';

const option = (name: string) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
};
const release = option('release');
const agent = option('agent')?.split(' ');
if (!release) {
  console.error('Usage: vibeness-next --release <folder> [--agent "<command>"] [--home <folder>] [--port <n>]');
  process.exit(1);
}
const program = new Program({
  release: path.resolve(release),
  home: path.resolve(option('home') ?? path.join(os.homedir(), '.vibeness-next')),
  port: Number(option('port') ?? 1520),
  agent: agent && { command: agent[0]!, args: agent.slice(1) },
  token: process.env.VIBENESS_NEXT_TOKEN,
  log: (text) => console.error(`[program] ${text}`),
});
// Agents inherit the environment, and this key is not for them.
delete process.env.VIBENESS_NEXT_TOKEN;
await program.start();
console.log(`${program.url}/#${program.token}`);
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => void program.stop().then(() => process.exit(0)));
