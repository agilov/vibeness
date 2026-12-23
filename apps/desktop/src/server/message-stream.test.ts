import { expect, test } from 'bun:test';
import { patchMessage } from './message-patch';
import { MessageStream, TAIL } from './message-stream';
import type { ChatMessage, ChatPart, ServerEvent, SessionSnapshot } from './types';

const message = (id: string, parts: ChatPart[], over: Partial<ChatMessage> = {}): ChatMessage => ({ id, role: 'assistant', createdAt: 1, parts, status: 'running', ...over });
const text = (t: string): ChatPart => ({ type: 'text', text: t });
const tool = (id: string, result?: unknown): ChatPart => ({ type: 'tool-call', toolCallId: id, toolName: 'Bash', args: { command: id }, argsText: '{}', result });
const snapshot = (messages: ChatMessage[]) => ({ type: 'snapshot', data: { messages } as SessionSnapshot }) as ServerEvent;

/** A window: applies what it gets. */
function connect() {
  const state = { messages: [] as ChatMessage[], earlier: 0, bytes: 0, types: [] as string[] };
  const stream = new MessageStream((raw) => {
    const wire = JSON.stringify(raw);
    state.bytes += wire.length;
    const event = JSON.parse(wire) as ServerEvent;
    state.types.push(event.type);
    if (event.type === 'snapshot') Object.assign(state, { messages: event.data.messages, earlier: event.data.earlier });
    if (event.type === 'message_upsert') state.messages = [...state.messages, event.data];
    if (event.type === 'message_patch') {
      state.messages = state.messages.map((m) => {
        if (m.id !== event.data.head.id) return m;
        const next = patchMessage(m, event.data);
        if (!next) throw new Error('out of step');
        return next;
      });
    }
  });
  return { stream, state };
}
const status = { type: 'status', data: {} } as ServerEvent;

test('a long answer costs about its own size', () => {
  const { stream, state } = connect();
  stream.event(snapshot([]));
  let current = message('a', []);
  const update = (parts: ChatPart[]) => {
    current = { ...current, parts };
    stream.event({ type: 'message_upsert', data: current });
    stream.event(status); // forces a flush: the worst case
  };
  for (let i = 0; i < 100; i++) update([...current.parts, tool(`t${i}`, 'x'.repeat(4_000))]);
  update([...current.parts, text('')]);
  for (let i = 0; i < 1_000; i++) {
    const last = current.parts.at(-1) as { text: string };
    update([...current.parts.slice(0, -1), text(`${last.text}word `)]);
  }
  const size = JSON.stringify(current).length;
  expect(state.messages).toEqual([current]);
  expect(state.bytes).toBeLessThan(size * 1.6);
});

test('any change arrives, also when all objects are new', () => {
  const { stream, state } = connect();
  const steps: ChatMessage[] = [
    message('a', [text('Hel')]),
    message('a', [text('Hello'), tool('t1')]),
    message('a', [text('Hello'), tool('t1', { stdout: 'ok' }), text('Done')]),
    message('a', [text('Rewritten'), tool('t1', { stdout: 'ok' }), text('Done')]),
    message('a', [text('Rewritten')], { plan: [{ content: 'one', status: 'pending' }] }),
    message('a', [{ type: 'reasoning', text: 'Rewritten' }], { status: 'complete', finishedAt: 5 }),
  ];
  stream.event(snapshot([]));
  for (const step of steps) {
    stream.event({ type: 'message_upsert', data: structuredClone(step) });
    stream.event(status);
    expect(state.messages).toEqual([step]);
  }
});

test('joins quick changes and keeps the order with other events', async () => {
  const { stream, state } = connect();
  stream.event(snapshot([]));
  for (const t of ['a', 'ab', 'abc']) stream.event({ type: 'message_upsert', data: message('a', [text(t)]) });
  expect(state.types).toEqual(['snapshot']);
  stream.event(status);
  expect(state.types).toEqual(['snapshot', 'message_upsert', 'status']);
  stream.event({ type: 'message_upsert', data: message('a', [text('abcd')]) });
  await Bun.sleep(80);
  expect(state.types.at(-1)).toBe('message_patch');
  expect(state.messages[0].parts).toEqual([text('abcd')]);
});

test('starts with the end of a long chat', () => {
  const { stream, state } = connect();
  const all = Array.from({ length: 100 }, (_, i) => message(`m${i}`, [text(`${i}`)]));
  stream.event(snapshot(all));
  expect(state.messages).toEqual(all.slice(-TAIL));
  expect(state.earlier).toBe(100 - TAIL);
});

test('a window that missed something notices', () => {
  const patch = { head: { id: 'a', role: 'assistant' as const, createdAt: 1 }, from: 2, to: 2, append: [[1, 'x'] as [number, string]] };
  expect(patchMessage(message('a', [text('one')]), patch)).toBeNull();
});
