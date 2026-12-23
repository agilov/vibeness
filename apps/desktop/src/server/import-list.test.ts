import { expect, test } from 'bun:test';
import type { SearchHit } from './chat-index';
import { importableChats } from './import-list';
import type { CliSessionSummary } from './types';

const session = (n: number, over: Partial<CliSessionSummary> = {}): CliSessionSummary => ({
  externalSessionId: `s${n}`,
  providerId: 'claude',
  title: `Chat ${n}`,
  cwd: '/work/shop',
  createdAt: n,
  updatedAt: n,
  messageCount: 2,
  filePath: `/s${n}.jsonl`,
  alreadyImported: false,
  ...over,
});
const none = () => [];
const ids = (list: Array<{ sessionId: string }>) => list.map((c) => c.sessionId);

test('the ten last chats that are not in Vibeness', () => {
  const sessions = Array.from({ length: 14 }, (_, i) => session(i));
  sessions[13].alreadyImported = true;
  const list = importableChats(sessions, '  ', none, (s) => s.externalSessionId === 's12');
  expect(ids(list)).toEqual(['s11', 's10', 's9', 's8', 's7', 's6', 's5', 's4', 's3', 's2']);
});

test('a search finds messages, titles, folders and chats that are here already', () => {
  const sessions = [
    session(1),
    session(2, { title: 'Fix the cart', alreadyImported: true, importedThreadId: 'thr_2' }),
    session(3, { cwd: '/work/cart-service' }),
    session(4),
  ];
  const hit = { key: 'claude:s1', excerpts: [{ message: 1, role: 'user', text: 'the cart is wrong' }] } as SearchHit;
  const gone = { key: 'thread:only-here', excerpts: [] } as unknown as SearchHit;
  const list = importableChats(sessions, 'cart', () => [hit, gone], () => true);
  expect(ids(list)).toEqual(['s1', 's2', 's3']);
  expect(list[0].excerpt).toBe('the cart is wrong');
  expect(list[1].threadId).toBe('thr_2');
});
