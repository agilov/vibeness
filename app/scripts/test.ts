/**
 * Runs every suite in a process of its own, some at a time: `bun run test [<suite>…]`. In one process, their builds
 * get in each other's way.
 *
 * Bun 1.3 now and then never comes back from a program it has started and waits for (seen in `hosts`, at 100 %). So a suite that takes far too
 * long is ended and tried once more, and it is told.
 */
import { cpus } from 'node:os';
import path from 'node:path';

const folder = path.join(import.meta.dir, '../test');
const wanted = process.argv.slice(2);
const suites = [...new Bun.Glob('*.test.ts').scanSync(folder)].map((name) => name.replace('.test.ts', '')).filter((name) => wanted.length === 0 || wanted.includes(name)).sort();
const LONGEST_MS = 5 * 60_000;
/** Each has its own second try: one that never came back says nothing about whether it works. */
const late = new Set<string>();
const tried = new Set<string>();
let failed = 0;
const next = async (): Promise<void> => {
  const name = suites.shift();
  if (!name) return;
  let isLate = false;
  const child = Bun.spawn([process.execPath, 'test', '--timeout', '20000', path.join(folder, `${name}.test.ts`)], { stdout: 'pipe', stderr: 'pipe' });
  const timer = setTimeout(() => ((isLate = true), child.kill('SIGKILL')), LONGEST_MS);
  const [out, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  clearTimeout(timer);
  if (isLate && !late.has(name)) {
    console.log(`LATE ${name}: ended after ${LONGEST_MS / 60_000} minutes, and tried again`);
    late.add(name);
    suites.push(name);
    return next();
  }
  const count = /^ *(\d+) pass$/m.exec(errors)?.[1] ?? 0;
  // The machines of CI are slow and shared. What fails there twice is broken, and what fails once is told, with why.
  if (code !== 0 && process.env.CI && !tried.has(name)) {
    console.log(`AGAIN ${name}: failed once\n${`${out}${errors}`.replace(/^/gm, '    ')}`);
    tried.add(name);
    suites.push(name);
    return next();
  }
  console.log(`${code === 0 ? 'ok  ' : 'FAIL'} ${name} (${count})`);
  if (code !== 0) {
    failed++;
    console.log(`${out}${errors}`.replace(/^/gm, '    '));
  }
  return next();
};
await Promise.all(Array.from({ length: Math.max(2, Math.min(6, Math.floor(cpus().length / 2))) }, next));
process.exit(failed > 0 ? 1 : 0);
