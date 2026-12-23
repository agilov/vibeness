import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseChatLink, readLinkedChat } from './chat-link';

const ID = '8c2d22ef-5fd3-4f3d-b13c-0d0820b24281';
let home: string;
const before = { claude: process.env.CLAUDE_CONFIG_DIR, codex: process.env.CODEX_HOME };

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'vibeness-link-'));
  process.env.CLAUDE_CONFIG_DIR = path.join(home, 'claude');
  process.env.CODEX_HOME = path.join(home, 'codex');
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  if (before.claude === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = before.claude;
  if (before.codex === undefined) delete process.env.CODEX_HOME;
  else process.env.CODEX_HOME = before.codex;
});

function write(file: string, entries: object[], ageMinutes = 0) {
  const full = path.join(home, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, `${entries.map((e) => JSON.stringify(e)).join('\n')}\n{"cut off`);
  const at = new Date(Date.now() - ageMinutes * 60_000);
  utimesSync(full, at, at);
}
const said = (type: string, content: unknown, over: object = {}, stop_reason?: string) => ({
  type, cwd: '/work/my.shop/src', timestamp: '2026-12-23T10:00:00Z', message: { role: type, content, stop_reason }, ...over,
});
const claude = (entries: object[], ageMinutes?: number) => write(`claude/projects/-work-my-shop/${ID}.jsonl`, entries, ageMinutes);

test('only links to chats', () => {
  expect(parseChatLink(` vibeness://chat/claude/${ID}\n`)).toEqual({ providerId: 'claude', sessionId: ID });
  expect(parseChatLink('vibeness://chat/claude/../../etc/passwd')).toBeNull();
  expect(parseChatLink(`look: vibeness://chat/claude/${ID}`)).toBeNull();
  expect(readLinkedChat('claude', ID)).toBeNull();
});

test('a chat of Claude Code, in the folder it was started in', () => {
  claude([
    said('user', 'Fix it<system-reminder>secret</system-reminder>', { cwd: '/work/my.shop' }),
    said('user', 'A side job', { isSidechain: true }),
    said('assistant', [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', name: 'Bash' }], {}, 'tool_use'),
    said('user', [{ type: 'tool_result', content: 'output' }]),
    said('assistant', [{ type: 'text', text: 'Done.' }], {}, 'end_turn'),
    { type: 'custom-title', customTitle: 'The cart' },
  ]);
  const chat = readLinkedChat('claude', ID)!;
  expect(chat).toMatchObject({ cwd: '/work/my.shop', title: 'The cart', busy: false });
  expect(chat.messages.map((m) => [m.role, m.parts.map((p) => (p.type === 'text' ? p.text : p.type))])).toEqual([
    ['user', ['Fix it']],
    ['assistant', ['Looking.', 'Done.']],
  ]);
});

test('knows when the agent is still answering', () => {
  const open = [said('user', 'Go'), said('assistant', [{ type: 'tool_use', name: 'Bash' }], {}, 'tool_use')];
  claude(open);
  expect(readLinkedChat('claude', ID)!.busy).toBe(true);
  claude(open, 30); // Long ago: it was cut off.
  expect(readLinkedChat('claude', ID)!.busy).toBe(false);
  claude([...open, said('user', [{ type: 'text', text: '[Request interrupted by user]' }])]);
  expect(readLinkedChat('claude', ID)!.busy).toBe(false);
});

test('a chat of Codex', () => {
  const item = (role: string, text: string) => ({ type: 'response_item', payload: { type: 'message', role, content: [{ type: 'input_text', text }] } });
  const turn = (type: string) => ({ type: 'event_msg', payload: { type } });
  const entries = [
    { type: 'session_meta', payload: { id: ID, cwd: '/work/shop' } },
    item('developer', 'rules'),
    item('user', '<environment_context>x</environment_context>'),
    turn('task_started'),
    item('user', 'Hello'),
    item('assistant', 'Hi'),
  ];
  const file = `codex/sessions/2026/12/23/rollout-2026-12-23T10-00-00-${ID}.jsonl`;
  write(file, entries);
  expect(readLinkedChat('codex', ID)).toMatchObject({ cwd: '/work/shop', busy: true });
  write(file, [...entries, turn('task_complete')]);
  const chat = readLinkedChat('codex', ID)!;
  expect(chat.busy).toBe(false);
  expect(chat.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
});
