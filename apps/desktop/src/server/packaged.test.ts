import { expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { joinPaths, readShellPath } from './packaged';

test('finds the PATH of the terminal behind whatever the shell prints', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'vibeness-shell-'));
  try {
    writeFileSync(path.join(home, '.bash_profile'), 'echo Welcome back!\nexport PATH="$HOME/my tools:$PATH"\n');
    const found = readShellPath('/bin/bash', { HOME: home, PATH: '/usr/bin:/bin' });
    expect(found?.split(':')).toContain(path.join(home, 'my tools'));
    expect(found).not.toContain('Welcome');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('does not fail or hang on a strange shell', () => {
  expect(readShellPath('/nowhere/shell')).toBeNull();
  const started = Date.now();
  expect(readShellPath('/bin/bash', { HOME: '/', PATH: '/usr/bin:/bin', PROMPT_COMMAND: '', ENV: '' })).toBeTruthy();
  expect(Date.now() - started).toBeLessThan(3_000);
});

test('joins paths', () => {
  expect(joinPaths('/a:/b', null, '/b:/c')).toBe('/a:/b:/c');
});

test('the core ends when its window is gone', async () => {
  const file = path.join(import.meta.dir, 'packaged.ts');
  const core = spawn('bun', ['-e', `import { endWithParent } from ${JSON.stringify(file)}; endWithParent(); setInterval(() => {}, 1000); console.log('up')`], { stdio: ['pipe', 'pipe', 'inherit'] });
  await new Promise((resolve) => core.stdout.once('data', resolve));
  await Bun.sleep(300);
  expect(core.exitCode).toBeNull();
  const ended = new Promise((resolve) => core.once('exit', resolve));
  core.stdin.destroy();
  await ended;
});
