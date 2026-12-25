import { afterEach, beforeEach, expect, test } from 'bun:test';
import { FAKE_AGENT_PATH } from '@vibeness/testkit';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ThreadRegistry } from './thread-registry';

const savedEnv = { ...process.env };
let dir: string;
let open: ThreadRegistry[];
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'vibeness-subagents-'));
  mkdirSync(path.join(dir, 'project'));
  const agent = path.join(dir, 'agent');
  writeFileSync(agent, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_AGENT_PATH}" "$@"\n`);
  chmodSync(agent, 0o755);
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ agentDelayMs: 0, agentStartError: null }));
  delete process.env.VIBENESS_TEST_AGENT;
  Object.assign(process.env, { CLAUDE_ACP_BIN: agent, VIBENESS_WORLD_DIR: dir, VIBENESS_HOME: path.join(dir, 'home') });
  open = [];
});
afterEach(() => {
  for (const r of open) r.dispose();
  for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
  Object.assign(process.env, savedEnv);
  rmSync(dir, { recursive: true, force: true });
});
const registry = () => {
  const r = new ThreadRegistry(path.join(dir, 'project'), () => null, undefined, path.join(dir, 'threads/default.json'));
  open.push(r);
  return r;
};
const start = (r: ThreadRegistry) => {
  const chat = r.createThread();
  chat.manager.setProvider('claude');
  return chat;
};
const until = async (is: () => unknown) => {
  for (let i = 0; i < 400 && !is(); i++) await Bun.sleep(10);
  expect(is()).toBeTruthy();
};

test('subagents are listed with the chat, and stay out of it', async () => {
  const r = registry();
  const chat = start(r);
  await chat.manager.sendMessage('[subagents]');
  const { messages, usage } = chat.manager.getSnapshot();
  expect(messages).toHaveLength(2);
  expect(usage).toBeNull();
  // Their start and answer show in the chat, as calls.
  expect(messages[1].parts).toMatchObject([
    { toolName: 'Subagent', title: 'Check the price rounding', result: 'All prices are rounded once.', args: { task: expect.stringContaining('rounded') } },
    { toolName: 'Subagent', title: 'Read the payment docs', isError: true },
    { type: 'text', text: 'Both are done.' },
  ]);
  const listed = r.listThreads().find((t) => t.id === chat.id)!.subagents!;
  expect(listed.map((a) => [a.number, a.title, a.state])).toEqual([[1, 'Check the price rounding', 'done'], [2, 'Read the payment docs', 'failed']]);

  // Kept apart from the chat, also after a restart.
  r.dispose();
  const again = registry().findThread(chat.id)!.manager.subagents;
  expect(again.list).toHaveLength(2);
  expect(again.messages(listed[0].id).map((m) => m.role)).toEqual(['user', 'assistant']);
});

test('one that asks says so, and one answer is enough', async () => {
  const r = registry();
  const chat = start(r);
  const turn = chat.manager.sendMessage('[subagents ask]');
  await until(() => chat.manager.getSnapshot().pendingPermissions.length > 0);
  const [ask] = chat.manager.getSnapshot().pendingPermissions;
  const [first] = chat.manager.subagents.list;
  expect(ask).toMatchObject({ subagent: first.id, title: 'Run the price tests' });
  expect(first.state).toBe('waiting');
  await expect(r.offer(chat.id)).rejects.toThrow();
  chat.manager.respondPermission(ask.requestId, 'allow');
  await turn;
  expect(JSON.stringify(chat.manager.subagents.messages(first.id))).toContain('Answer: allow.');
});

test('they end with their agent, and go with their chat', async () => {
  const r = registry();
  const chat = start(r);
  void chat.manager.sendMessage('[subagents 5000]');
  await until(() => chat.manager.subagents.list.length === 2);
  chat.manager.setProvider('codex');
  expect(chat.manager.subagents.list.map((a) => a.state)).toEqual(['stopped', 'stopped']);
  await until(() => existsSync(path.join(dir, 'threads/subagents', `${chat.id}.json`)));
  r.deleteThread(chat.id);
  expect(readdirSync(path.join(dir, 'threads/subagents'))).toEqual([]);
});
