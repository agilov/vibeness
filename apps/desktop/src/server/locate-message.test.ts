import { expect, test } from 'bun:test';
import { locateMessage } from './locate-message';
import type { ChatMessage } from './types';

const say = (id: string, role: 'user' | 'assistant', createdAt: number, ...texts: string[]): ChatMessage => ({
  id, role, createdAt, parts: texts.map((text) => ({ type: 'text', text })), status: 'complete',
});
const shown = [
  say('q1', 'user', 100, 'Почини счёт'),
  say('a1', 'assistant', 110, 'Looking.', 'The total\nis fixed.'),
  say('q2', 'user', 200, 'go on'),
  say('a2', 'assistant', 210, 'More.'),
  say('q3', 'user', 300, 'go on'),
];

test('finds the message by what was said, then by when', () => {
  expect(locateMessage(shown, say('q2', 'user', 0, 'x'), 'x')).toBe('q2');
  expect(locateMessage(shown, say('t1', 'assistant', 999, 'The total is fixed.'), '… The total is fixed. …')).toBe('a1');
  expect(locateMessage(shown, say('t2', 'user', 1, 'Почини счет'), 'Почини счет')).toBe('q1');
  expect(locateMessage(shown, say('t3', 'user', 290, 'go on'), 'go on')).toBe('q3');
  // A hit in a tool call has no words of its own on the screen.
  expect(locateMessage(shown, say('t4', 'assistant', 212), 'Bash: npm test')).toBe('a2');
  expect(locateMessage([], say('t5', 'user', 1, 'x'), 'x')).toBeNull();
});
