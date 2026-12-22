import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SCENARIOS, type ScenarioName } from './scenarios.ts';
import { createWorld, World } from './world.ts';

let world: World | undefined;
afterEach(() => world?.destroy());

describe('World', () => {
  test.each(Object.keys(SCENARIOS) as ScenarioName[])('builds "%s"', (scenario) => {
    world = createWorld({ scenario });
    expect(world.git(world.workspace, 'status', '--porcelain')).toBe('');
  });

  test('inherits nothing from the real environment', () => {
    process.env.ANTHROPIC_API_KEY = 'real-secret';
    world = createWorld({ scenario: 'first-run' });
    delete process.env.ANTHROPIC_API_KEY;
    expect(world.env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(world.env.HOME!.startsWith(world.dir)).toBe(true);
  });

  test('installs and signs in with the commands Vibeness shows', () => {
    world = createWorld({ scenario: 'first-run' });
    expect(world.getHarness('claude')).toBe('missing');
    world.run('sh', '-c', 'curl -fsSL https://claude.ai/install.sh | sh');
    expect(world.getHarness('claude')).toBe('signed-out');
    world.run('claude', 'auth', 'login');
    expect(world.getHarness('claude')).toBe('ready');
  });

  test('blocks the network and unknown packages', () => {
    world = createWorld({ scenario: 'first-run' });
    expect(() => world!.run('curl', 'https://example.com')).toThrow('network is disabled');
    expect(() => world!.run('npm', 'install', '-g', 'left-pad')).toThrow('network is disabled');
  });

  test('keeps the fakes first in a login shell, as in the app terminal', () => {
    world = createWorld({ scenario: 'ready' });
    for (const command of ['curl', 'npm', 'claude']) {
      expect(world.run('/bin/sh', '-lc', `command -v ${command}`).trim()).toBe(
        path.join(world.dir, 'bin', command),
      );
    }
  });

  test('refuses to wipe a directory it did not create', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'not-a-world-'));
    const precious = path.join(dir, 'precious.txt');
    writeFileSync(precious, 'keep me');
    expect(() => createWorld({ dir })).toThrow('refusing to wipe');
    expect(existsSync(precious)).toBe(true);
  });
});
