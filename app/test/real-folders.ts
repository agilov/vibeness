/** A chat with a second folder, by hand: `bun test/real-folders.ts [claude|codex|antigravity]`. It uses your login and a little of your limit. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { chatOf, drop, repository, startCore, statusIn, temp, textOf, until } from './help.ts';

const agent = process.argv[2] ?? 'claude';
const folder = temp();
const home = path.join(folder, 'home');
const running = await startCore({ release: await buildRelease(path.join(folder, 'r'), '1'), home, agent: undefined });
const { owner } = running;
const say = (what: string, ok: boolean, more = '') => console.log(`${ok ? 'ok  ' : 'FAIL'} ${agent}: ${what} ${more}`);
const shop = repository(path.join(folder, 'shop'));
const other = path.join(folder, 'library');
mkdirSync(other);
writeFileSync(path.join(other, 'word.txt'), 'pomegranate\n');
const chat = await owner.call<string>('chats.create', { folder: shop, folders: [other], title: 'Two', agent: `${agent}.agent` });
const ask = async (text: string) => {
  const before = chatOf(home, chat).messages.length;
  await owner.call('chats.send', { chat, text });
  await until('the answer', async () => {
    const [question] = chatOf(home, chat).asks;
    if (question) await owner.call('chats.answer', { chat, rpc: question.rpc, option: question.options.find((o) => o.kind === 'allow_once')?.id ?? null });
    return statusIn(home, chat) === 'idle' && chatOf(home, chat).messages.length >= before + 2;
  }, 100_000);
};
try {
  await ask('In your other folder there is word.txt. Write the word in it backwards into a new file back.txt beside it, and answer with the word.');
  say('it reads and writes there', existsSync(path.join(other, 'back.txt')) && readFileSync(path.join(other, 'back.txt'), 'utf8').trim() === 'etanargemop', JSON.stringify(textOf(chatOf(home, chat)).slice(-120)));
  await owner.call('chats.work', { chat, folders: [] });
  await ask('Which word was it? Answer with the word only, use no tools.');
  say('it goes on with the same conversation after a change', /pomegranate/i.test(textOf(chatOf(home, chat))), JSON.stringify(textOf(chatOf(home, chat)).slice(-120)));
} catch (error) {
  say('', false, `${error} ${JSON.stringify(chatOf(home, chat).messages.at(-1)).slice(0, 800)}`);
} finally {
  await running.stop();
  drop(folder);
  process.exit();
}
