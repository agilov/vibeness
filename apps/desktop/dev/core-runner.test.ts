import { startCore } from '@vibeness/testkit';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildCore, CoreRunner, type CoreState } from './core-runner';

let dir: string;
let runner: CoreRunner;
let busy: string | null;
let states: CoreState['code'][];

/** A core that answers with a word. */
const code = (word: string, extra = '') => `
${extra}
Bun.serve({ port: Number(process.env.VIBENESS_PORT), fetch: (req) => {
  if (req.url.endsWith('/die')) setTimeout(() => process.exit(3), 5);
  return new Response(${JSON.stringify(word)});
} });`;
const write = (text: string) => writeFileSync(path.join(dir, 'core.ts'), text);
const ask = async () => (await fetch((await runner.get()).url)).text();

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'vibeness-runner-'));
  [busy, states] = [null, []];
  write(code('one'));
  runner = new CoreRunner({
    dir: path.join(dir, 'bundles'),
    build: () => buildCore(path.join(dir, 'core.ts')),
    start: (entry) => startCore({ entry, cwd: dir, env: process.env }),
    busy: async () => busy,
    onState: ({ code }) => states.push(code),
    log: () => {},
    pollMs: 20,
  });
});
afterEach(async () => {
  await runner.stop();
  rmSync(dir, { recursive: true, force: true });
});

test('moves to new code, but not for a comment', async () => {
  expect(await ask()).toBe('one');
  const { pid } = (await runner.get()).process;
  write(`// Only a comment\n${code('one')}`);
  await runner.changed();
  write(code('two'));
  await runner.changed();
  expect(await ask()).toBe('two');
  expect((await runner.get()).process.pid).not.toBe(pid);
  expect(runner.state.code).toBe('current');
});

test('waits for agents, and takes the newest code then', async () => {
  await ask();
  busy = 'an agent is working';
  write(code('two'));
  await runner.changed();
  write(code('three'));
  await runner.changed();
  await Bun.sleep(80);
  expect(await ask()).toBe('one');
  expect(runner.state).toEqual({ code: 'waiting', detail: 'an agent is working' });
  busy = null;
  while (states.at(-1) !== 'current') await Bun.sleep(10);
  expect(await ask()).toBe('three');
});

test('can be told not to wait', async () => {
  await ask();
  busy = 'an agent is working';
  write(code('two'));
  await runner.changed();
  await runner.restart();
  expect(await ask()).toBe('two');
});

test('broken code never takes the running core down', async () => {
  await ask();
  write('const half = {');
  await runner.changed();
  expect(runner.state.code).toBe('broken');
  expect(runner.state.detail).toContain('core.ts:1');
  expect(await ask()).toBe('one');

  // Builds, but does not start: back to the last good one.
  write(code('two', "throw new Error('Not today');"));
  await runner.changed();
  expect(runner.state.detail).toContain('Not today');
  expect(await ask()).toBe('one');

  write(code('three'));
  await runner.changed();
  expect(await ask()).toBe('three');
  expect(runner.state.code).toBe('current');
});

test('comes back after a crash', async () => {
  const { url, process: child } = await runner.get();
  await fetch(`${url}/die`);
  await new Promise((resolve) => child.once('exit', resolve));
  await Bun.sleep(20);
  expect(await ask()).toBe('one');
});
