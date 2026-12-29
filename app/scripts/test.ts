/**
 * Runs every suite in a process of its own, some at a time: `bun run test [<suite>…]`. In one process, their builds
 * get in each other's way.
 */
import { cpus } from 'node:os';
import path from 'node:path';

const folder = path.join(import.meta.dir, '../test');
const wanted = process.argv.slice(2);
const suites = [...new Bun.Glob('*.test.ts').scanSync(folder)].map((name) => name.replace('.test.ts', '')).filter((name) => wanted.length === 0 || wanted.includes(name)).sort();
let failed = 0;
const next = async (): Promise<void> => {
  const name = suites.shift();
  if (!name) return;
  const child = Bun.spawn([process.execPath, 'test', path.join(folder, `${name}.test.ts`)], { stdout: 'pipe', stderr: 'pipe' });
  const [out, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  const count = /^ *(\d+) pass$/m.exec(errors)?.[1] ?? 0;
  console.log(`${code === 0 ? 'ok  ' : 'FAIL'} ${name} (${count})`);
  if (code !== 0) {
    failed++;
    console.log(`${out}${errors}`.replace(/^/gm, '    '));
  }
  return next();
};
await Promise.all(Array.from({ length: Math.max(2, Math.min(6, Math.floor(cpus().length / 2))) }, next));
process.exit(failed > 0 ? 1 : 0);
