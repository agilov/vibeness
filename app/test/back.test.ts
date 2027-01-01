/** Going back to a message together with the files that the answers after it have changed. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, webkit } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { AGENT, chatOf, drop, repository, startCore, temp, until } from './help.ts';

const SHOTS = process.env.SHOTS;
let folder: string;
let release: string;
beforeAll(async () => {
  folder = temp();
  release = await buildRelease(path.join(folder, 'r'), '1');
}, 30_000);
afterAll(() => drop(folder));

for (const [name, kind] of [['webkit', webkit], ['chromium', chromium]] as const)
  test(`${name}: the chat with its files, only the chat, and what stands in the way`, async () => {
    const home = path.join(folder, name);
    const project = repository(path.join(home, 'shop'), { 'a.ts': 'one\n' });
    const running = await startCore({ release, home, agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'], careful: { mode: 'ask' } } });
    const browser = await kind.launch();
    try {
      const id = await running.owner.call<string>('chats.create', { folder: project, title: 'Shop' });
      const read = (file: string) => readFileSync(path.join(project, file), 'utf8').trim();
      const ask = async (text: string, file: string) => {
        await running.say(text, id);
        const answer = chatOf(home, id).messages.at(-1)!.id;
        await until(`the changes of ${file}`, () => existsSync(path.join(home, 'files/changes/kept', id, answer, 'changes.json')));
      };
      await ask('write a.ts two', 'a.ts');
      await ask('write a.ts three', 'a.ts');
      await ask('write b.ts new', 'b.ts');

      const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
      page.setDefaultTimeout(5_000);
      const problems: string[] = [];
      page.on('pageerror', (e) => problems.push(e.message));
      const shot = (what: string) => SHOTS && page.screenshot({ path: path.join(SHOTS, `back-${name}-${what}.png`) });
      await page.goto(`${running.url}/#owner`);
      await page.getByRole('button', { name: 'idle Shop', exact: true }).click();
      const log = page.getByRole('log');
      const own = log.locator('article[data-role=user]').filter({ hasText: 'write a.ts three' });
      const pencil = own.getByRole('button', { name: 'Go back to here and change it' });
      const pick = async (what: string | RegExp) => {
        await own.hover();
        await pencil.click();
        await page.getByRole('menuitem', { name: what }).click();
      };
      const said = page.getByRole('status');
      await until('the changes', async () => (await log.locator('.chg').count()) === 3);
      await own.hover();
      await pencil.click();
      await shot('menu');
      // It opens inside the chat, and nothing has to be scrolled sideways.
      expect(await log.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
      await page.keyboard.press('Escape');

      await pick('Chat and 2 files');
      await said.getByText('4 messages and 2 files taken back.').waitFor();
      await page.getByRole('textbox', { name: 'Message' }).getByText('write a.ts three').waitFor();
      expect([read('a.ts'), existsSync(path.join(project, 'b.ts'))]).toEqual(['two', false]);
      await shot('back');
      await said.getByRole('button', { name: 'Undo' }).click();
      await until('the files', () => existsSync(path.join(project, 'b.ts')) && read('a.ts') === 'three');
      await until('the changes', async () => (await log.locator('.chg[data-undone=false]').count()) === 3);

      await pick('Only the chat');
      await said.getByText('4 messages taken back. 2 changed files stay.').waitFor();
      expect(read('a.ts')).toBe('three');
      await said.getByRole('button', { name: 'Undo' }).click();
      await own.waitFor();

      writeFileSync(path.join(project, 'a.ts'), 'of the user\n');
      await pick('Chat and 2 files');
      await page.getByRole('alert').getByText('a.ts: it was changed in the same places since').waitFor();
      await shot('refused');
      expect([read('a.ts'), read('b.ts'), chatOf(home, id).messages.length]).toEqual(['of the user', 'new', 6]);
      expect(problems).toEqual([]);
    } finally {
      await browser.close();
      await running.stop();
    }
  }, 60_000);
