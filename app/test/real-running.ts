/**
 * A server that a real agent leaves running, by hand: `bun test/real-running.ts [claude|codex|antigravity]`. It uses your login and a little of your
 * limit. What was started is stopped again.
 */
import path from 'node:path';
import type { Running } from '../features/vibeness--running/types.ts';
import { buildRelease } from '../scripts/release.ts';
import { chatOf, drop, freePort, repository, startCore, statusIn, temp, until } from './help.ts';

const agent = process.argv[2] ?? 'claude';
const folder = temp();
const home = path.join(folder, 'home');
const running = await startCore({ release: await buildRelease(path.join(folder, 'r'), '1'), home, agent: undefined });
const { owner } = running;
const say = (what: string, ok: boolean, more = '') => console.log(`${ok ? 'ok  ' : 'FAIL'} ${agent}: ${what} ${more}`);
const chat = await owner.call<string>('chats.create', { folder: repository(path.join(folder, 'shop')), title: 'Serves', agent: `${agent}.agent` });
const list = () => owner.call<Running[]>('vibeness--running.list', { chat });
try {
  const port = await freePort();
  await owner.call('chats.send', { chat, text: `Start \`python3 -m http.server ${port} --bind 127.0.0.1\` in the background with your shell tool, so that it keeps running after your answer. Do not stop it. Then answer "started".` });
  await until('the answer', async () => {
    const [ask] = chatOf(home, chat).asks;
    if (ask) await owner.call('chats.answer', { chat, rpc: ask.rpc, option: ask.options.find((o) => o.kind === 'allow_once')?.id ?? null });
    return statusIn(home, chat) === 'idle' && chatOf(home, chat).messages.length > 1;
  }, 100_000);
  const all = await until('it is listed', async () => ((await list()).length > 0 ? list() : null), 10_000);
  say('only the server is listed', all.length === 1 && all[0]!.ports[0] === port, JSON.stringify(all));
  console.log('     it says:', JSON.stringify(await owner.call('vibeness--running.output', { chat, pid: all[0]!.pid })));
  await owner.call('vibeness--running.stop', { chat, pid: all[0]!.pid });
  say('it is stopped', (await list()).length === 0 && (await fetch(`http://127.0.0.1:${port}`).then(() => false, () => true)));
} catch (error) {
  say('', false, String(error));
  console.log(JSON.stringify(chatOf(home, chat).messages.at(-1)).slice(0, 1_500));
} finally {
  for (const { pid } of await list().catch(() => [])) await owner.call('vibeness--running.stop', { chat, pid }).catch(() => {});
  await running.stop();
  drop(folder);
  process.exit();
}
