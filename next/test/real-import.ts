/**
 * Whether a chat brought from the older Vibeness goes on with what the real agent remembers, by hand:
 * `bun run real:import [claude|codex] [<model>]`. It uses your login and a little of your limit. Your own chats are not looked at.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { statusOf } from '../src/base/chat.ts';
import { chatOf, drop, linesOf, releases, startCore, temp, textOf, until } from './help.ts';

const [, , agent = 'claude', model] = process.argv;
const folder = temp();
const old = path.join(folder, 'old');
mkdirSync(path.join(old, 'threads'), { recursive: true });
process.env.VIBENESS_HOME = old;
const { one: release } = await releases(folder);
const say = (what: string, ok: boolean, more = '') => console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} ${more}`);
const begin = async (name: string) => {
  const home = path.join(folder, name);
  const { owner, stop } = await startCore({ release, home });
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
  await first.stop();

  const at = Date.now();
  const thread = { id: 't1', createdAt: at, updatedAt: at, customTitle: 'Old', cwd: folder, source: 'vibeness', session: { providerId: agent, sessionId: session, sessionTitle: null, model: model ?? null, mode: null, usage: null, messages: [{ id: 'u', role: 'user', createdAt: at, parts: [{ type: 'text', text: 'Remember the word' }] }, { id: 'a', role: 'assistant', createdAt: at, finishedAt: at, status: 'complete', parts: [{ type: 'text', text: 'ok' }] }] } };
  writeFileSync(path.join(old, 'threads/default.json'), JSON.stringify({ version: 1, threads: [thread] }));
  writeFileSync(path.join(old, 'profiles.json'), JSON.stringify({ activeProfileId: 'default', profiles: [{ id: 'default', name: 'Personal', color: '#8b5cf6', baseDir: folder, createdAt: at, harnesses: {} }] }));
  const second = await begin('second');
  await second.owner.call('import.look');
  await second.owner.call('import.bring', { profiles: ['default'] });
  const [brought] = await until('the chat', async () => { const all = (await second.owner.states())['base.chats']; return all.length ? all : null; });
  say('a chat of the older Vibeness goes on', /kestrel/i.test(await second.ask(brought.id, 'Which word did I ask you to remember? That word only.')), second.ways(brought.id).join());

  // As one of the program itself: a copy, and the original learns nothing of it.
  const third = await begin('third');
  const copy = await third.owner.call<string>('import.open', { agent: `${agent}.agent`, id: session });
  say('a copy remembers', /kestrel/i.test(await third.ask(copy, 'Which word did I ask you to remember? That word only. And from now on remember walrus, too.')), third.ways(copy).join());
  await third.stop();
  say('the original does not know the copy', !/walrus/i.test(await second.ask(brought.id, 'Did I tell you about any animal of the sea? Name it, or say no.')), textOf(chatOf(second.home, brought.id)));
  await second.stop();
} catch (error) {
  say(String(error), false);
} finally {
  drop(folder);
  process.exit(0);
}
