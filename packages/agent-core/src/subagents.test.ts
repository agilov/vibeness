import { expect, test } from 'bun:test';
import { Subagents } from './subagents.ts';
import { applyUpdate, type ChatPart } from './updates.ts';

const say = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const told = (from: string, to: string, text: string, messageId: string) => ({
  sessionUpdate: 'session_message', messageId, senderSessionId: from, recipientSessionId: to, content: [{ type: 'text', text }],
});
const state = (sessionId: string, s: string, more: object = {}) => ({ sessionUpdate: 'subagent_update', sessionId, state: { state: s, ...more } });
const texts = (s: Subagents, id: string) => s.messages(id).map((m) => `${m.role}: ${m.parts.map((p) => ('text' in p ? p.text : `<${p.toolName}>`)).join('')}`);

test('two at once, each with its own chat and a number that stays', () => {
  const s = new Subagents();
  s.announce(null, { sessionId: 'a', title: 'Check  the\nprices', state: { state: 'running' } }, 1);
  s.announce(null, { sessionId: 'b', title: 'Read the docs', state: { state: 'running' } }, 2);
  s.apply('a', told('root', 'a', 'Check all prices', 'm1'));
  s.apply('a', told('root', 'a', 'Check all prices', 'm1'));
  s.apply('b', say('Rea'));
  s.apply('a', say('Fine.'));
  s.apply('b', say('ding.'));
  expect(texts(s, 'a')).toEqual(['user: Check all prices', 'assistant: Fine.']);
  expect(texts(s, 'b')).toEqual(['assistant: Reading.']);
  expect(s.active).toBe(true);

  s.announce(null, state('a', 'idle', { stopReason: 'end_turn' }), 9);
  s.announce(null, state('b', 'idle', { stopReason: 'error', error: { message: 'No access' } }), 9);
  expect(s.list).toMatchObject([
    { number: 1, title: 'Check the prices', state: 'done', finishedAt: 9 },
    { number: 2, state: 'failed', error: 'No access' },
  ]);
  expect(s.messages('a').at(-1)).toMatchObject({ status: 'complete' });
  // Told something else, it goes on under its number.
  s.announce(null, state('a', 'running'));
  s.apply('a', told('root', 'a', 'Once more', 'm2'));
  s.apply('a', say('Yes.'));
  expect(texts(s, 'a').slice(2)).toEqual(['user: Once more', 'assistant: Yes.']);
  expect(s.list[0]).toMatchObject({ number: 1, state: 'running' });
  expect(s.list[0].finishedAt).toBeUndefined();
});

test('its start and its answer are a call in the chat of the parent', () => {
  const s = new Subagents();
  s.announce(null, { sessionId: 'a', title: 'Prices', state: { state: 'running' } });
  let parts: ChatPart[] = [];
  const main = (update: object) => (parts = applyUpdate(parts, s.asCall(null, update as never)!) ?? parts);
  main(told('root', 'a', 'Check them', 'call_1'));
  expect(parts).toMatchObject([{ toolCallId: 'call_1', toolName: 'Subagent', title: 'Prices', args: { subagent: 'a', task: 'Check them' } }]);
  expect(s.endOfCall('a')).toBeNull();
  main(told('a', 'root', 'All fine', 'call_1:reply'));
  expect(parts).toMatchObject([{ toolCallId: 'call_1', result: 'All fine' }]);
  expect(s.asCall(null, told('x', 'y', 'Not ours', 'm'))).toBeNull();
  expect(s.asCall(null, say('text'))).toBeNull();

  // A subagent of a subagent.
  s.announce('a', { sessionId: 'c', title: 'Round them', state: { state: 'running' } });
  s.apply('a', told('a', 'c', 'Round', 'call_2'));
  s.apply('c', told('a', 'c', 'Round', 'call_2'));
  expect(s.list[1]).toMatchObject({ parent: 'a', number: 2 });
  expect(texts(s, 'a')).toEqual(['assistant: <Subagent>']);
  expect(texts(s, 'c')).toEqual(['user: Round']);
  s.announce('a', state('c', 'idle', { stopReason: 'cancelled' }));
  expect(s.endOfCall('c')).toMatchObject({ toolCallId: 'call_2', status: 'completed' });
});

test('none runs on without its agent, also after a restart', () => {
  const s = new Subagents();
  s.announce(null, { sessionId: 'a', title: 'A', state: { state: 'requires_action' } });
  s.apply('a', say('Half'));
  expect(s.list[0].state).toBe('waiting');
  const saved = JSON.parse(JSON.stringify({ list: s.list, chats: s.dump() }));
  expect(s.stopAll()).toBe(true);
  expect(s.stopAll()).toBe(false);
  expect(s.list[0].state).toBe('stopped');
  let loads = 0;
  const later = new Subagents(saved.list, () => (loads++, saved.chats));
  expect(later.list[0].state).toBe('stopped');
  expect(loads).toBe(0);
  expect(texts(later, 'a')).toEqual(['assistant: Half']);
});

test('says what it is for, whatever it was told', () => {
  const s = new Subagents();
  s.announce(null, { sessionId: 'a', description: 'explorer' });
  s.announce(null, { sessionId: 'b' });
  s.apply('b', told('root', 'b', 'Find the bug\nin the cart', 'm'));
  expect(s.list.map((a) => a.title)).toEqual(['explorer', 'Find the bug']);
  expect(s.announce(null, {})).toBeNull();
});

test('a long one keeps its task and its end', () => {
  const s = new Subagents();
  s.announce(null, { sessionId: 'a', title: 'A' });
  for (let i = 0; i < 300; i++) s.apply('a', told('root', 'a', `m${i}`, `m${i}`));
  s.apply('a', { sessionUpdate: 'tool_call', toolCallId: 't', title: 'cat', status: 'completed', rawOutput: 'x'.repeat(9_000) });
  const all = s.messages('a');
  expect(all).toHaveLength(200);
  expect([all[0].id, all.at(-2)!.id]).toEqual(['m0', 'm299']);
  expect(String((all.at(-1)!.parts[0] as { result: string }).result).length).toBeLessThan(4_100);
});
