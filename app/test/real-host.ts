/**
 * A real agent on another computer, by hand: `bun run real:host [claude|codex|antigravity] [<model>]`. The other computer is a second
 * program here. It uses your login and a little of your limit.
 */
import { cpSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { statusOf } from '../src/base/chat.ts';
import { Program } from '../src/program/program.ts';
import { PROTOCOL } from '../src/program/messages.ts';
import { seal } from '../src/program/releases.ts';
import { chatOf, drop, freePort, releases, Remote, startCore, temp, textOf, until } from './help.ts';

const [, , agent = 'claude', model] = process.argv;
const folder = temp();
const say = (what: string, ok: boolean, more = '') => console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} ${more}`);
const { one } = await releases(folder);
const versionOf = (version: string) => {
  const at = path.join(folder, version);
  cpSync(one, at, { recursive: true });
  writeFileSync(path.join(at, 'release.json'), JSON.stringify({ version, protocol: PROTOCOL }));
  seal(at, null);
  return at;
};
const home = path.join(folder, 'server');
const server = new Program({ home, release: versionOf('1.0.0'), port: await freePort(), unsigned: true, serve: { name: 'box', folder } });
await server.start();
const { link } = await new Remote(server.url, server.token).call<{ link: string }>('devices.link');
let desk = await startCore({ release: one, version: '1.0.0', home: path.join(folder, 'desk'), hosts: true });
const call = async <T,>(host: string | null, action: string, args: unknown): Promise<T> => {
  const response = await fetch(`${desk.url}/call`, { method: 'POST', headers: { 'x-token': 'owner', 'x-call': `${Math.random()}` }, body: JSON.stringify({ action, args, host }) });
  const { result, error } = (await response.json()) as { result: T; error?: string };
  if (error) throw new Error(error);
  return result;
};
const states = () => new Remote(desk.url, 'owner').states();
const online = (id: string) => until('the host', async () => (await states())['base.hosts'].some((h: any) => h.id === id && h.state === 'online'), 30_000);
try {
  const host = await call<string>(null, 'hosts.add', { link });
  await online(host);
  const chat = await call<string>(host, 'chats.create', { folder, title: 'Far', agent: `${agent}.agent`, wants: model ? { model } : {} });
  const there = chat.split('~')[1]!;
  const ended = () => until('the end', () => ['idle', 'failed'].includes(statusOf(chatOf(home, there))) && chatOf(home, there).messages.at(-1)?.role === 'agent', 90_000);
  await call(null, 'chats.send', { chat, text: 'Remember the word kestrel. Then write the numbers from 1 to 200, separated by single spaces, and nothing else.' });
  await until('the first numbers', () => /\b5 6/.test(textOf(chatOf(home, there))), 60_000);
  // The desktop comes with a newer version: the server is brought to it while its agent answers.
  await desk.stop();
  desk = await startCore({ release: versionOf('1.1.0'), version: '1.1.0', home: path.join(folder, 'desk'), hosts: true });
  await until('the new version there', () => server.releases.current.version === '1.1.0', 60_000);
  const during = statusOf(chatOf(home, there)) === 'working';
  await ended();
  const numbers = (textOf(chatOf(home, there)).match(/\d+/g) ?? []).map(Number);
  say('the server is brought to the version of the desktop under an answer', numbers.join() === Array.from({ length: 200 }, (_, i) => i + 1).join(), during ? 'while it worked' : 'after the answer');
  await online(host);
  await call(null, 'chats.send', { chat, text: 'Which word did I ask you to remember? That word only.' });
  await until('the answer', () => chatOf(home, there).messages.filter((m) => m.role === 'user').length === 2);
  await ended();
  say('it remembers', /kestrel/i.test(textOf(chatOf(home, there))), JSON.stringify(textOf(chatOf(home, there)).slice(0, 80)));
} catch (error) {
  say(String(error), false);
} finally {
  await desk.stop();
  await server.stop();
  drop(folder);
  process.exit(0);
}
