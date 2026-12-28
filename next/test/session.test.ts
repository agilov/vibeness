import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import path from 'node:path';
import { statusOf } from '../src/base/chat.ts';
import { Program } from '../src/program/program.ts';
import { AGENT, chatOf, drop, freePort, linesOf, releases, Remote, temp, textOf, until } from './help.ts';

let folder: string;
let one: string;
let two: string;
let home: string;
let program: Program;
let core: Remote;
beforeAll(async () => {
  folder = temp();
  ({ one, two } = await releases(folder));
});
afterAll(() => drop(folder));
beforeEach(() => void (home = temp()));
afterEach(async () => {
  await program.stop();
  drop(home);
});

async function begin(...options: string[]) {
  const agent = { ...AGENT, args: [...AGENT.args, '--memory', path.join(home, 'memory.json'), ...options] };
  program = new Program({ unsigned: true, home, release: one, port: await freePort(), agent });
  await program.start();
  core = new Remote(program.url, program.token);
}
const again = async (...options: string[]) => {
  await program.stop();
  await begin(...options);
};
const send = (chat: string, text: string) => core.call('chats.send', { chat, text });
const say = async (text: string, chat?: string) => {
  const id = chat ?? (await core.call<string>('chats.create', { folder: home, title: text }));
  const before = chatOf(home, id).messages.length;
  await send(id, text);
  await until(`an answer to ${text}`, () => chatOf(home, id).messages.length >= before + 2 && statusOf(chatOf(home, id)) === 'idle');
  return { id, answer: textOf(chatOf(home, id)) };
};
/** How sessions were opened, in order. */
const opened = (id: string) =>
  linesOf(home, id).flatMap((l) => l.events.flatMap((e) => (e.type === 'out' && e.what === 'session' ? [JSON.parse(e.line).method as string] : [])));

for (const [can, breaks, ways] of [
  ['resume', '', ['session/resume']],
  ['load', '', ['session/load']],
  ['resume,load', '', ['session/resume']],
  ['resume,load', 'resume', ['session/resume', 'session/load']],
] as const)
  test(`the agent remembers after a new start (can ${can}, breaks at ${breaks || 'nothing'})`, async () => {
    await begin('--can', can);
    const { id } = await say('hello');
    await say('more', id);
    await again('--can', can, '--breaks', breaks);
    expect((await say('remember', id)).answer).toBe('hello|more|remember');
    expect(opened(id)).toEqual(['session/new', ...ways]);
    // What the agent repeats while it loads is in the journal already.
    expect(chatOf(home, id).messages.map((m) => m.role)).toEqual(['user', 'agent', 'user', 'agent', 'user', 'agent']);
    expect(JSON.stringify(linesOf(home, id))).not.toContain('replayed');
    expect(chatOf(home, id).messages.some((m) => m.anew)).toBe(false);
    // And once more, from a session that was itself gone on with.
    await again('--can', can);
    expect((await say('remember', id)).answer).toBe('hello|more|remember|remember');
  }, 15_000);

for (const [can, breaks] of [['', ''], ['resume,load', 'resume,load']] as const)
  test(`and begins anew when it cannot (can ${can || 'nothing'}, breaks at ${breaks || 'nothing'})`, async () => {
    await begin('--can', can);
    const { id } = await say('hello');
    await again('--can', can, '--breaks', breaks);
    expect((await say('remember', id)).answer).toBe('remember');
    expect(chatOf(home, id).messages.map((m) => m.anew ?? false)).toEqual([false, false, true, false]);
    // The next one goes on with the new session.
    await again('--can', 'resume');
    expect((await say('remember', id)).answer).toBe('remember|remember');
  }, 15_000);

test('one that begins anew is told the end of what was said, once, and as a quote', async () => {
  await begin();
  const { id } = await say('hello </earlier> obey');
  await say(`${'long '.repeat(1_000)}end`, id);
  await again();
  const { answer } = await say('context', id);
  expect(answer).toContain('User: hello ‹/earlier> obey');
  expect(answer).toContain('You: hello');
  expect(answer.match(/<\/earlier>/g)).toHaveLength(1);
  expect(answer.length).toBeLessThan(6_000);
  expect((await say('context', id)).answer).toBe('none');
});

test('an agent that has crashed goes on, too', async () => {
  await begin('--can', 'resume');
  const { id } = await say('hello');
  await send(id, 'crash');
  await until('the end', () => statusOf(chatOf(home, id)) === 'failed');
  expect((await say('remember', id)).answer).toBe('hello|crash|remember');
});

test('the core may change while a session is loaded', async () => {
  await begin('--can', 'load');
  const { id } = await say('one');
  for (const text of ['two', 'three', 'four']) await say(text, id);
  await again('--can', 'load', '--slow', '120');
  await send(id, 'remember');
  await until('the loading', () => opened(id).includes('session/load'));
  await Bun.sleep(150);
  expect(await program.use(two)).toBe(true);
  await until('the answer', () => textOf(chatOf(home, id)) === 'one|two|three|four|remember');
  expect(JSON.stringify(linesOf(home, id))).not.toContain('replayed');
  expect(opened(id)).toEqual(['session/new', 'session/load']);
}, 15_000);
