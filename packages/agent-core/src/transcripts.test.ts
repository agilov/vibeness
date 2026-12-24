import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readTranscript } from './transcripts.ts';

const ID = '8c2d22ef-5fd3-4f3d-b13c-0d0820b24281';
let home: string;
let login: Record<string, string>;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'vibeness-transcripts-'));
  login = { CLAUDE_CONFIG_DIR: path.join(home, 'claude'), CODEX_HOME: path.join(home, 'codex') };
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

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

test('looks only where the login keeps its sessions', () => {
  expect(readTranscript('claude', ID, login)).toBeNull();
  write(`home/.claude/projects/-work-my-shop/${ID}.jsonl`, [said('user', 'Hello')]);
  expect(readTranscript('claude', ID, { HOME: path.join(home, 'home') })?.cwd).toBe('/work/my.shop/src');
  expect(readTranscript('claude', ID, login)).toBeNull();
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
  const chat = readTranscript('claude', ID, login)!;
  expect(chat).toMatchObject({ cwd: '/work/my.shop', title: 'The cart', busy: false });
  expect(chat.messages.map((m) => [m.role, m.parts.map((p) => (p.type === 'text' ? p.text : p.type))])).toEqual([
    ['user', ['Fix it']],
    ['assistant', ['Looking.', 'Done.']],
  ]);
});

test('knows when the agent is still answering', () => {
  const open = [said('user', 'Go'), said('assistant', [{ type: 'tool_use', name: 'Bash' }], {}, 'tool_use')];
  claude(open);
  expect(readTranscript('claude', ID, login)!.busy).toBe(true);
  claude(open, 30); // Long ago: it was cut off.
  expect(readTranscript('claude', ID, login)!.busy).toBe(false);
  claude([...open, said('user', [{ type: 'text', text: '[Request interrupted by user]' }])]);
  expect(readTranscript('claude', ID, login)!.busy).toBe(false);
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
  expect(readTranscript('codex', ID, login)).toMatchObject({ cwd: '/work/shop', busy: true });
  write(file, [...entries, turn('task_complete')]);
  const chat = readTranscript('codex', ID, login)!;
  expect(chat.busy).toBe(false);
  expect(chat.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
});
