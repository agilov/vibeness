/** A feature that an agent has made is offered below its answer. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chromium, type Browser } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { drop, infoOf, startCore, temp, until } from './help.ts';

const SHOTS = process.env.SHOTS;
let folder: string;
let release: string;
let browser: Browser;
beforeAll(async () => {
  folder = temp();
  release = await buildRelease(path.join(folder, 'r'), '1');
  browser = await chromium.launch();
}, 30_000);
afterAll(async () => {
  await browser.close();
  drop(folder);
});

const UI = (text: string) => `import { AboveComposer, feature } from '@vibeness/sdk/window';\nexport default feature((v) => { v.add(AboveComposer, () => <b>${text}</b>, { name: 'cat' }); });\n`;

test('the card turns it on, offers its changes, and hands back what does not build', async () => {
  const home = path.join(folder, 'home');
  const core = await startCore({ release, home });
  const cat = path.join(home, 'user-features/desk-cat');
  mkdirSync(cat, { recursive: true });
  writeFileSync(path.join(cat, 'ui.tsx'), UI('Meow'));
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } });
  page.setDefaultTimeout(8_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(`${core.url}/#${core.owner.token}`);
  const send = async (text: string) => {
    await page.getByLabel('Message', { exact: true }).fill(text);
    await page.keyboard.press('Enter');
  };
  const card = page.getByRole('region', { name: 'Feature Desk cat' });
  const shot = async (name: string) => SHOTS && void (await page.screenshot({ path: path.join(SHOTS, `made-${name}.png`) }));

  await send('hello');
  await page.getByRole('log').getByText('hello (1)').waitFor();
  expect(await card.count()).toBe(0);
  await send(`write ${cat}/feature.json {"id":"desk-cat","name":"Desk cat","description":"Sleeps while the agent is idle, and types while it works","api":1}`);
  await card.getByText('Sleeps while the agent is idle').waitFor();
  expect(await card.innerText()).toContain('New feature');
  // Nothing of it runs before.
  expect(await page.getByText('Meow', { exact: true }).count()).toBe(0);
  await shot('new');
  await card.getByRole('button', { name: 'Turn on' }).click();
  await page.getByText('Meow', { exact: true }).waitFor();
  await card.getByText('Is on').waitFor();
  await shot('on');
  await card.getByRole('switch', { name: 'Desk cat' }).click();
  await card.getByText('Is off').waitFor();
  await card.getByRole('switch', { name: 'Desk cat' }).click();
  await page.getByText('Meow', { exact: true }).waitFor();

  // A change is offered below the answer that has made it, and only there.
  await send(`write ${cat}/ui.tsx ${UI('Purr').replaceAll('\n', ' ')}`);
  await card.getByRole('button', { name: 'Use the change' }).waitFor();
  expect(await card.count()).toBe(1);
  await card.getByRole('button', { name: 'Use the change' }).click();
  await page.getByText('Purr', { exact: true }).waitFor();

  await send(`write ${cat}/ui.tsx export default (`);
  await until('it to be broken', async () => (await infoOf(core.owner, 'desk-cat'))?.needs === 'broken');
  await card.getByText('the version before still runs').waitFor();
  await shot('broken');
  await card.getByRole('button', { name: 'Fix it' }).click();
  await page.getByRole('log').getByText('The feature desk-cat does not work, fix it').first().waitFor();
  // The version before still runs.
  expect(await page.getByText('Purr', { exact: true }).count()).toBe(1);
  expect(problems).toEqual([]);
  await core.stop();
}, 60_000);

test('it goes by what the calls of the agent name, and not by what was only read', async () => {
  const { madeIn } = await import('../features/manager/made.tsx');
  const message = (kind: string, input: unknown, title = 'x') => ({ id: 'm', role: 'agent', at: 0, parts: [{ type: 'tool', id: 't', title, kind, status: 'completed', input }] }) as any;
  expect(madeIn(message('edit', { file_path: '/h/.vibeness/user-features/desk-cat/ui.tsx' }))).toEqual(['desk-cat']);
  expect(madeIn(message('execute', { command: 'cd ~/.vibeness/user-features/desk-cat && cat > ui.tsx' }))).toEqual(['desk-cat']);
  expect(madeIn(message('edit', { file_path: 'C:\\h\\user-features\\cat\\ui.tsx' }))).toEqual(['cat']);
  expect(madeIn(message('edit', { file_path: '/shop/.vibeness/features/seed/ui.tsx' }))).toEqual(['seed']);
  expect(madeIn(message('read', { file_path: '/h/user-features/desk-cat/ui.tsx' }))).toEqual([]);
  expect(madeIn(message('edit', { file_path: '/shop/src/features/cart.ts' }))).toEqual([]);
});
