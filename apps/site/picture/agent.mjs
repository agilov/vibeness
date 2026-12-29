/** Plays the agents on the picture of the site. What it does to files, it really does. The name of the agent is the first argument. */
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const name = process.argv[2];
const MODEL = { claude: 'Opus 5.6', codex: 'GPT-5.6', agy: 'Gemini 4' }[name];
const say = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
let folder = '';
let count = 0;
const select = (id, category, options) => ({ id, name: id, category, type: 'select', currentValue: options[0], options: options.map((value) => ({ value, name: value })) });
const configOptions = [select('model', 'model', [MODEL]), select('effort', 'thought_level', ['high', 'low']), select('mode', 'mode', ['Manual', 'Auto'])];

async function turn(sessionId, text) {
  const update = (u) => say({ method: 'session/update', params: { sessionId, update: u } });
  const write = (words) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words } });
  const tool = (title, kind, rawInput, more = {}) => update({ sessionUpdate: 'tool_call', toolCallId: `t${++count}`, title, kind, status: 'completed', rawInput, ...more });
  if (text.includes('40.480000000000004')) {
    const file = `${folder}/src/cart.ts`;
    const before = readFileSync(file, 'utf8');
    const after = before.replace('return sum * (1 - share);', 'return Math.round(sum * (1 - share)); // cents');
    update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'The total is a float.' } });
    tool('Read src/cart.ts', 'read', { file_path: file });
    // Vibeness looks at the folder before an answer, and no real agent is this quick.
    await new Promise((r) => setTimeout(r, 1_500));
    writeFileSync(file, after);
    tool('Edit src/cart.ts', 'edit', { file_path: file }, { content: [{ type: 'diff', path: file, oldText: before, newText: after }] });
    tool('bun test', 'execute', { command: 'bun test' });
    write('The discount turned whole cents into a fraction. `totalOf` rounds once now, after the discount:\n\n```ts\nreturn Math.round(sum * (1 - share)); // cents\n```\n\nThe cart shows **$40.48**, and all 14 tests pass.\n\nTax is worked out the same way in two other places. That is separate work, so I proposed it as a task for Codex.');
  } else if (text.includes('tax')) {
    tool('Read src/tax.ts', 'read', { file_path: `${folder}/src/tax.ts` });
    write('I will use one helper for both.');
    await new Promise((r) => setTimeout(r, 60_000));
  } else write('Done.');
}
createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') say({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
  else if (method === 'session/new') {
    folder = params.cwd;
    say({ id, result: { sessionId: 's', configOptions } });
  } else if (method === 'session/set_config_option') say({ id, result: { configOptions } });
  else if (method === 'session/prompt') {
    await turn(params.sessionId, params.prompt.map((p) => p.text ?? '').join(''));
    say({ id, result: { stopReason: 'end_turn' } });
  }
});
