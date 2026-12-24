import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { removeLiveHook } from './remove-live-hook';

let root: string;
let home: string;
let script: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "vibeness it's "));
  home = path.join(root, '.vibeness');
  script = path.join(home, 'live/claude-hook.sh');
  mkdirSync(path.dirname(script), { recursive: true });
  writeFileSync(script, 'waits');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ours = () => ({
  type: 'command', command: `exec /bin/bash '${script.replaceAll("'", `'\\''`)}'`, asyncRewake: true, timeout: 604_800,
});
const mine = { type: 'command', command: '/bin/bash ~/dotfiles/claude-hook.sh' };
function config(name: string, settings: unknown, mode = 0o600) {
  const dir = path.join(root, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'settings.json'), typeof settings === 'string' ? settings : JSON.stringify(settings), { mode });
  return dir;
}
const read = (dir: string) => JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8'));

test('takes out exactly our hook, in every profile', () => {
  const one = config('one', {
    model: 'opus',
    hooks: {
      Stop: [{ hooks: [mine] }, { hooks: [ours()] }],
      SessionStart: [{ matcher: 'startup', hooks: [ours(), mine] }],
      UserPromptSubmit: [{ hooks: [ours()] }],
    },
  });
  const two = config('two', { hooks: { Stop: [{ hooks: [ours()] }] }, theme: 'dark' });
  removeLiveHook(home, [one, two, path.join(root, 'none')]);
  expect(read(one)).toEqual({
    model: 'opus',
    hooks: { Stop: [{ hooks: [mine] }], SessionStart: [{ matcher: 'startup', hooks: [mine] }] },
  });
  expect(read(two)).toEqual({ theme: 'dark' });
  expect(statSync(path.join(one, 'settings.json')).mode & 0o777).toBe(0o600);
  // Open sessions still call it.
  expect(readFileSync(script, 'utf8')).toContain('exit 0');
});

test('does it once, and leaves files alone that have no hook of ours', () => {
  const text = '{ "hooks": {"Stop": [{"hooks": [ {"command":"x"} ]}]} }';
  const dir = config('one', text);
  removeLiveHook(home, [dir]);
  expect(readFileSync(path.join(dir, 'settings.json'), 'utf8')).toBe(text);
  config('one', { hooks: { Stop: [{ hooks: [ours()] }] } });
  removeLiveHook(home, [dir]);
  expect(read(dir).hooks.Stop).toHaveLength(1);
});

test('never writes over settings it cannot read, and tries again later', () => {
  const dir = config('one', '{ broken');
  removeLiveHook(home, [dir]);
  expect(readFileSync(path.join(dir, 'settings.json'), 'utf8')).toBe('{ broken');
  config('one', { hooks: { Stop: [{ hooks: [ours()] }] } });
  removeLiveHook(home, [dir]);
  expect(read(dir)).toEqual({});
});

test('keeps a link to dotfiles', () => {
  const real = config('dotfiles', { hooks: { Stop: [{ hooks: [ours()] }] } });
  mkdirSync(path.join(root, 'claude'));
  symlinkSync(path.join(real, 'settings.json'), path.join(root, 'claude/settings.json'));
  removeLiveHook(home, [path.join(root, 'claude')]);
  expect(read(real)).toEqual({});
});
