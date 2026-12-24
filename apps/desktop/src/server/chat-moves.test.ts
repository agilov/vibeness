import { afterEach, beforeEach, expect, test } from 'bun:test';
import { ChatMoves, DevtoolsChats } from '@vibeness/agent-core';
import { FAKE_AGENT_PATH } from '@vibeness/testkit';
import { ThreadRegistry as DevtoolsRegistry } from '../../../../packages/devtools/src/core/thread-registry.ts';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseCliSessionTranscript } from './cli-sessions.ts';
import { ThreadRegistry } from './thread-registry.ts';

const ID = '8c2d22ef-5fd3-4f3d-b13c-0d0820b24281';
const savedEnv = { ...process.env };
let dir: string;
let project: string;
let sessions: string;
let original: string;
let open: Array<{ dispose(): void }>;
let deleted: Array<string | null>;

const line = (role: 'user' | 'assistant', text: string, at: number) =>
  `${JSON.stringify({
    type: role, sessionId: ID, uuid: `u${at}`, cwd: project, timestamp: new Date(at).toISOString(),
    message: { role, content: [{ type: 'text', text }], stop_reason: role === 'assistant' ? 'end_turn' : undefined },
  })}\n`;
const settings = (patch: object = {}) =>
  writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ agentDelayMs: 0, agentStartError: null, ...patch }));

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'vibeness-copies-'));
  project = path.join(dir, 'project');
  mkdirSync(project);
  const agent = path.join(dir, 'claude-agent-acp');
  writeFileSync(agent, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_AGENT_PATH}" "$@"\n`);
  chmodSync(agent, 0o755);
  // Its own login, unlike that of the process.
  const config = path.join(dir, 'profile-claude');
  sessions = path.join(config, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(sessions, { recursive: true });
  original = path.join(sessions, `${ID}.jsonl`);
  writeFileSync(original, line('user', 'Fix the cart', 1_000) + line('assistant', 'Fixed.', 2_000));
  delete process.env.VIBENESS_TEST_AGENT;
  Object.assign(process.env, {
    CLAUDE_ACP_BIN: agent, VIBENESS_WORLD_DIR: dir, VIBENESS_HOME: path.join(dir, 'home'),
    CLAUDE_CONFIG_DIR: path.join(dir, 'own-claude'), VIBENESS_WEB_STORE_DIR: path.join(dir, 'web'),
  });
  settings();
  open = [];
  deleted = [];
});
afterEach(() => {
  for (const registry of open) registry.dispose();
  for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
  Object.assign(process.env, savedEnv);
  rmSync(dir, { recursive: true, force: true });
});

function vibeness(): ThreadRegistry {
  const registry = new ThreadRegistry(
    project, () => null, undefined, path.join(dir, 'threads.json'),
    () => ({ CLAUDE_CONFIG_DIR: path.join(dir, 'profile-claude') }),
    ({ externalSessionId }) => deleted.push(externalSessionId),
    undefined,
    { moves: new ChatMoves(path.join(dir, 'home')), devtools: new DevtoolsChats(path.join(dir, 'home')), owner: 'vibeness:default' },
  );
  open.push(registry);
  return registry;
}
function devtools(): DevtoolsRegistry {
  const registry = new DevtoolsRegistry(project, () => null);
  open.push(registry);
  return registry;
}
const importOriginal = (registry: ThreadRegistry, again = false) =>
  registry.importCliThread(parseCliSessionTranscript('claude', original)!, original, again);
const copyOf = (registry: ThreadRegistry, id: string) => registry.listThreads().find((t) => t.id === id)?.copy;
const said = (rec: { manager: { getSnapshot(): { messages: Array<{ parts: Array<{ type: string; text?: string }> }> } } }) =>
  rec.manager.getSnapshot().messages.map((m) => m.parts.map((p) => p.text ?? '').join(''));
const started = (registry: { listThreads(): Array<{ messageCount: number }> }) => registry.listThreads().filter((t) => t.messageCount > 0);

test('looking at an imported chat copies nothing, the first message does', async () => {
  const registry = vibeness();
  const before = readFileSync(original, 'utf8');
  const chat = importOriginal(registry);
  chat.manager.warmUp();
  await Bun.sleep(150);
  expect(readdirSync(sessions)).toHaveLength(1);
  expect(copyOf(registry, chat.id)).toMatchObject({ from: 'claude', pending: true, changed: false });
  expect(importOriginal(registry).id).toBe(chat.id);

  await chat.manager.sendMessage('[session]');
  const session = JSON.parse(said(chat).at(-1)!);
  expect(session.forkOf).toBe(ID);
  expect(session.id).not.toBe(ID);
  expect(copyOf(registry, chat.id)).toMatchObject({ pending: false, textOnly: false });
  expect(readFileSync(original, 'utf8')).toBe(before);

  // From here on both go their own ways.
  appendFileSync(original, line('user', 'And the total', Date.now()));
  registry.lookAround();
  registry.assertReady(chat.id);
  expect(said(chat)).toHaveLength(4);
  expect(importOriginal(registry).id).toBe(chat.id);
  const second = importOriginal(registry, true);
  expect(second.id).not.toBe(chat.id);
  expect(said(second).at(-1)).toBe('And the total');
});

test('the original goes on before the first message: only the user brings that in', async () => {
  const registry = vibeness();
  const chat = importOriginal(registry);
  chat.manager.on('event', () => {});
  appendFileSync(original, line('user', 'And the total', Date.now() - 1_000));
  expect(() => registry.assertReady(chat.id)).toThrow('still answering in the original');
  appendFileSync(original, line('assistant', 'The total, too.', Date.now()));
  expect(() => registry.assertReady(chat.id)).toThrow('Update this copy first');
  expect(copyOf(registry, chat.id)).toMatchObject({ changed: true, active: true });
  expect(said(chat)).toEqual(['Fix the cart', 'Fixed.']);
  registry.updateCopy(chat.id);
  expect(said(chat)).toEqual(['Fix the cart', 'Fixed.', 'And the total', 'The total, too.']);
  registry.assertReady(chat.id);
  await chat.manager.sendMessage('Thanks');
  expect(() => registry.updateCopy(chat.id)).toThrow('on its own already');
});

test('a harness that cannot copy gets the text, and the chat says so after a restart, too', async () => {
  settings({ agentCannotFork: true });
  const registry = vibeness();
  const chat = importOriginal(registry);
  await chat.manager.sendMessage('What did I ask?');
  expect(said(chat).at(-1)).toContain('User: Fix the cart');
  expect(copyOf(registry, chat.id)).toMatchObject({ pending: false, textOnly: true });
  registry.dispose();
  expect(copyOf(vibeness(), chat.id)).toMatchObject({ pending: false, textOnly: true });
});

test('deleting a copy leaves the original importable', () => {
  const registry = vibeness();
  const chat = importOriginal(registry);
  registry.deleteThread(chat.id);
  expect(deleted).toEqual([null]);
  expect(existsSync(original)).toBe(true);
  expect(registry.getImportedSessionIndex().has(`claude:${ID}`)).toBe(false);
});

test('chats imported by an earlier version become copies, others keep their session', async () => {
  const entry = (id: string, over: object, sessionId = ID) => ({
    id, createdAt: 1, updatedAt: Date.now(), customTitle: id, cwd: project,
    session: {
      providerId: 'claude', sessionId, sessionTitle: null, model: null, mode: null, usage: null,
      messages: [{ id: 'm', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'Fix the cart' }] }],
    },
    ...over,
  });
  writeFileSync(path.join(dir, 'threads.json'), JSON.stringify({
    version: 1, lastActiveThreadId: null,
    threads: [
      entry('imported', { source: 'cli', externalFilePath: original, lastSyncedMtimeMs: 1 }),
      entry('own', {}, 'mock-own-session'),
    ],
  }));
  const registry = vibeness();
  expect(copyOf(registry, 'imported')).toMatchObject({ pending: true });
  expect(copyOf(registry, 'own')).toBeUndefined();
  registry.assertReady('imported');
  const chat = registry.findThread('imported')!;
  await chat.manager.sendMessage('[session]');
  expect(JSON.parse(said(chat).at(-1)!).forkOf).toBe(ID);
});

test('a chat moves to Web DevTools and back, with its login', async () => {
  const app = vibeness();
  const web = devtools();
  const chat = importOriginal(app);
  const link = await app.offer(chat.id);
  expect(link).not.toContain(ID); // the copy, never the original
  expect(app.listThreads().find((t) => t.id === chat.id)).toMatchObject({ offered: true });
  app.dropMoved();
  expect(started(app)).toHaveLength(1);

  const moved: unknown[] = [];
  app.on('moved', (m) => moved.push(m));
  const there = web.openLink(link);
  expect(said(there)).toEqual(['Fix the cart', 'Fixed.']);
  app.lookAround();
  expect(started(app)).toEqual([]);
  expect(moved).toMatchObject([{ threadId: chat.id, title: 'Fix the cart' }]);
  // It is not deleted: neither the file nor its place on the import page.
  expect(deleted).toEqual([]);
  expect(readdirSync(sessions)).toHaveLength(2);
  expect(() => web.openLink(link)).toThrow('already moved');

  await there.manager.sendMessage('[session]');
  expect(link).toContain(JSON.parse(said(there).at(-1)!).id);

  // Vibeness knows whose it is now.
  const owned = new DevtoolsChats(path.join(dir, 'home'));
  const session = link.split('/').at(-1)!;
  await Bun.sleep(500);
  expect(owned.has('claude', session)).toBe(true);

  const back = web.offer(there.id);
  expect(back).toBe(link);
  const home = app.take(new ChatMoves(path.join(dir, 'home')).find(back));
  web.dropMoved();
  expect(started(web)).toEqual([]);
  expect(app.listThreads().find((t) => t.id === home.id)).toMatchObject({ title: 'Fix the cart', offered: false, copy: undefined });
  app.dropMoved();
  expect(app.findThread(home.id)).toBeDefined();
});

test('a closed app learns of the move at its next start', async () => {
  const app = vibeness();
  const link = await app.offer(importOriginal(app).id);
  app.dispose();
  devtools().openLink(link);
  expect(started(vibeness())).toEqual([]);
});

test('a chat stays where it is when it cannot be moved, or the user keeps it', async () => {
  const app = vibeness();
  const web = devtools();
  const chat = importOriginal(app);
  const link = await app.offer(chat.id);
  app.withdraw(chat.id);
  expect(() => web.openLink(link)).toThrow('not on this computer');

  await app.offer(chat.id);
  rmSync(project, { recursive: true });
  expect(() => web.openLink(link)).toThrow('folder of this chat is gone');
  mkdirSync(project);
  app.dropMoved();
  expect(started(app)).toHaveLength(1);

  const answer = chat.manager.sendMessage('[slow]');
  await expect(app.offer(chat.id)).rejects.toThrow('Wait until the agent is done');
  chat.manager.cancel();
  await answer;
  app.deleteThread(chat.id);
  expect(() => web.openLink(link)).toThrow('not on this computer');
});
