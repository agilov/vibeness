/**
 * The same with a real agent, by hand: `bun run real [claude|codex|antigravity] [<model>]`. It uses your login and a little of your limit, so it
 * is no part of `bun run test`.
 */
import path from 'node:path';
import { statusOf } from '../src/base/chat.ts';
import { Program } from '../src/program/program.ts';
import { chatOf, drop, freePort, linesOf, releases, Remote, temp, textOf, until } from './help.ts';

const [, , agent = 'claude', model] = process.argv;
const folder = temp();
const home = path.join(folder, 'home');
const { one, two } = await releases(folder);
const port = await freePort();
let program!: Program;
let core!: Remote;
const begin = async () => {
  program = new Program({ unsigned: true, home, release: one, port, log: (t) => console.log('[program]', t) });
  await program.start();
  core = new Remote(program.url, program.token);
};
const start = Date.now();
const say = (what: string, ok: boolean, more = '') => console.log(`${((Date.now() - start) / 1000).toFixed(1)}s ${ok ? 'ok  ' : 'FAIL'} ${what} ${more}`);
const ended = (id: string) => until('the end of the turn', () => !['working', 'asks'].includes(statusOf(chatOf(home, id))), 90_000);
const show = (id: string) => JSON.stringify(textOf(chatOf(home, id)).slice(0, 160)) + (chatOf(home, id).messages.at(-1)?.error ?? '');

try {
  await begin();
  const id = await core.call<string>('chats.create', { folder, title: 'Count', agent: `${agent}.agent`, wants: model ? { model } : {} });
  await core.call('chats.send', { chat: id, text: 'Remember the word kestrel. Then write the numbers from 1 to 200, separated by single spaces, and nothing else.' });
  await until('the first numbers', () => /\b5 6/.test(textOf(chatOf(home, id))) || statusOf(chatOf(home, id)) === 'failed', 60_000);
  let during = 0;
  for (const release of [two, one, two]) {
    if (statusOf(chatOf(home, id)) === 'working') during++;
    await program.use(release);
    await Bun.sleep(150);
  }
  await ended(id);
  const numbers = (textOf(chatOf(home, id)).match(/\d+/g) ?? []).map(Number);
  say('the core changes during an answer', during > 0 && numbers.join() === Array.from({ length: 200 }, (_, i) => i + 1).join(), `${during} changes while it worked, ${show(id)}`);

  const { options } = chatOf(home, id);
  say('it offers a choice', options.length > 0 && (!model || options.find((o) => o.kind === 'model')?.current === model), options.map((o) => `${o.name}: ${o.current}`).join(', '));

  await core.call('chats.send', { chat: id, text: 'Use the tool notes_add of the MCP server vibeness to write the note "from a real agent". Then say done.' });
  await until('a question or the end', () => statusOf(chatOf(home, id)) !== 'working', 90_000);
  const [ask] = chatOf(home, id).asks;
  if (ask) {
    await program.use(one);
    await core.call('chats.answer', { chat: id, rpc: ask.rpc, option: ask.options.find((o) => o.kind === 'allow_once')?.id });
  }
  await ended(id);
  say('it uses a tool of a feature', (await core.states())['notes.all']?.length === 1, `${ask ? `asked “${ask.title}”, ` : ''}${show(id)}`);

  await program.stop();
  await begin();
  await core.call('chats.send', { chat: id, text: 'Which word did I ask you to remember? Answer with that word only.' });
  await ended(id);
  const ways = linesOf(home, id).flatMap((l) => l.events.flatMap((e) => (e.type === 'out' && e.what === 'session' ? [e.how] : [])));
  say('it remembers after a new start', /kestrel/i.test(textOf(chatOf(home, id))), `${ways.join(' → ')}, ${show(id)}`);

  await core.call('chats.send', { chat: id, text: 'Write the numbers from 1 to 1000, separated by spaces.' });
  await until('some numbers', () => /\b9 10/.test(textOf(chatOf(home, id))), 60_000);
  await core.call('chats.stop', { chat: id });
  const asked = Date.now();
  await ended(id);
  say('it can be stopped', !/ 1000/.test(textOf(chatOf(home, id))), `after ${Date.now() - asked} ms`);
} catch (error) {
  say(String(error), false);
  for (const name of new Bun.Glob('*.jsonl').scanSync(path.join(home, 'data/chats'))) console.log((await Bun.file(path.join(home, 'data/chats', name)).text()).slice(-1500));
} finally {
  await program.stop();
  drop(folder);
  process.exit(0);
}
