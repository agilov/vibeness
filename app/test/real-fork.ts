/**
 * Forks, questions beside a chat and the way back, with a real agent, by hand: `bun test/real-fork.ts [claude|codex|antigravity] [<model>]`. It uses
 * your login and a little of your limit.
 */
import path from 'node:path';
import { statusOf } from '../src/base/chat.ts';
import { Program } from '../src/program/program.ts';
import { chatOf, drop, freePort, linesOf, releases, Remote, temp, textOf, until } from './help.ts';

const [, , agent = 'claude', model] = process.argv;
const folder = temp();
const home = path.join(folder, 'home');
const { one } = await releases(folder);
const program = new Program({ unsigned: true, home, release: one, port: await freePort(), log: (t) => console.log('[program]', t) });
await program.start();
const core = new Remote(program.url, program.token);
const say = (what: string, ok: boolean, more = '') => console.log(`${ok ? 'ok  ' : 'FAIL'} ${agent}: ${what} ${more}`);
const ended = (id: string) => until('the end of the turn', () => !['working', 'asks'].includes(statusOf(chatOf(home, id))), 90_000);
const ask = async (chat: string, text: string) => {
  await core.call('chats.send', { chat, text });
  await ended(chat);
  return textOf(chatOf(home, chat)) + (chatOf(home, chat).messages.at(-1)?.error ?? '');
};
const ways = (id: string) => linesOf(home, id).flatMap((l) => l.events.flatMap((e) => (e.type === 'out' && e.what === 'session' ? [e.how] : []))).join(' → ');
const WORD = 'Which secret word did I give you? Answer with that word only, or with "none". Use no tools.';
try {
  const id = await core.call<string>('chats.create', { folder, title: 'Words', agent: `${agent}.agent`, wants: model ? { model } : {} });
  await ask(id, 'The secret word is kestrel. Say only: ok.');
  const [question, answer] = chatOf(home, id).messages;
  await core.call('chats.send', { chat: id, text: 'Write the numbers from 1 to 300, separated by spaces, and nothing else.' });
  await until('some numbers', () => /\b5 6/.test(textOf(chatOf(home, id))), 60_000);
  const aside = await core.call<string>('chats.fork', { chat: id, aside: true });
  const beside = await ask(aside, WORD);
  say('a question while it works', /kestrel/i.test(beside), `${ways(aside)}, ${JSON.stringify(beside.slice(0, 120))}`);
  await ended(id);
  say('the work goes on meanwhile', / 300/.test(textOf(chatOf(home, id))));
  const whole = await core.call<string>('chats.fork', { chat: id });
  say('a fork of everything', /kestrel/i.test(await ask(whole, WORD)), ways(whole));
  const early = await core.call<string>('chats.fork', { chat: id, message: answer!.id });
  say('a fork from the middle', /kestrel/i.test(await ask(early, WORD)), ways(early));
  await core.call('chats.back', { chat: id, message: question!.id });
  const after = await ask(id, WORD);
  say('back before the word', !/kestrel/i.test(after), JSON.stringify(after.slice(0, 80)));
} catch (error) {
  say(String(error), false);
} finally {
  await program.stop();
  drop(folder);
  process.exit(0);
}
