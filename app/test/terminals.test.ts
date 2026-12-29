import { afterAll, beforeAll, expect, test } from 'bun:test';
import path from 'node:path';
import { statusOf } from '../src/base/chat.ts';
import { Program } from '../src/program/program.ts';
import { accept, AGENT, chatOf, drop, freePort, releases, Remote, temp, textOf, until, writeFeature } from './help.ts';

let folder: string;
let home: string;
let two: string;
let program: Program;
let owner: Remote;
beforeAll(async () => {
  folder = temp();
  home = path.join(folder, 'home');
  const built = await releases(folder);
  two = built.two;
  program = new Program({ unsigned: true, home, release: built.one, port: await freePort(), agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'] } });
  await program.start();
  owner = new Remote(program.url, program.token);
  writeFeature(path.join(home, 'user-features'), 'shell', {
    'core.ts': `import { feature } from '@vibeness/sdk/internal';
      export default feature((v) => {
        v.action('open', (_, __, profile) => v.terminals.open({ profile, folder: ${JSON.stringify(folder)}, cols: 90, rows: 20 }));
        for (const name of ['write', 'resize', 'close', 'has']) v.action(name, (args: any) => (v.terminals as any)[name](...args));
        v.stream('said', ({ id, after }: any, send) => v.terminals.follow(id, after, send));
        v.stream('late', async (_: any, send) => { await new Promise((r) => setTimeout(r, 100)); const t = setInterval(() => send('tick'), 10); return () => clearInterval(t); });
      });`,
  });
  await accept(owner, 'shell');
}, 30_000);
afterAll(async () => {
  await program.stop();
  drop(folder);
});

/** A window: one connection, and everything it follows. */
function open(token = program.token) {
  const window = `w${Math.random()}`;
  const stop = new AbortController();
  const got: any[] = [];
  const ready = Promise.withResolvers<void>();
  void (async () => {
    const response = await fetch(`${program.url}/events?window=${window}&token=${token}`, { signal: stop.signal });
    let text = '';
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      text += new TextDecoder().decode(chunk);
      const lines = text.split('\n\n');
      text = lines.pop()!;
      for (const line of lines) {
        const data = /^data: (.*)$/m.exec(line)?.[1];
        const message = data && JSON.parse(data);
        if (message?.type === 'ready') ready.resolve();
        if (message?.type === 'part') got.push(message);
      }
    }
  })().catch(() => {});
  const client = new Remote(program.url, token);
  const follow = (part: number, name: string, args: unknown) => client.call('base.follow', { window, part, name, args });
  const said = (part: number) => got.filter((m) => m.part === part).map((m) => m.data);
  return { window, ready: ready.promise, follow, unfollow: (part: number) => client.call('base.unfollow', { window, part }), said, close: () => stop.abort() };
}
const textIn = (lines: any[]) => lines.map((l) => l.line ?? '').join('');

test('a shell of the user stays while the core changes, and has the logins of its profile', async () => {
  const work = await owner.call<string>('profiles.add', { name: 'Work' });
  await owner.call('settings.set', { feature: 'claude', name: 'login', value: 'own' }, work);
  const id = await owner.call<string>('shell.open', {}, work);
  let window = open();
  await window.ready;
  await window.follow(1, 'shell.said', { id, after: 0 });
  await owner.call('shell.write', [id, 'export KEPT=yes; echo "size $(stty size)"; echo "login $CLAUDE_CONFIG_DIR."\n']);
  await until('the size', () => textIn(window.said(1)).includes('size 20 90'));
  await until('the login', () => textIn(window.said(1)).replace(/[\r\n]/g, '').includes(`${work}/private/claude.`));
  await owner.call('shell.resize', [id, 70, 15]);
  const pid = program.running!.pid;
  expect(await program.use(two)).toBe(true);
  expect(program.running!.pid).not.toBe(pid);
  window.close();
  window = open();
  await window.ready;
  await window.follow(1, 'shell.said', { id, after: 0 });
  // What was said before is still there, and it is the same shell.
  await until('what was said before', () => textIn(window.said(1)).includes('size 20 90'));
  await owner.call('shell.write', [id, 'echo "kept $KEPT, $(stty size)"\n']);
  await until('the same shell', () => textIn(window.said(1)).includes('kept yes, 15 70'));
  await owner.call('shell.write', [id, 'exit 3\n']);
  await until('its end', () => window.said(1).at(-1)?.gone === 'Ended (3)');
  await owner.call('shell.close', [id]);
  expect(await owner.call('shell.has', [id])).toBe(false);
  // The same way does not lead to agents.
  for (const name of ['write', 'close', 'has']) await expect(owner.call(`shell.${name}`, ['some-agent', ''])).rejects.toThrow('not a terminal');
  window.close();
}, 20_000);

test('a terminal remembers only the last of what it has said', async () => {
  const id = await owner.call<string>('shell.open', {});
  await owner.call('shell.write', [id, 'i=0; while [ $i -lt 9000 ]; do echo "line $i ........................................"; i=$((i+1)); done; echo finished-$i\n']);
  const window = open();
  await window.ready;
  await window.follow(1, 'shell.said', { id, after: 0 });
  await until('the end', () => textIn(window.said(1)).includes('finished-9000'), 15_000);
  await window.follow(2, 'shell.said', { id, after: 0 });
  await until('it again', () => textIn(window.said(2)).includes('finished-9000'));
  expect(textIn(window.said(2)).length).toBeLessThan(210_000);
  // Both go on to hear.
  await owner.call('shell.write', [id, 'echo for-both\n']);
  await until('both', () => [1, 2].every((part) => textIn(window.said(part)).split('for-both').length === 3));
  await owner.call('shell.close', [id]);
  window.close();
}, 20_000);

test('one connection brings many chats, each to its end, and only to its window', async () => {
  const chats = await Promise.all([1, 2, 3].map(() => owner.call<string>('chats.create', { folder, title: 'x' })));
  const window = open();
  await window.ready;
  await Promise.all(chats.map((chat, i) => window.follow(i, 'chats.journal', { chat, after: 0 })));
  await window.unfollow(1);
  for (const chat of chats) await owner.call('chats.rename', { chat, title: 'y' });
  await until('the news', () => window.said(0).length === 2 && window.said(2).length === 2);
  expect(window.said(1)).toHaveLength(1);
  // Another client may not listen in, nor send its own things there.
  await expect(new Remote(program.url, 'guess').call('base.follow', { window: window.window, part: 9, name: 'chats.journal', args: { chat: chats[0], after: 0 } })).rejects.toThrow('Unknown');
  await expect(window.follow(9, 'chats.journal', { chat: 'none', after: 0 })).rejects.toThrow('no such chat');
  await expect(window.follow(9, 'shell.nothing', {})).rejects.toThrow('no stream');
  await expect(owner.call('base.follow', { window: 'elsewhere', part: 1, name: 'chats.journal', args: {} })).rejects.toThrow('no connection');
  // It goes away while the stream is still beginning.
  void window.follow(5, 'shell.late', {}).catch(() => {});
  await Bun.sleep(30);
  await window.unfollow(5);
  await Bun.sleep(150);
  expect(window.said(5)).toEqual([]);
  window.close();
});

test('commands are known before the first message of the next chat', async () => {
  const chat = await owner.call<string>('chats.create', { folder, title: 'x' });
  await owner.call('chats.send', { chat, text: 'hello' });
  await until('the commands', () => chatOf(home, chat).commands.length === 2);
  expect(chatOf(home, chat).commands[0]).toEqual({ name: 'compact', about: 'Make room', hint: 'what to keep' });
  await until('the offer', async () => (await owner.states())['base.agents'][0].commands.length === 2);
  expect((await owner.states())['base.agents'][0].options).toHaveLength(3);
});

test('what waits can be taken back or go first; texts go along', async () => {
  const chat = await owner.call<string>('chats.create', { folder, title: 'x' });
  const send = (text: string, chips?: object[]) => owner.call('chats.send', { chat, text, chips });
  await send('count 500 10');
  await until('the answer to begin', () => textOf(chatOf(home, chat)).startsWith('1 2'));
  for (const text of ['a', 'b', 'c']) await send(text);
  const [a, b, c] = chatOf(home, chat).waiting;
  expect(await owner.call('chats.take', { chat, message: b })).toBe(true);
  await owner.call('chats.now', { chat, message: c });
  await until('the rest', () => statusOf(chatOf(home, chat)) === 'idle');
  expect(chatOf(home, chat).messages.filter((m) => m.role === 'user').map((m) => m.id).slice(1)).toEqual([c!, a!]);
  expect(await owner.call('chats.take', { chat, message: a })).toBe(false);
  await send('look', [{ kind: 'file', name: 'my notes.md', type: 'text/plain', data: Buffer.from('a "quoted"\nПривет').toString('base64') }]);
  await until('the text', () => textOf(chatOf(home, chat)) === 'attachment:///my%20notes.md: a "quoted"\nПривет');
  await expect(send('x', [{ kind: 'file', name: 'x', type: 'text/plain', data: Buffer.from([0xff, 0xfe, 0x00]).toString('base64') }])).rejects.toThrow('not a text');
  // Words that look like the place of a file are only words.
  await send('look "data":"vibeness-file:00000000000000000000000000000000"');
  await until('an answer', () => statusOf(chatOf(home, chat)) === 'idle' && textOf(chatOf(home, chat)) === 'no picture');
});
