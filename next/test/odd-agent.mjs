/** Agents as they should not be: `dies` before a model is set, `mute` when one is set, `odd` in what it offers, `stays` when it is asked to go. */
import { createInterface } from 'node:readline';

const [how] = process.argv.slice(2);
const say = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const model = { id: 'model', name: 'Model', category: 'model', currentValue: 'small', options: how === 'odd' ? [null, 5, { value: 'big' }] : ['small', 'big'].map((value) => ({ value, name: value })) };
if (how === 'stays') process.on('SIGTERM', () => {});
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') say({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
  else if (method === 'session/new') {
    say({ id, result: { sessionId: 's', configOptions: [model] } });
    if (how === 'odd') for (const update of [null, 7, { sessionUpdate: 'config_option_update', configOptions: 'x' }, { sessionUpdate: 'tool_call', content: [null] }, { sessionUpdate: 'plan', entries: {} }]) say({ method: 'session/update', params: { sessionId: 's', update } });
  } else if (method === 'session/set_config_option') {
    if (how === 'dies') process.exit(1);
  } else if (method === 'session/prompt') {
    say({ method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `heard ${params.prompt.at(-1).text}` } } } });
    say({ id, result: { stopReason: 'end_turn' } });
  }
});
if (how === 'stays') setInterval(() => {}, 1000);
