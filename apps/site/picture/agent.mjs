/** Plays the agents in the film of the site: `agent.mjs [codex]`. What they do to files, they really do. */
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const say = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
let count = 0;
const select = (id, category, options) => ({ id, name: id, category, type: 'select', currentValue: options[0], options: options.map((value) => ({ value, name: value })) });
const isCodex = process.argv[2] === 'codex';
let folder = '.';
const configOptions = isCodex ? [select('model', 'model', ['GPT-6.3-Astra']), select('reasoning_effort', 'thought_level', ['medium', 'high']), select('mode', 'mode', ['Auto', 'Read only'])] : [select('model', 'model', ['Opus 5.6']), select('effort', 'thought_level', ['high', 'low']), select('mode', 'mode', ['Manual', 'Auto'])];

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
    tool(`Write ${name}`, 'edit', { file_path: file }, { content: [{ type: 'diff', path: file, oldText: null, newText }] });
  }
  await wait(900);
  for (const word of 'Done. **Desk cat** sleeps while I am idle, and types on its laptop while I work.\n\nShall it move in? Turn it on right here.'.split(/(?<= )/)) {
    write(word);
    await wait(45);
  }
}

const speak = async (write, text, ms = 45) => {
  for (const word of text.split(/(?<= )/)) {
    write(word);
    await wait(ms);
  }
};
/** One line of the project was wrong (`demo.ts`), and now it is right. */
async function fix({ write, tool }) {
  const file = `${folder}/cart.ts`;
  await wait(1_500);
  await speak(write, 'I look at how the total is made.');
  tool('Read cart.ts', 'read', { file_path: file });
  await wait(3_400);
  const oldText = readFileSync(file, 'utf8');
  const newText = oldText.replace('sum + item.price + SHIPPING, 0)', 'sum + item.price, SHIPPING)');
  writeFileSync(file, newText);
  tool('Edit cart.ts', 'edit', { file_path: file }, { content: [{ type: 'diff', path: file, oldText, newText }] });
  await wait(1_700);
  tool('bun test', 'execute', { command: 'bun test' });
  await wait(900);
  await speak(write, 'Shipping was added once for every item. Now it is added once for the cart, and the tests pass.');
}
async function describe({ write }) {
  await wait(4_200);
  await speak(write, '**Shipping, once.** You pay for it once, however much is in your cart. Two cats cost as much to send as one.', 90);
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
  } else if (text.includes('shipping')) await (isCodex ? fix : describe)({ write, tool });
  else write('Done.');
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
