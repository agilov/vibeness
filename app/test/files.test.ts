import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { appendFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import type { ChatSummary } from '../src/base/chat.ts';
import { Program } from '../src/program/program.ts';
import { accept, AGENT, chatFile, chatOf, drop, freePort, infoOf, linesOf, Remote, saying, temp, textOf, until, writeFeature } from './help.ts';

let folder: string;
let release: string;
let home: string;
let program: Program;
let core: Remote;
beforeAll(async () => void (release = await buildRelease(path.join((folder = temp()), 'r'), '1')));
afterAll(() => drop(folder));
beforeEach(async () => {
  home = temp();
  await begin();
});
afterEach(async () => {
  await program.stop();
  drop(home);
});

async function begin() {
  program = new Program({ home, release, port: await freePort(), agent: AGENT });
  await program.start();
  core = new Remote(program.url, program.token);
}
const say = async (text: string, chat?: string) => {
  const id = chat ?? (await core.call<string>('chats.create', { folder: home, title: text }));
  await core.call('chats.send', { chat: id, text });
  await until(`an answer to ${text}`, () => textOf(chatOf(home, id)).startsWith(`${text} (`));
  return id;
};
const summary = async (id: string) => ((await core.states())['base.chats'] as ChatSummary[]).find((c) => c.id === id);
const line = (n: number, event: object, more = {}) => `${JSON.stringify({ n, at: 1, ...more, events: [event] })}\n`;

test('a damaged journal is shown as such and left alone; the other chats open', async () => {
  const [damaged, torn, good] = [await say('damaged'), await say('torn'), await say('good')];
  await program.stop();
  const file = chatFile(home, damaged);
  const n = linesOf(home, damaged).length;
  appendFileSync(file, `{"n":${n + 1},"at":1,"eve\n${line(n + 2, { type: 'text', text: 'later' })}{"n":`);
  writeFileSync(chatFile(home, torn), `nonsense\n${readFileSync(chatFile(home, torn), 'utf8')}`);
  const before = readFileSync(file, 'utf8');
  await begin();
  expect(program.running).toMatchObject({ safe: false });
  expect(await summary(damaged)).toMatchObject({ title: 'damaged', status: 'broken', error: expect.stringContaining(`line ${n + 1}`) });
  expect(await summary(torn)).toMatchObject({ status: 'broken', error: expect.stringContaining('line 1') });
  await say('more', good);
  await expect(core.call('chats.send', { chat: damaged, text: 'x' })).rejects.toThrow('cannot be read');
  await expect(core.call('chats.rename', { chat: damaged, title: 'x' })).rejects.toThrow('cannot be read');
  expect(readFileSync(file, 'utf8')).toBe(before);
});

test('an event nobody knows is passed over, a newer format is left alone', async () => {
  const [unknown, newer] = [await say('unknown'), await say('newer')];
  expect(linesOf(home, unknown)[0]).toMatchObject({ v: 1 });
  await program.stop();
  appendFileSync(chatFile(home, unknown), line(linesOf(home, unknown).length + 1, { type: 'model', name: 'x' }));
  appendFileSync(chatFile(home, newer), line(linesOf(home, newer).length + 1, { type: 'text', text: 'x' }, { v: 99 }));
  const before = readFileSync(chatFile(home, newer), 'utf8');
  await begin();
  expect(program.running).toMatchObject({ safe: false });
  await say('more', unknown);
  expect(await summary(newer)).toMatchObject({ status: 'broken', error: expect.stringContaining('newer') });
  expect(readFileSync(chatFile(home, newer), 'utf8')).toBe(before);
});

for (const text of ['{', 'null', '{"on":null,"approved":[],"choices":7}'])
  test(`damaged settings (${text}) are put aside`, async () => {
    const id = await say('hello');
    await core.call('features.set', { id: 'notes', on: false });
    await program.stop();
    writeFileSync(path.join(home, 'features.json'), text);
    await begin();
    expect(program.running).toMatchObject({ safe: false });
    expect(await infoOf(core, 'notes')).toMatchObject({ on: true });
    await say('more', id);
    const aside = readdirSync(home).find((name) => name.startsWith('features.json.damaged-'));
    expect(readFileSync(path.join(home, aside!), 'utf8')).toBe(text);
    await core.call('features.set', { id: 'notes', on: false });
    expect(await infoOf(core, 'notes')).toMatchObject({ on: false });
  });

test('a damaged cache costs only what cannot be built again', async () => {
  const user = path.join(home, 'user-features');
  for (const id of ['same', 'changed']) {
    writeFeature(user, id, saying("'hi'"));
    await accept(core, id);
  }
  await program.stop();
  for (const name of readdirSync(path.join(home, 'cache'), { recursive: true }) as string[])
    if (name.endsWith('.json')) writeFileSync(path.join(home, 'cache', name), '{');
  writeFeature(user, 'changed', saying("'ho'"));
  await begin();
  expect(program.running).toMatchObject({ safe: false });
  expect(await infoOf(core, 'same')).toMatchObject({ on: true, needs: null, hash: expect.any(String) });
  expect(await infoOf(core, 'changed')).toMatchObject({ needs: 'changed', hash: null });
});
