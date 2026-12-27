import { afterAll, beforeAll, expect, test } from 'bun:test';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { startSite, SITE } from './devtools.ts';
import { chatOf, drop, Remote, temp, textOf, until } from './help.ts';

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
  expect(states.hello.client).toEqual({ kind: 'project', folder: SITE });
  expect(states['base.features'].filter((f: any) => f.error)).toEqual([]);
  expect(states['base.features'].map((f: any) => f.id).sort()).toEqual(['composer', 'feed', 'greeting', 'notes', 'page', 'panel']);
  const chat = await panel.call<string>('chats.create', { folder: SITE, title: 'x' });
  await panel.call('chats.send', { chat, text: 'tool greeting_greet' });
  await until('the answer', () => textOf(chatOf(path.join(folder, 'home'), chat)) === 'Hello on Node');
  await expect(panel.call('chats.create', { folder: '/', title: 'x' })).rejects.toThrow('Not in this folder');
  expect(await (await fetch(site.url)).text()).toContain('/__vibeness/assets/inject.js');
});
