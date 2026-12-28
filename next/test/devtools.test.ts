import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { bunBuild } from '../src/platform/bun-build.ts';
import { viteBuild } from '../src/platform/vite-build.ts';
import { startSite, SITE } from './devtools.ts';
import { chatOf, drop, Remote, temp, textOf, until, writeFeature } from './help.ts';

let folder: string;
let site: Awaited<ReturnType<typeof startSite>>;
beforeAll(async () => {
  folder = temp();
  site = await startSite(await buildRelease(path.join(folder, 'r'), '1'), path.join(folder, 'home'));
}, 30_000);
afterAll(() => {
  site.stop();
  drop(folder);
});

test('5. the same features run in a dev server on Node, with a chat', async () => {
  const panel = new Remote(site.core, site.token);
  const states = await panel.states();
  expect(states.hello.client).toEqual({ kind: 'project', folder: SITE, answers: false, askAt: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/$/) });
  expect(states['base.features'].filter((f: any) => f.error)).toEqual([]);
  expect(states['base.features'].map((f: any) => f.id).sort()).toEqual(['changes', 'choices', 'composer', 'deck', 'feed', 'greeting', 'moves', 'notes', 'page', 'panel', 'voice']);
  const chat = await panel.call<string>('chats.create', { folder: SITE, title: 'x' });
  await panel.call('chats.send', { chat, text: 'tool greeting_greet' });
  await until('the answer', () => textOf(chatOf(path.join(folder, 'home'), chat)) === 'Hello on Node');
  await expect(panel.call('chats.create', { folder: '/', title: 'x' })).rejects.toThrow('Not in this folder');
  expect(await (await fetch(site.url)).text()).toContain('/__vibeness/assets/inject.js');
});

test('Bun and Vite agree on what a feature is made of', async () => {
  const release = path.join(folder, 'r');
  const at = path.join(folder, 'styled');
  writeFeature(folder, 'styled', {
    'ui.tsx': "import { Card } from '@features/panel'; import pack from 'pack'; import './a.css'; export default () => [Card, pack];",
    'a.css': "@import './b.css'; .a { color: red; }",
    'b.css': '.b { color: blue; }',
    'unused.ts': '',
  });
  mkdirSync(path.join(at, 'node_modules/pack'), { recursive: true });
  writeFileSync(path.join(at, 'node_modules/pack/index.js'), 'module.exports = 1;');
  const aliases = {
    sdk: { core: path.join(release, 'sdk/core.js'), window: path.join(release, 'sdk/window.js') },
    feature: (id: string) => path.join(release, 'features', id),
  };
  const [bun, vite] = await Promise.all([bunBuild(at, aliases), viteBuild(SITE)(at, aliases)]);
  expect(Object.keys(bun.sources).sort()).toEqual(['@features/panel/api.ts', 'a.css', 'b.css', 'node_modules/pack/index.js', 'ui.tsx']);
  expect(vite.sources).toEqual(bun.sources);
  writeFeature(folder, 'styled', { 'b.css': "@import '../outside.css';" });
  writeFileSync(path.join(folder, 'outside.css'), '.x { color: red; }');
  await expect(bunBuild(at, aliases)).rejects.toThrow('outside');
  await expect(viteBuild(SITE)(at, aliases)).rejects.toThrow('outside');
});
