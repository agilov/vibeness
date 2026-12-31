/**
 * One real agent asks another one, by hand: `bun test/real-guests.ts [claude|codex|antigravity] [<whom>]`. It uses your logins and a little of
 * your limits.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { statusOf, type ChatSummary } from '../src/base/chat.ts';
import { Program } from '../src/program/program.ts';
import { chatOf, drop, freePort, releases, Remote, temp, textOf } from './help.ts';

const [, , agent = 'claude', whom = 'codex'] = process.argv;
const folder = temp();
const home = path.join(folder, 'home');
const { one } = await releases(folder);
const program = new Program({ unsigned: true, home, release: one, port: await freePort(), log: (t) => console.log('[program]', t) });
await program.start();
const core = new Remote(program.url, program.token);
writeFileSync(path.join(folder, 'word.txt'), 'heron\n');
const say = (what: string, ok: boolean, more = '') => console.log(`${ok ? 'ok  ' : 'FAIL'} ${agent} asks ${whom}: ${what} ${more}`);
const allowed: string[] = [];
const chats = async () => (await core.states())['base.chats'] as ChatSummary[];
/** Until it rests, and allows what is asked for once. */
const settle = async (id: string, ms = 110_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(300)) {
    for (const c of [id, ...(await chats()).filter((s) => s.aside === id).map((s) => s.id)])
      for (const a of chatOf(home, c).asks) {
        allowed.push(`${c === id ? agent : whom}: ${a.title}`);
        await core.call('chats.answer', { chat: c, rpc: a.rpc, option: a.options.find((o) => o.kind === 'allow_once')?.id ?? null });
      }
    if (!['working', 'asks'].includes(statusOf(chatOf(home, id)))) return;
  }
  throw new Error('Timed out');
};
let id = '';
try {
  id = await core.call<string>('chats.create', { folder, title: 'Ask', agent: `${agent}.agent`, wants: agent === 'claude' ? { model: 'haiku' } : {} });
  await core.call('chats.send', { chat: id, text: `Ask the agent ${whom}, with the tool of Vibeness for that, which word stands in the file word.txt of this folder. Do not read the file yourself. Then tell me the word.` });
  await settle(id);
  const [guest] = (await chats()).filter((c) => c.aside === id);
  say('it has asked', guest?.agent === `${whom}.agent`, `allowed: ${allowed.join(', ') || 'nothing'}`);
  say('it knows the answer', /heron/i.test(textOf(chatOf(home, id))), JSON.stringify(textOf(chatOf(home, id)).slice(0, 160)));
  say('the other one has said it', guest !== undefined && /heron/i.test(textOf(chatOf(home, guest.id))));
} catch (error) {
  say(String(error), false, JSON.stringify(id && chatOf(home, id).messages.at(-1)).slice(0, 1_500));
} finally {
  await program.stop();
  drop(folder);
  process.exit(0);
}
