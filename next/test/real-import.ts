/**
 * Whether a chat of the program of an agent goes on as a copy that remembers, by hand:
 * `bun run real:import [claude|codex] [<model>]`. It uses your login and a little of your limit. Your own chats are not looked at.
 */
import path from 'node:path';
import { statusOf } from '../src/base/chat.ts';
import { chatOf, drop, linesOf, releases, startCore, temp, textOf, until } from './help.ts';

const [, , agent = 'claude', model] = process.argv;
const folder = temp();
const { one: release } = await releases(folder);
const say = (what: string, ok: boolean, more = '') => console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} ${more}`);
const begin = async (name: string) => {
  const home = path.join(folder, name);
  const { owner, stop } = await startCore({ release, home, moves: path.join(folder, 'moves') });
  const ask = async (chat: string, text: string) => {
    const before = chatOf(home, chat).messages.length;
    await owner.call('chats.send', { chat, text });
    await until('the answer', () => chatOf(home, chat).messages.length >= before + 2 && !['working', 'asks'].includes(statusOf(chatOf(home, chat))), 90_000);
    return textOf(chatOf(home, chat)) || String(chatOf(home, chat).messages.at(-1)?.error);
  };
  return { home, owner, stop, ask, ways: (chat: string) => linesOf(home, chat).flatMap((l) => l.events.flatMap((e) => (e.type === 'out' && e.what === 'session' ? [e.how] : []))) };
};
try {
  const first = await begin('first');
  const made = await first.owner.call<string>('chats.create', { folder, title: 'x', agent: `${agent}.agent`, wants: model ? { model } : {} });
  await first.ask(made, 'Remember the word kestrel. Answer only: ok');
  const session = chatOf(first.home, made).session!;
  const second = await begin('second');
  const copy = await second.owner.call<string>('import.open', { agent: `${agent}.agent`, id: session });
  say('a copy remembers', /kestrel/i.test(await second.ask(copy, 'Which word did I ask you to remember? That word only. And from now on remember walrus, too.')), second.ways(copy).join());
  await second.stop();
  say('the original does not know the copy', !/walrus/i.test(await first.ask(made, 'Did I tell you about any animal of the sea? Name it, or say no.')), textOf(chatOf(first.home, made)));
  // To another core with the same login, as from the desktop to DevTools.
  const link = await first.owner.call<string>('chats.offer', { chat: made });
  const third = await begin('third');
  await third.owner.call('chats.receive', { link });
  say('a chat that was moved remembers', /kestrel/i.test(await third.ask(made, 'Which word did I ask you to remember at the very beginning? That word only.')), third.ways(made).join());
  await third.stop();
  await first.stop();
} catch (error) {
  say(String(error), false);
} finally {
  drop(folder);
  process.exit(0);
}
