import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FAKE_AGENT_PATH, type WorldSettings } from './world.ts';

interface Message {
  id: string;
  role: 'user' | 'assistant';
  createdAt: number;
  parts: Array<{ type: string; text?: string }>;
  status?: string;
  failure?: string;
}

interface Session {
  warmUp(): void;
  sendMessage(text: string): Promise<void>;
  cancel(): void;
  setProvider(id: string): void;
  respondPermission(requestId: string, optionId?: string): boolean;
  getSnapshot(): {
    status: string;
    isRunning: boolean;
    sessionId: string | null;
    availableModels: unknown[];
    messages: Message[];
    pendingPermissions: Array<{ requestId: string }>;
  };
  dispose(): void;
}

export interface SavedChat {
  providerId: string;
  sessionId: string;
  sessionTitle: null;
  model: null;
  mode: null;
  usage: null;
  messages: Array<{
    id: string;
    role: 'user' | 'assistant';
    createdAt: number;
    parts: Array<{ type: 'text'; text: string }>;
  }>;
}

async function until(what: string, condition: () => unknown): Promise<void> {
  const end = Date.now() + 4_000;
  while (!condition()) {
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await Bun.sleep(5);
  }
}

const textOf = (m: Message | undefined) => (m?.parts ?? []).map((p) => (p.type === 'text' ? p.text : '')).join('');

/**
 * What every product must get right when it talks to an agent. The desktop and Web DevTools have their
 * own chat state, so both run these against the fake agent; a fix in one cannot be forgotten in the other.
 */
export function testAgentSession(name: string, create: (cwd: string, restore?: SavedChat) => Session): void {
  describe(`${name} with an agent`, () => {
    const savedEnv = { ...process.env };
    let dir: string;
    let session: Session;

    const settings = (patch: Partial<WorldSettings> = {}) =>
      writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ agentDelayMs: 0, agentStartError: null, ...patch }));
    const start = (restore?: SavedChat) => (session = create(path.join(dir, 'project'), restore));
    const messages = () => session.getSnapshot().messages;
    const answers = () => messages().filter((m) => m.role === 'assistant');

    beforeAll(() => {
      dir = mkdtempSync(path.join(os.tmpdir(), 'vibeness-session-'));
      mkdirSync(path.join(dir, 'project'));
      const agent = path.join(dir, 'agy');
      writeFileSync(agent, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_AGENT_PATH}" "$@"\n`);
      chmodSync(agent, 0o755);
      delete process.env.VIBENESS_TEST_AGENT;
      delete process.env.AGENT_MODEL;
      delete process.env.AGENT_MODE;
      Object.assign(process.env, { AGY_BIN: agent, CLAUDE_ACP_BIN: agent, VIBENESS_WORLD_DIR: dir, VIBENESS_HOME: path.join(dir, 'home') });
    });
    beforeEach(() => settings());
    afterEach(() => session?.dispose());
    afterAll(() => {
      for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
      Object.assign(process.env, savedEnv);
      rmSync(dir, { recursive: true, force: true });
    });

    test('answers, and keeps the session for the next message', async () => {
      start();
      await session.sendMessage('one');
      const { sessionId } = session.getSnapshot();
      await session.sendMessage('two');
      expect(answers().map(textOf)).toEqual([expect.stringContaining('one'), expect.stringContaining('two')]);
      expect(answers().map((m) => m.status)).toEqual(['complete', 'complete']);
      expect(session.getSnapshot()).toMatchObject({ status: 'idle', isRunning: false, sessionId });
    });

    test('the late words of a stopped answer are not shown', async () => {
      start();
      const stopped = session.sendMessage('[late]');
      await until('the answer starts', () => textOf(answers()[0]).includes('Early'));
      session.cancel();
      expect(session.getSnapshot().isRunning).toBe(false);
      await session.sendMessage('next');
      await stopped;
      expect(answers().map(textOf)).toEqual(['Early words.', expect.stringContaining('next')]);
      expect(answers().map((m) => m.status)).toEqual(['complete', 'complete']);
      expect(session.getSnapshot()).toMatchObject({ status: 'idle', isRunning: false });
    });

    test('a message stopped before the agent has started is never sent', async () => {
      start();
      const stopped = session.sendMessage('first');
      session.cancel();
      await session.sendMessage('second');
      await stopped;
      expect(answers().map(textOf).join('')).not.toContain('first');
      expect(textOf(answers().at(-1))).toContain('second');
      expect(session.getSnapshot()).toMatchObject({ status: 'idle', isRunning: false });
    });

    test('a crash shows its reason, and the next message goes on in the same session', async () => {
      start();
      await session.sendMessage('hello');
      const { sessionId } = session.getSnapshot();
      await session.sendMessage('[crash]');
      expect(answers().at(-1)).toMatchObject({ status: 'error', failure: expect.stringContaining('Fake agent crashed on request') });
      await session.sendMessage('again');
      expect(textOf(answers().at(-1))).toContain('again');
      expect(session.getSnapshot()).toMatchObject({ status: 'idle', sessionId });
    });

    test('an agent that does not start says why', async () => {
      settings({ agentStartError: 'License expired' });
      start();
      await session.sendMessage('hello');
      expect(answers().at(-1)).toMatchObject({ status: 'error', failure: expect.stringContaining('License expired') });
    });

    test('an agent that lost the session is told what was said before', async () => {
      start({
        providerId: 'agy',
        sessionId: 'gone_1',
        sessionTitle: null,
        model: null,
        mode: null,
        usage: null,
        messages: [
          { id: 'u1', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'My cat is called Pixel' }] },
          { id: 'a1', role: 'assistant', createdAt: 2, parts: [{ type: 'text', text: 'Nice name' }] },
        ],
      });
      await session.sendMessage('What is my cat called?');
      // The fake agent repeats what it was told.
      expect(textOf(answers().at(-1))).toContain('User: My cat is called Pixel');
      await session.sendMessage('And now?');
      expect(textOf(answers().at(-1))).not.toContain('Pixel');
    });

    test('a greeting nobody asked for is not a message', async () => {
      settings({ agentGreeting: 'Fake agent 1.0, 12 skills loaded' });
      start();
      session.warmUp();
      await until('the agent is ready', () => session.getSnapshot().sessionId && session.getSnapshot().status === 'idle');
      await Bun.sleep(50);
      expect(messages()).toEqual([]);
    });

    test('another harness takes over while the first one starts or answers', async () => {
      start();
      session.warmUp();
      session.setProvider('claude');
      const stopped = session.sendMessage('[late]');
      await until('the answer starts', () => textOf(answers()[0]).includes('Early'));
      session.setProvider('agy');
      await session.sendMessage('hello');
      await stopped;
      expect(answers().map(textOf)).toEqual(['Early words.', expect.stringContaining('hello')]);
      expect(answers().map((m) => m.status)).toEqual(['complete', 'complete']);
      expect(session.getSnapshot()).toMatchObject({ status: 'idle', isRunning: false });
    });

    test('limits are shown as the reason the answer ended', async () => {
      start();
      await session.sendMessage('[stop max_tokens]');
      expect(answers().at(-1)).toMatchObject({ status: 'error', failure: expect.stringContaining('token limit') });
      await session.sendMessage('[error]');
      expect(answers().at(-1)).toMatchObject({ status: 'error', failure: expect.stringContaining('usage limit reached') });
      await session.sendMessage('fine');
      expect(session.getSnapshot().status).toBe('idle');
    });

    test('passes on the answer to a permission request, and Stop declines it', async () => {
      start();
      const allowed = session.sendMessage('[permission]');
      await until('it asks', () => session.getSnapshot().pendingPermissions.length > 0);
      expect(session.getSnapshot().status).toBe('waiting_permission');
      session.respondPermission(session.getSnapshot().pendingPermissions[0].requestId, 'allow_once');
      await allowed;
      expect(textOf(answers().at(-1))).toContain('selected:allow_once');

      const stopped = session.sendMessage('[permission]');
      await until('it asks again', () => session.getSnapshot().pendingPermissions.length > 0);
      session.cancel();
      await stopped;
      expect(session.getSnapshot()).toMatchObject({ status: 'idle', pendingPermissions: [] });
    });
  });
}
