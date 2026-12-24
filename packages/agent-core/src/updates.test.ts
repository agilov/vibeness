import { expect, test } from 'bun:test';
import { allowingOption, applyUpdate, describePermission, readPermissionOptions, type ChatPart } from './index.ts';

const all = (updates: Array<Record<string, unknown>>) =>
  updates.reduce<ChatPart[]>((parts, u) => applyUpdate(parts, u) ?? parts, []);
const chunk = (sessionUpdate: string, text: string) => ({ sessionUpdate, content: { type: 'text', text } });

test('text goes on in the same part until something else comes', () => {
  expect(
    all([
      chunk('agent_thought_chunk', 'Hm'),
      chunk('agent_message_chunk', 'a'),
      chunk('agent_message_chunk', 'b'),
      { sessionUpdate: 'tool_call', toolCallId: 't', title: 'Read' },
      chunk('agent_message_chunk', 'c'),
      { sessionUpdate: 'something_new' },
    ]).map((p) => (p.type === 'tool-call' ? p.toolName : p.text)),
  ).toEqual(['Hm', 'ab', 'Read', 'c']);
});

test('a tool call collects its updates', () => {
  const [call] = all([
    { sessionUpdate: 'tool_call', toolCallId: 't', title: 'Edit', kind: 'edit', rawInput: { path: 'a.ts' } },
    { sessionUpdate: 'tool_call_update', toolCallId: 't', rawInput: {}, content: [{ type: 'diff', path: 'a.ts', newText: 'x' }] },
    { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'failed', rawOutput: { output: 'No space left' } },
  ]);
  expect(call).toEqual({
    type: 'tool-call',
    toolCallId: 't',
    toolName: 'Edit',
    title: 'Edit',
    kind: 'edit',
    args: { path: 'a.ts' },
    argsText: '{\n  "path": "a.ts"\n}',
    result: 'No space left',
    diffs: [{ path: 'a.ts', oldText: null, newText: 'x' }],
    isError: true,
  });
});

test('a tool call without output is still seen to end', () => {
  const parts = all([
    { sessionUpdate: 'tool_call', toolCallId: 't' },
    { sessionUpdate: 'tool_call_update', toolCallId: 't', status: 'completed' },
  ]);
  expect(parts).toMatchObject([{ toolName: 'tool', result: '(completed)', isError: false }]);
});

test('permission options: the agent may offer few, or name them its own way', () => {
  const options = readPermissionOptions({ options: [null, { name: 'no id' }, { optionId: 'n', name: 'No' }, { optionId: 'y', name: 'Approve' }] });
  expect(options.map((o) => o.optionId)).toEqual(['n', 'y']);
  expect(allowingOption(options)).toBe('y');
  expect(describePermission(1, { title: ' ', name: 'Bash', args: { a: 1 } }, [])).toMatchObject({
    title: 'Bash',
    rawInput: { a: 1 },
    options: [{ optionId: 'allow_once' }, { optionId: 'reject_once' }],
  });
});
