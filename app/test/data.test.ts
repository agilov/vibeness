import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { accept, drop, startCore, temp, until, writeFeature } from './help.ts';

let folder: string;
let release: string;
let home: string;
let stop: (() => Promise<unknown>) | null = null;
beforeAll(async () => void (release = await buildRelease(path.join((folder = temp()), 'r'), '1')));
afterAll(() => drop(folder));
beforeEach(() => void (home = temp()));
afterEach(async () => {
  await stop?.();
  stop = null;
  drop(home);
});

/** Keeps a list. In format 2 its entries are objects, in format 3 they have a mark. */
const version = (steps: string[], entry: string) => ({
  'core.ts': `import { feature } from '@vibeness/sdk';
    export default feature((v) => {
      const list = v.state<any[]>('list', [], { steps: [${steps.join(', ')}] });
      const own = v.stateOf<any[]>('own', [], { steps: [${steps.join(', ')}] });
      v.action('add', ({ text }: any, _, profile) => { list.set([...list.get(), ${entry}]); own(profile).set([...own(profile).get(), ${entry}]); });
    });`,
});
const TO_2 = '(old) => old.map((text) => ({ text }))';
const TO_3 = '(old) => old.map((o) => ({ ...o, done: false }))';
const V1 = version([], 'text');
const V2 = version([TO_2], '{ text }');
const V3 = version([TO_2, TO_3], '{ text, done: false }');

async function begin() {
  const running = await startCore({ release, home });
  ({ stop } = running);
  const { owner, info } = running;
  let nth = 0;
  const use = async (files: Record<string, string>) => {
    // Another text each time, so that also the same version is offered as a change.
    writeFeature(path.join(home, 'user-features'), 'mine', { 'core.ts': `${files['core.ts']}\n// ${++nth}` });
    await until('the version', async () => (await info('mine'))?.offered);
    await accept(owner, 'mine');
  };
  const list = async (name = 'list') => (await owner.states())[`mine.${name}`];
  return { ...running, use, list, add: (text: string, profile?: string) => owner.call('mine.add', { text }, profile) };
}
const at = (name = '') => path.join(home, 'data/features/mine', name);

test('data goes through every step, for each profile', async () => {
  const { owner, use, list, add } = await begin();
  const work = await owner.call<string>('profiles.add', { name: 'Work' });
  await use(V1);
  await add('a');
  await add('b', work);
  await use(V3);
  expect(await list()).toEqual([{ text: 'a', done: false }, { text: 'b', done: false }]);
  expect(await list('own')).toEqual([{ text: 'a', done: false }]);
  expect(await list(`own@${work}`)).toEqual([{ text: 'b', done: false }]);
  expect(JSON.parse(readFileSync(at('list.v1.json'), 'utf8'))).toEqual({ v: 1, value: ['a', 'b'] });
});

test('going back uses the data from before, says so, and loses nothing', async () => {
  const { use, list, add, info } = await begin();
  await use(V1);
  await add('a');
  await use(V2);
  await add('b');
  await use(V1);
  expect(await list()).toEqual(['a']);
  expect((await info('mine'))!.error).toContain('from before the update');
  const aside = readdirSync(at()).find((name) => /^list\.v2-\d+\.json$/.test(name))!;
  expect(JSON.parse(readFileSync(at(aside), 'utf8')).value).toEqual([{ text: 'a' }, { text: 'b' }]);
  await add('c');
  await use(V2);
  // What was done last counts.
  expect(await list()).toEqual([{ text: 'a' }, { text: 'c' }]);
  expect((await info('mine'))!.error).toBeNull();
});

test('data that is not understood is left alone, and only its feature does not run', async () => {
  const { owner, use, list, info, add } = await begin();
  await use(V1);
  await add('a');
  const kept = () => readFileSync(at('list.json'), 'utf8');
  const before = kept();
  await use(version(["() => { throw new Error('no idea'); }"], 'text'));
  expect((await info('mine'))!.error).toContain('is as it was: no idea');
  expect(kept()).toBe(before);
  // From a newer version, without a copy: it came from another computer.
  writeFileSync(at('list.json'), JSON.stringify({ v: 7, value: 'of the future' }));
  await use(V2);
  expect((await info('mine'))!.error).toContain('newer version');
  writeFileSync(at('list.json'), '[1, 2');
  await use(V1);
  expect((await info('mine'))!.error).toContain('damaged');
  expect(kept()).toBe('[1, 2');
  await owner.call('notes.add', { text: 'the others work' });
  expect(await list()).toBeUndefined();
});

test('data from before there were formats is format 1', async () => {
  mkdirSync(path.join(home, 'data/features/notes'), { recursive: true });
  writeFileSync(path.join(home, 'data/features/notes/all.json'), '["old"]');
  const { owner } = await begin();
  await owner.call('notes.add', { text: 'new' });
  expect((await owner.states())['notes.all']).toEqual(['old', 'new']);
  expect(existsSync(path.join(home, 'data/features/notes/all.v1.json'))).toBe(false);
});
