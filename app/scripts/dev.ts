/**
 * Runs the prototype: `bun run dev [--port <n>] [--agent "<command>"]`. A change in the code becomes a new release,
 * and the core is changed under the running window and agents. Everything it writes is in `dist/dev`.
 */
import { rmSync, watch } from 'node:fs';
import path from 'node:path';
import { Program } from '../src/program/program.ts';

const ROOT = path.join(import.meta.dir, '..');
const DEV = path.join(ROOT, 'dist', 'dev');
const option = (name: string) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : undefined);
const [command = '', ...args] = (option('agent') ?? `node ${path.join(ROOT, 'test/fake-agent.mjs')}`).split(' ');

let count = 0;
/** In its own process: this one would keep the modules it has read before. */
async function build(): Promise<string | null> {
  const out = path.join(DEV, 'releases', `${Date.now()}`);
  const child = Bun.spawn(['bun', path.join(ROOT, 'scripts/release.ts'), '--out', out, '--version', `dev-${++count}`], { stdout: 'ignore', stderr: 'inherit' });
  return (await child.exited) === 0 ? out : null;
}

rmSync(path.join(DEV, 'releases'), { recursive: true, force: true });
const release = await build();
if (!release) process.exit(1);
const program = new Program({
  release,
  home: path.join(DEV, 'home'),
  port: Number(option('port') ?? 1520),
  agent: { command, args },
  token: 'dev',
  unsigned: true,
  log: (text) => console.error(`[program] ${text}`),
});
await program.start();
console.log(`${program.url}/#${program.token}`);

let timer: ReturnType<typeof setTimeout> | undefined;
let current = release;
let turn = Promise.resolve();
const changed = () => {
  clearTimeout(timer);
  timer = setTimeout(() => {
    turn = turn.then(async () => {
      const next = await build();
      if (!next || !(await program.use(next))) return;
      rmSync(current, { recursive: true, force: true });
      current = next;
      console.log(`Changed to dev-${count}`);
    });
  }, 100);
};
for (const folder of ['src', 'features']) watch(path.join(ROOT, folder), { recursive: true }, changed);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void program.stop().then(() => process.exit(0)));
