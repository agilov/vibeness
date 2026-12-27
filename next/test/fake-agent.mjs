/**
 * An agent that speaks ACP and does what the message says:
 * `count <n> <ms>`, `ask`, `tool <name> <json>`, `context`, `crash`; anything else is repeated.
 */
import { createInterface } from 'node:readline';

const say = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const answers = new Map();
let mcp = null;
let cancelled = false;
let prompts = 0;

const update = (sessionId, u) => say({ method: 'session/update', params: { sessionId, update: u } });

async function turn(sessionId, prompt) {
  prompts++;
  cancelled = false;
  const text = prompt.at(-1).text;
  const write = (t) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } });
  const [word, ...rest] = text.split(' ');
  if (word === 'count') {
    for (let i = 1; i <= Number(rest[0]) && !cancelled; i++) {
      write(`${i} `);
      await sleep(Number(rest[1] ?? 0));
    }
  } else if (word === 'ask') {
    const id = `ask-${prompts}`;
    const options = [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Deny', kind: 'reject_once' }];
    say({ id, method: 'session/request_permission', params: { sessionId, toolCall: { title: 'Run a command' }, options } });
    const { outcome } = await new Promise((r) => answers.set(id, r));
    write(`You said ${outcome.optionId ?? 'nothing'}`);
  } else if (word === 'tools' || word === 'tool') {
    const call = async (method, params) => (await (await fetch(mcp, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
    if (word === 'tools') write((await call('tools/list')).tools.map((t) => t.name).join(' '));
    else {
      update(sessionId, { sessionUpdate: 'tool_call', toolCallId: `t${prompts}`, title: rest[0], status: 'pending' });
      const { content } = await call('tools/call', { name: rest[0], arguments: JSON.parse(rest.slice(1).join(' ') || '{}') });
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: `t${prompts}`, status: 'completed', content: [{ type: 'content', content: content[0] }] });
      write(content[0].text);
    }
  } else if (word === 'context') write(prompt.slice(0, -1).map((p) => p.text).join('\n') || 'none');
  else if (word === 'crash') process.exit(3);
  else write(`${text} (${prompts})`);
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, method, params, result } = JSON.parse(line);
  if (!method) return answers.get(id)?.(result);
  if (method === 'initialize') say({ id, result: { protocolVersion: 1 } });
  else if (method === 'session/new') {
    mcp = params.mcpServers[0]?.url;
    say({ id, result: { sessionId: 's1' } });
  } else if (method === 'session/cancel') cancelled = true;
  else if (method === 'session/prompt') {
    await turn(params.sessionId, params.prompt);
    say({ id, result: { stopReason: cancelled ? 'cancelled' : 'end_turn' } });
  }
});
