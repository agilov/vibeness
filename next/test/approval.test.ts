import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { statusOf } from '../src/base/chat.ts';
import { Program } from '../src/program/program.ts';
import { accept, AGENT, chatOf, drop, freePort, infoOf, Remote, saying, startCore, temp, textOf, until, writeFeature } from './help.ts';

let folder: string;
let release: string;
let home: string;
let user: string;
beforeAll(async () => void (release = await buildRelease(path.join((folder = temp()), 'r'), '1')));
afterAll(() => drop(folder));
beforeEach(() => void (user = path.join((home = temp()), 'user-features')));
let stop: (() => Promise<unknown>) | null = null;
afterEach(async () => {
  await stop?.();
  stop = null;
  drop(home);
});

test('what was approved stays approved in the next release, and is built for it', async () => {
  const program = new Program({ unsigned: true, home, release, port: await freePort(), agent: AGENT });
  await program.start();
  stop = () => program.stop();
  const core = new Remote(program.url, program.token);
  const ask = async (id: string) => {
    const chat = await core.call<string>('chats.create', { folder: home, title: id });
    await core.call('chats.send', { chat, text: `tool ${id}_say` });
    await until('the answer', () => chatOf(home, chat).messages.length === 2 && statusOf(chatOf(home, chat)) === 'idle');
    return textOf(chatOf(home, chat));
  };
  for (const id of ['mine', 'other']) {
    writeFeature(user, id, saying(`'one ' + globalThis.sdk`));
    await accept(core, id);
  }
  await core.call('features.customize', { id: 'notes' });
  writeFeature(user, 'other', saying(`'two ' + globalThis.sdk`));
  await until('the change', async () => (await infoOf(core, 'other'))?.needs === 'changed');

  const next = path.join(folder, 'next');
  cpSync(release, next, { recursive: true });
  const sdk = path.join(next, 'sdk', 'core.js');
  writeFileSync(sdk, `globalThis.sdk = 'new';\n${readFileSync(sdk, 'utf8')}`);
  expect(await program.use(next)).toBe(true);
  expect(await infoOf(core, 'mine')).toMatchObject({ on: true, needs: null });
  expect(await infoOf(core, 'notes')).toMatchObject({ customized: true, needs: null });
  expect(await ask('mine')).toBe('one new');
  // Not approved, so the version before goes on.
  expect(await infoOf(core, 'other')).toMatchObject({ on: true, needs: 'changed' });
  expect(await ask('other')).toStartWith('one');
}, 15_000);

test('every imported file belongs to what is approved', async () => {
  writeFeature(user, 'lib', { 'api.ts': "export { word } from './word';", 'word.ts': "export const word = 'a';", 'core.ts': 'export default () => {};' });
  writeFeature(user, 'mine', { ...saying('word + own + pack', "import { word } from '@features/lib'; import { own } from './own'; import pack from 'pack';"), 'own.ts': "export const own = 'b';" });
  mkdirSync(path.join(user, 'mine/node_modules/pack'), { recursive: true });
  writeFileSync(path.join(user, 'mine/node_modules/pack/index.js'), "module.exports = 'c';");
  const running = await startCore({ release, home });
  ({ stop } = running);
  await accept(running.owner, 'mine');
  expect((await running.say('tool mine_say')).answer).toBe('abc');
  for (const [file, text] of [
    ['lib/api.ts', "export const word = 'x';"],
    ['lib/word.ts', "export const word = 'y';"],
    ['mine/own.ts', "export const own = 'x';"],
    ['mine/node_modules/pack/index.js', "module.exports = 'x';"],
    ['mine/feature.json', JSON.stringify({ id: 'mine', name: 'mine', api: 1, clients: ['project'] })],
  ] as const) {
    const at = path.join(user, file);
    const before = readFileSync(at, 'utf8');
    if (file === 'lib/word.ts') writeFileSync(path.join(user, 'lib/api.ts'), "export { word } from './word';");
    writeFileSync(at, text);
    await until(`${file} to be noticed`, async () => (await running.info('mine'))?.needs === 'changed');
    // Not even its rights change.
    expect(await running.info('mine')).toMatchObject({ clients: ['owner'] });
    expect((await running.say('tool mine_say')).answer).toBe('abc');
    writeFileSync(at, before);
    await until(`${file} to be as before`, async () => (await running.info('mine'))?.needs === null);
  }
}, 20_000);

test('an import from outside is refused, however it is written', async () => {
  mkdirSync(user, { recursive: true });
  writeFileSync(path.join(home, 'outside.ts'), "export const word = 'x';");
  writeFeature(user, 'dots', saying('word', "import { word } from '../../outside.ts';"));
  writeFeature(user, 'neighbour', saying('word', "import { word } from '../dots/more.ts';"));
  writeFileSync(path.join(user, 'dots/more.ts'), "export const word = 'x';");
  writeFeature(user, 'link', saying('word', "import { word } from './word.ts';"));
  symlinkSync(path.join(home, 'outside.ts'), path.join(user, 'link/word.ts'));
  const running = await startCore({ release, home });
  ({ stop } = running);
  for (const id of ['dots', 'neighbour', 'link']) expect(await running.info(id)).toMatchObject({ needs: 'broken', error: expect.stringContaining('outside') });
});

test('only the version that the user saw can be approved', async () => {
  const running = await startCore({ release, home });
  ({ stop } = running);
  const { owner, info, say } = running;
  writeFeature(user, 'mine', saying("'seen'"));
  const seen = await until('the feature', () => info('mine'));
  expect(seen).toMatchObject({ needs: 'new', offered: expect.any(String) });
  writeFeature(user, 'mine', saying("'swapped'"));
  await expect(owner.call('features.accept', { id: 'mine', origin: 'user', hash: seen.offered })).rejects.toThrow('changed');
  await expect(owner.call('features.accept', { id: 'mine', origin: 'user' })).rejects.toThrow('changed');
  expect((await say('tools')).answer).not.toContain('mine');
  // The refusal brings the new version to the window.
  expect(await info('mine')).toMatchObject({ on: false, needs: 'new' });
  expect((await info('mine'))!.offered).not.toBe(seen.offered);
  await accept(owner, 'mine');
  expect((await say('tool mine_say')).answer).toBe('swapped');
  expect(await info('mine')).toMatchObject({ needs: null, offered: null });
});
