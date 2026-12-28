import { afterAll, beforeAll, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { broken, publicApi, readAllowed, readApi, sealed, sharedNames } from '../scripts/api.ts';
import { buildRelease } from '../scripts/release.ts';
import { statusOf } from '../src/base/chat.ts';
import { accept, chatOf, DESKTOP, drop, infoOf, openPanel, openSettings, startCore, temp, textOf, until } from './help.ts';

const MUSEUM = path.join(import.meta.dir, 'museum');
let folder: string;
let release: string;
let browser: Browser;
beforeAll(async () => {
  release = await buildRelease(path.join((folder = temp()), 'r'), '9.9.9');
  browser = await chromium.launch();
}, 30_000);
afterAll(async () => {
  await browser.close();
  drop(folder);
});

test('what is public is as it was, or more', async () => {
  const { names, leaks } = publicApi();
  expect(leaks).toEqual([]);
  const now = { ...names, ...(await sharedNames()) };
  const { released, names: before } = readApi();
  expect(broken(before, now, readAllowed())).toEqual([]);
  // What is new is written down with the change that brings it: `bun run api`.
  expect(Object.keys(now).filter((key) => !(key in before))).toEqual([]);
  if (released) expect(sealed()).toEqual(JSON.parse(readFileSync(path.join(MUSEUM, 'sealed.json'), 'utf8')));
}, 20_000);

test('the guard notices what would break a feature, and lets additions through', () => {
  const before = { Page: 'interface', 'Page.title': 'title: string', 'Chat': 'interface', 'Chat.id': 'id: string', AgentTool: 'interface', 'AgentTool.run': 'run(): void', 'Panel{}': '{}', 'Panel{}.title': 'title: string' };
  expect(broken(before, before)).toEqual([]);
  expect(broken(before, { ...before, 'Chat.colour': 'colour: string', 'AgentTool.more?': 'more?: string', 'Panel{}.more?': 'more?: string', New: 'interface', 'New.must': 'must: string' })).toEqual([]);
  const { 'Chat.id': _, ...without } = before;
  expect(broken(before, without)).toEqual(['Chat.id is gone']);
  expect(broken(before, { ...before, 'Chat.id': 'id: number' })).toHaveLength(1);
  expect(broken(before, { ...before, 'Chat.id': 'id: string | number' }, { 'Chat.id': 'on purpose' })).toEqual([]);
  expect(broken(before, { ...before, 'AgentTool.must': 'must: string', 'Panel{}.must': 'must: string' })).toHaveLength(2);
});

for (const version of readdirSync(MUSEUM).filter((name) => /^\d+$/.test(name)))
  test(`features made for version ${version} build, start and do their work`, async () => {
    const home = path.join(folder, `home-${version}`);
    const ids = readdirSync(path.join(MUSEUM, version));
    cpSync(path.join(MUSEUM, version), path.join(home, 'user-features'), { recursive: true });
    // As a version before has left it, to be brought into the shape of this one.
    mkdirSync(path.join(home, 'data/features/museum--everything'), { recursive: true });
    writeFileSync(path.join(home, 'data/features/museum--everything/visits.json'), JSON.stringify([]));
    const { owner, url, stop, say } = await startCore({ release, home, version: '9.9.9', product: DESKTOP });
    try {
      for (const id of ids) await accept(owner, id);
      await owner.call('settings.set', { feature: 'museum--agent', name: 'program', value: path.join(import.meta.dir, 'fake-agent.mjs') });
      for (const id of ids) expect(await infoOf(owner, id)).toMatchObject({ id, on: true, needs: null, error: null, internal: false, fragile: false });
      expect((await infoOf(owner, 'museum--everything'))!.about).toEqual({ version: '1.2.3', author: 'The Museum', license: 'MIT', repository: 'https://example.com/museum/everything', uses: { network: ['example.com'], programs: ['git'], files: 'reads the notes of the museum' } });

      // The half in the core.
      expect(await owner.call('museum--everything.visit', { by: 'a friend' })).toBe('owner default');
      const all = await owner.call('museum--everything.all');
      expect(all).toMatchObject({
        id: 'museum--everything', same: true, words: '@a/b!', answer: 'museum hello (1)', has: [true, false], listed: true, mayRead: true, mayWrite: false, profiles: true, own: [1, 2], named: 'named', single: 'single',
        verdict: { verdict: 'deny', reasons: ['Not that'] }, asked: 'ask', ticks: true, settings: { loud: false, size: 's', all: 'hello' },
      });
      expect(chatOf(home, all.chat).messages[0]!.context).toEqual([{ feature: 'museum--everything', text: 'museum default false' }]);
      expect(existsSync(path.join(home, 'files/museum--everything/kept/file.txt'))).toBe(true);
      expect(await owner.call('chats.remove', { chat: all.chat })).toMatchObject({ removed: false, reasons: ['It belongs to the museum'] });
      expect((await say('tool museum--everything_know {"what":"all"}')).answer).toContain('museum tool');
      expect((await say('tool museum--lib_greet {"name":"Ada"}')).answer).toBe('Welcome, Ada');
      expect(JSON.stringify(await owner.call('search.find', { query: 'dust' }))).toContain('Museum of dust');

      // The agent whose feature takes its time.
      const agent = 'museum--agent.agent';
      await until('the agent', async () => (await owner.states())['base.agents'].find((a: any) => a.id === agent)?.missing === null);
      expect(await owner.call('agents.account', { agent })).toEqual({ signedIn: true, name: 'visitor' });
      const own = await owner.call<string>('chats.create', { folder: home, title: 'With it', agent });
      await owner.call('chats.send', { chat: own, text: 'env MUSEUM_COMMAND' });
      await until('its answer', () => chatOf(home, own).messages.length === 2 && statusOf(chatOf(home, own)) === 'idle');
      expect(chatOf(home, own).messages.at(-1)!.error).toBeUndefined();

      // The half in the window.
      const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
      page.setDefaultTimeout(5_000);
      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(e.message));
      await page.goto(`${url}/#owner`);
      await page.getByRole('button', { name: 'Open the museum' }).click();
      const room = page.getByRole('region', { name: 'Museum' });
      await room.getByText('counted 3').waitFor();
      await room.getByText('Visits 1, notes 1').waitFor();
      await room.getByText('word hello').waitFor();
      await room.getByRole('button', { name: 'Visit' }).click();
      await room.getByText('Visits 2, notes 2').waitFor();
      await room.getByRole('button', { name: 'Press' }).click();
      await room.getByText('twice 2').waitFor();
      await room.getByText('width 11').waitFor();
      for (const text of ['corner one', 'middle one', 'bold']) await room.getByText(text).first().waitFor();
      await room.getByRole('button', { name: 'Museum menu' }).click();
      expect(await room.getByRole('menuitem', { name: 'Closed' }).isDisabled()).toBe(true);
      await room.getByRole('menuitemradio', { name: 'Chosen' }).click();
      await room.getByText('twice 20').waitFor();
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: /With it/ }).first().click();
      await page.getByRole('note', { name: 'Museum banner' }).getByText('Pressed 10').waitFor();
      await page.getByRole('button', { name: 'Add an exhibit' }).click();
      await page.getByLabel('Message', { exact: true }).getByText('exhibit').waitFor();
      await openPanel(page, 'Museum');
      await page.keyboard.press('ControlOrMeta+k');
      await page.getByRole('combobox', { name: 'Search' }).fill('everything in');
      await page.getByRole('option', { name: /Everything in the museum/ }).click();
      await page.locator('body[data-museum]').waitFor();
      expect(await page.evaluate(() => document.body.dataset.museum)).toBe('true museum--everything default true');
      for (const part of ['above', 'footer', 'mark', 'message']) expect(await page.locator(`[data-museum=${part}]`).count()).toBeGreaterThan(0);

      await openSettings(page, 'Features');
      const row = page.locator('[data-feature=museum--everything]');
      await row.getByRole('button', { name: 'Everything' }).click();
      await row.getByText('Version 1.2.3 · by The Museum · MIT').waitFor();
      expect(problems).toEqual([]);
      await page.close();
    } finally {
      await stop();
    }
  }, 60_000);
