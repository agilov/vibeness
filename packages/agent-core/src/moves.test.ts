import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type ChatMove, ChatMoves, chatLink, parseChatLink, withLogin } from './moves.ts';

const ID = '8c2d22ef-5fd3-4f3d-b13c-0d0820b24281';
const LINK = `vibeness://chat/claude/${ID}`;
const move: ChatMove = { providerId: 'claude', sessionId: ID, title: 'The cart', env: { CLAUDE_CONFIG_DIR: '/p/claude' }, from: 'vibeness:default' };
let home: string;
let moves: ChatMoves;
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'vibeness-moves-'));
  moves = new ChatMoves(home);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

test('only links to chats that can be moved', () => {
  expect(parseChatLink(` ${LINK}\n`)).toEqual({ providerId: 'claude', sessionId: ID });
  for (const text of ['vibeness://chat/claude/../../etc/passwd', `look: ${LINK}`, `vibeness://chat/pi/${ID}`, `${LINK}?x=1`]) {
    expect(parseChatLink(text)).toBeNull();
  }
  expect(chatLink('claude', '../../../x')).toBeNull();
  expect(() => moves.offer({ ...move, sessionId: '../../../../escaped' })).toThrow('cannot be moved');
});

test('there and back, one owner at a time', () => {
  expect(() => moves.find(LINK)).toThrow('not on this computer');
  expect(moves.claimedFrom('vibeness:default')).toEqual([]);
  expect(existsSync(path.join(home, 'moves'))).toBe(false);

  moves.offer(move);
  expect(moves.claimedFrom('vibeness:default')).toEqual([]);
  const found = moves.find(LINK);
  expect(found).toMatchObject(move);
  moves.claim(found, 'devtools:a');
  expect(moves.claimedFrom('vibeness:default').map((m) => m.sessionId)).toEqual([ID]);
  expect(() => moves.find(LINK)).toThrow('already moved');
  expect(() => moves.claim(found, 'devtools:b')).toThrow('already moved');

  // Vibeness has not run since. An offer back must not make it keep the old chat.
  moves.offer({ ...move, from: 'devtools:a' });
  expect(moves.claimedFrom('vibeness:default')).toHaveLength(1);
  moves.claim(moves.find(LINK), 'vibeness:default');
  expect(moves.claimedFrom('vibeness:default')).toEqual([]);
  expect(moves.claimedFrom('devtools:a')).toHaveLength(1);
  expect(readdirSync(path.join(home, 'moves'))).toEqual([`claude-${ID}.claim.json`]);
});

test('an owner that was closed for several moves still learns of them', () => {
  const pass = (from: string, by: string) => {
    moves.offer({ ...move, from });
    moves.claim(moves.find(LINK), by);
  };
  pass('devtools:a', 'vibeness:default');
  pass('vibeness:default', 'devtools:b');
  expect(moves.claimedFrom('devtools:a')).toHaveLength(1);
  expect(moves.claimedFrom('vibeness:default')).toHaveLength(1);
  expect(moves.claimedFrom('devtools:b')).toEqual([]);
  pass('devtools:b', 'devtools:a');
  expect(moves.claimedFrom('devtools:a')).toEqual([]);
  expect(moves.claimedFrom('vibeness:default')).toHaveLength(1);
});

test('a deleted chat takes its offer back, but not the one of somebody else', () => {
  moves.offer(move);
  moves.withdraw(move, 'devtools:a');
  expect(moves.find(LINK).title).toBe('The cart');
  moves.withdraw(move, 'vibeness:default');
  expect(() => moves.find(LINK)).toThrow('not on this computer');
});

test('takes only folders of a login out of a record', () => {
  moves.offer(move);
  const file = path.join(home, `moves/claude-${ID}.offer.json`);
  expect(statSync(file).mode & 0o077).toBe(0);
  writeFileSync(file, JSON.stringify({ ...move, env: { CLAUDE_CONFIG_DIR: 'relative', CODEX_HOME: '/ok', NODE_OPTIONS: '--import /evil', PATH: '/evil' } }));
  expect(moves.find(LINK).env).toEqual({ CODEX_HOME: '/ok' });
  writeFileSync(file, JSON.stringify({ ...move, sessionId: 'another-session' }));
  expect(() => moves.find(LINK)).toThrow('not on this computer');
});

test('an agent gets the login of the chat and no keys of another one', () => {
  const base = { PATH: '/bin', CODEX_HOME: '/mine', CLAUDE_CONFIG_DIR: '/mine', ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'k' };
  expect(withLogin(base, {})).toEqual({ PATH: '/bin', ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'k' });
  expect(withLogin(base, { CLAUDE_CONFIG_DIR: '/p' })).toEqual({ PATH: '/bin', OPENAI_API_KEY: 'k', CLAUDE_CONFIG_DIR: '/p' });
});
