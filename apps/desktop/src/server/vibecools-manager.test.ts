import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createWorld, type World } from '@vibeness/testkit';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { VibecoolsManager } from './vibecools-manager.ts';

let world: World;
beforeEach(() => {
  world = createWorld({ scenario: 'first-run' });
});
afterEach(() => world.destroy());

const manager = () =>
  new VibecoolsManager(world.workspace, { homeDir: world.vibenessHome, globalToolsDir: path.join(world.vibenessHome, 'tools') });

test('lists project and global tools, but not Web DevTools ones', () => {
  world.writeWorkspaceFile('.vibeness/tools/a.tool.tsx', '');
  world.writeHomeFile('.vibeness/tools/b.tool.tsx', '');
  world.writeWorkspaceFile('.vibeness/web-devtools/shared/c.tool.tsx', '');
  expect(manager().listTools().map((t) => t.id).sort()).toEqual(['global:b', 'project:a']);
});

test('deletes a tool with its server file, by exact id only', () => {
  const client = world.writeWorkspaceFile('.vibeness/tools/a.tool.tsx', '');
  const server = world.writeWorkspaceFile('.vibeness/tools/a.server.ts', '');
  const other = world.writeHomeFile('.vibeness/tools/a.tool.tsx', '');
  const tools = manager();
  expect(tools.deleteTool('a')).toBe(false);
  expect(tools.deleteTool('../../package.json')).toBe(false);
  expect(tools.deleteTool('project:a')).toBe(true);
  expect([client, server, other].map((f) => existsSync(f))).toEqual([false, false, true]);
});

test('trusts project tools only after the workspace is trusted', () => {
  world.writeWorkspaceFile('.vibeness/tools/a.tool.tsx', '');
  expect(manager().listTools()[0].trusted).toBe(false);
  manager().trustWorkspace();
  expect(manager().listTools()[0].trusted).toBe(true);
});
