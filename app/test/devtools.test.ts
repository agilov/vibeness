import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { bunBuild } from '../src/platform/bun-build.ts';
import { viteBuild } from '../src/platform/vite-build.ts';
import { copySite, startSite, SITE } from './devtools.ts';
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
  expect(states['base.features'].map((f: any) => f.id).sort()).toEqual(['changes', 'choices', 'composer', 'deck', 'feed', 'greeting', 'moves', 'page', 'panel', 'voice']);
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
    'ui.tsx': "import { Card } from '@vibeness/sdk/window'; import pack from 'pack'; import './a.css'; export default () => [Card, pack];",
    'a.css': "@import './b.css'; .a { color: red; }",
    'b.css': '.b { color: blue; }',
    'unused.ts': '',
  });
  mkdirSync(path.join(at, 'node_modules/pack'), { recursive: true });
  writeFileSync(path.join(at, 'node_modules/pack/index.js'), 'module.exports = 1;');
  const aliases = {
    sdk: path.join(release, 'sdk'),
    feature: () => null,
  };
  const [bun, vite] = await Promise.all([bunBuild(at, aliases), viteBuild(SITE)(at, aliases)]);
  expect(Object.keys(bun.sources).sort()).toEqual(['a.css', 'b.css', 'node_modules/pack/index.js', 'ui.tsx']);
  expect(vite.sources).toEqual(bun.sources);
  expect([bun.doors, vite.doors]).toEqual([['@vibeness/sdk/window'], ['@vibeness/sdk/window']]);
  writeFeature(folder, 'styled', { 'b.css': "@import '../outside.css';" });
  writeFileSync(path.join(folder, 'outside.css'), '.x { color: red; }');
  await expect(bunBuild(at, aliases)).rejects.toThrow('outside');
  await expect(viteBuild(SITE)(at, aliases)).rejects.toThrow('outside');
});

/** As a project has them: code with an alias, a package that came with others, one that the server uses, and an older set of icons. */
function projectWithCode(at: string) {
  const write = (file: string, text: string) => {
    mkdirSync(path.dirname(path.join(at, file)), { recursive: true });
    writeFileSync(path.join(at, file), text);
  };
  write('package.json', '{ "type": "module" }');
  write('tsconfig.json', '{ "compilerOptions": { "paths": { "~/*": ["./src/*"] } } }');
  write('src/price.tsx', "import { sign } from '~/sign'; import { Old } from 'lucide-react'; import { useState } from 'react'; import twice from 'twice'; export const price = (n: number) => sign + twice(n); export const Price = () => { useState(0); return <Old />; };");
  write('src/sign.ts', "export const sign = '$';");
  write('src/db.ts', "import counter from 'counter'; export const next = () => counter.next();");
  write('node_modules/twice/index.js', 'export default (n) => n * 2;');
  write('node_modules/twice/package.json', '{ "name": "twice", "type": "module", "main": "index.js" }');
  write('node_modules/lucide-react/index.js', 'export const Old = () => "an old icon";');
  write('node_modules/lucide-react/package.json', '{ "name": "lucide-react", "type": "module", "main": "index.js" }');
  // It looks for a file beside itself, so it cannot be put into another one.
  write('node_modules/counter/index.cjs', "const fs = require('fs'); let n = Number(fs.readFileSync(__dirname + '/begin.txt', 'utf8')); module.exports = { next: () => ++n };");
  write('node_modules/counter/begin.txt', '41');
  write('node_modules/counter/package.json', '{ "name": "counter", "main": "index.cjs" }');
  const tool = path.join(at, '.vibeness/features');
  writeFeature(tool, 'price', {
    'ui.tsx': "import { Tag } from 'lucide-react'; import { Card, feature } from '@vibeness/sdk/window'; import { price, Price } from '@project/src/price'; export default feature((v) => { v.add(Card, { title: price(21), icon: Tag, render: Price }); });",
    'core.ts': "import { feature } from '@vibeness/sdk'; import { next } from '../../../src/db'; export default feature((v) => { v.action('next', () => next()); });",
  });
  return { write, tool: path.join(tool, 'price') };
}

test('a tool of the project uses its code and its packages, built by Bun and by Vite', async () => {
  const at = path.join(folder, 'own code');
  const { tool } = projectWithCode(at);
  const aliases = { sdk: path.join(folder, 'r/sdk'), feature: () => null, project: at };
  const both = await Promise.all([bunBuild(tool, aliases), viteBuild(SITE, () => ({ tsconfigPaths: true, env: { MODE: 'development' } }))(tool, aliases)]);
  for (const { ui, core, sources } of both) {
    expect(Object.keys(sources).filter((name) => !name.includes('node_modules')).sort()).toEqual(['@project/src/db.ts', '@project/src/price.tsx', '@project/src/sign.ts', 'core.ts', 'ui.tsx']);
    // React there is once in the window. Its own icons are in it, and those of the tool come from Vibeness.
    expect(ui).toContain('an old icon');
    expect([...ui!.matchAll(/from\s*["']([^"'.]+)["']/g)].map((m) => m[1]!).filter((n) => !n.startsWith('react/')).sort()).toEqual(expect.arrayContaining(['lucide-react', 'react']));
    expect(core).toContain('/node_modules/counter/index.cjs');
    const file = path.join(folder, `core-${Math.random()}.mjs`);
    writeFileSync(file, `${core}`);
    const actions: Record<string, () => number> = {};
    (await import(file)).default({ action: (name: string, run: () => number) => (actions[name] = run) });
    expect(actions.next!()).toBeGreaterThan(41);
  }
  // Without the project, as for a feature of the user, nothing of it is there.
  await expect(bunBuild(tool, { ...aliases, project: undefined })).rejects.toThrow();
  await expect(viteBuild(SITE)(tool, { ...aliases, project: undefined })).rejects.toThrow();
});

test('a tool is made anew when the code of the project changes, also when that was broken', async () => {
  const at = copySite();
  const { write } = projectWithCode(at);
  const own = await startSite(path.join(folder, 'r'), path.join(folder, 'home-code'), at);
  try {
    const panel = new Remote(own.core, own.token);
    const tool = async () => (await panel.states())['base.features'].find((f: any) => f.id === 'price');
    const first = await until('the tool', tool);
    expect(first.error).toBeNull();
    expect(await panel.call<number>('price.next')).toBe(42);
    write('src/sign.ts', "export const sign = '€';");
    const second = await until('another one', async () => ((await tool()).hash !== first.hash ? tool() : null));
    expect(await (await fetch(`${own.core}/built/${second.hash}/${second.ui}?token=${own.token}`)).text()).toContain('€');
    write('src/sign.ts', 'export const = ;');
    await until('the mistake', async () => (await tool()).error);
    write('src/sign.ts', "export const sign = '£';");
    await until('it to work again', async () => (await tool()).error === null);
  } finally {
    own.stop();
    rmSync(at, { recursive: true, force: true });
  }
}, 30_000);
