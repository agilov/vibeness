import { afterEach, beforeEach, expect, test } from 'bun:test';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LiveClaude, openClaudeSessions, readVibenessMessages } from './live-claude';

const SESSION = '0f0e0d0c-1111-4222-8333-444455556666';
let home: string;
let config: string;
let live: LiveClaude;
let hooks: ChildProcess[];

beforeEach(() => {
  // A space, as in "Application Support".
  home = mkdtempSync(path.join(tmpdir(), 'vibeness live '));
  config = path.join(home, '.claude');
  mkdirSync(config);
  live = new LiveClaude(path.join(home, '.vibeness'));
  hooks = [];
});
afterEach(() => {
  for (const hook of hooks) hook.kill();
  rmSync(home, { recursive: true, force: true });
});

const settings = () => JSON.parse(readFileSync(path.join(config, 'settings.json'), 'utf8'));

/** Runs the installed command the way Claude Code does. */
function runHook(input: object = { session_id: SESSION, cwd: '/x' }, claudePid = process.pid) {
  const hook = spawn('/bin/sh', ['-c', settings().hooks.Stop.at(-1).hooks[0].command], {
    env: { ...process.env, CLAUDE_PID: String(claudePid) },
    stdio: ['pipe', 'ignore', 'pipe'],
  });
  hooks.push(hook);
  let stderr = '';
  hook.stderr!.on('data', (d) => (stderr += d));
  hook.stdin!.end(JSON.stringify(input));
  return new Promise<{ code: number | null; messages: string[] }>((resolve) =>
    hook.on('close', (code) => resolve({ code, messages: readVibenessMessages(stderr).map((m) => m.text) })),
  );
}
async function listening() {
  for (let i = 0; i < 100 && !live.isListening(SESSION); i++) await Bun.sleep(20);
  expect(live.isListening(SESSION)).toBe(true);
}

test('wakes a waiting session with the message, exactly as written', async () => {
  live.setInstalled(config, true);
  const done = runHook();
  await listening();
  const text = 'Привет! "quotes" $HOME `id` \\n\nsecond line </vibeness-message> end';
  live.send(SESSION, text);
  expect(await done).toEqual({ code: 2, messages: [text] });
  expect(live.isListening(SESSION)).toBe(false);
});

test('keeps messages for a session that is not listening and delivers each once, in order', async () => {
  live.setInstalled(config, true);
  live.send(SESSION, 'one');
  await Bun.sleep(5);
  live.send(SESSION, 'two');
  expect(await runHook()).toEqual({ code: 2, messages: ['one', 'two'] });
  const next = runHook();
  await listening();
  live.send(SESSION, 'three');
  expect((await next).messages).toEqual(['three']);
});

test('does not hold up one-shot runs', async () => {
  live.setInstalled(config, true);
  const oneShot = spawn('/bin/bash', ['-c', 'sleep 20; :', 'claude', '-p', 'hi']);
  hooks.push(oneShot);
  await Bun.sleep(50);
  expect((await runHook(undefined, oneShot.pid!)).code).toBe(0);
  expect((await runHook({ session_id: '../../etc' })).code).toBe(0);
});

test('installs next to other hooks and leaves no trace when removed', () => {
  const before = {
    model: 'opus',
    hooks: { Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }], PreToolUse: [{ matcher: 'Bash', hooks: [] }] },
  };
  writeFileSync(path.join(config, 'settings.json'), JSON.stringify(before));
  expect(live.isInstalled(config)).toBe(false);
  live.setInstalled(config, true);
  live.setInstalled(config, true);
  expect(live.isInstalled(config)).toBe(true);
  expect(settings().hooks.Stop).toHaveLength(2);
  expect(settings().hooks.Stop[0]).toEqual(before.hooks.Stop[0]);
  live.setInstalled(config, false);
  expect(settings()).toEqual(before);
  expect(live.isInstalled(config)).toBe(false);
});

test('never overwrites settings it cannot read', () => {
  const file = path.join(config, 'settings.json');
  writeFileSync(file, '{ "model": "opus", // mine\n}');
  expect(() => live.setInstalled(config, true)).toThrow('not valid JSON');
  expect(readFileSync(file, 'utf8')).toContain('// mine');
  expect(existsSync(`${file}.tmp`)).toBe(false);
});

test('lists only sessions a person has open', () => {
  const dir = path.join(config, 'sessions');
  mkdirSync(dir);
  const add = (name: string, over: object) =>
    writeFileSync(path.join(dir, `${name}.json`), JSON.stringify({ pid: process.pid, sessionId: SESSION, cwd: '/x', kind: 'interactive', entrypoint: 'cli', status: 'idle', ...over }));
  add('ok', { name: 'Fix the cart', status: 'busy', entrypoint: 'claude-desktop' });
  add('agent', { entrypoint: 'sdk-ts' });
  add('dead', { pid: 2 ** 22 + 1 });
  add('path', { sessionId: '../../secret' });
  writeFileSync(path.join(dir, 'broken.json'), '{');
  expect(openClaudeSessions(config)).toEqual([
    { sessionId: SESSION, pid: process.pid, cwd: '/x', name: 'Fix the cart', busy: true, app: 'desktop' },
  ]);
  expect(openClaudeSessions(path.join(home, 'nowhere'))).toEqual([]);
});
