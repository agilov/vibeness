/** Plays the agent in the film of the site. What it does to files, it really does. */
import { cpSync, mkdirSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const say = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
let count = 0;
const select = (id, category, options) => ({ id, name: id, category, type: 'select', currentValue: options[0], options: options.map((value) => ({ value, name: value })) });
const configOptions = [select('model', 'model', ['Opus 5.6']), select('effort', 'thought_level', ['high', 'low']), select('mode', 'mode', ['Manual', 'Auto'])];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Makes the tool of the film (`cat/`), where Vibeness has said that tools go. */
async function vibe({ text, update, write, tool }) {
  const at = `${/in `([^`]+)\/<id>\/`/.exec(text)[1]}/desk-cat`;
  update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'It belongs above the composer, and the chat says whether I am at work.' } });
  await wait(1_600);
  for (const word of 'A cat of my own. It goes above the message field, and looks at the chat to know whether I am working.'.split(/(?<= )/)) {
    write(word);
    await wait(45);
  }
  mkdirSync(at, { recursive: true });
  for (const name of ['ui.tsx', 'desk-cat.css', 'feature.json']) {
    await wait(1_300);
    const file = `${at}/${name}`;
    const newText = readFileSync(new URL(`cat/${name}`, import.meta.url), 'utf8');
    cpSync(new URL(`cat/${name}`, import.meta.url), file);
    tool(`Write ${name}`, 'edit', { file_path: `desk-cat/${name}` }, { content: [{ type: 'diff', path: `desk-cat/${name}`, oldText: null, newText }] });
  }
  await wait(900);
  for (const word of 'Done. **Desk cat** sleeps while I am idle, and types on its laptop while I work.\n\nA new feature never runs before you have looked at it: approve it under **Settings → Features**, and the cat moves in.'.split(/(?<= )/)) {
    write(word);
    await wait(45);
  }
}

async function turn(sessionId, text) {
  const update = (u) => say({ method: 'session/update', params: { sessionId, update: u } });
  const write = (words) => update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: words } });
  const tool = (title, kind, rawInput, more = {}) => update({ sessionUpdate: 'tool_call', toolCallId: `t${++count}`, title, kind, status: 'completed', rawInput, ...more });
  if (text.includes('/vibe')) await vibe({ text, update, write, tool });
  else if (text.includes('haiku')) {
    await new Promise((r) => setTimeout(r, 3_200));
    for (const words of ['Orange paws descend,\n', 'soft keys answer in the dark –\n', 'the build passes. Zzz.']) {
      write(words.replace('\n', '  \n'));
      await new Promise((r) => setTimeout(r, 700));
    }
  } else write('Done.');
}
createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') say({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
  else if (method === 'session/new') {
    say({ id, result: { sessionId: 's', configOptions } });
  } else if (method === 'session/set_config_option') say({ id, result: { configOptions } });
  else if (method === 'session/prompt') {
    await turn(params.sessionId, params.prompt.map((p) => p.text ?? '').join(''));
    say({ id, result: { stopReason: 'end_turn' } });
  }
});
