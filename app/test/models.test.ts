/** What models are good at, as the user has written it, and what computers are. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import path from 'node:path';
import { webkit } from 'playwright';
import { graphicsIn, room } from '../features/vibeness--delegate/machine.ts';
import { noteOf } from '../features/vibeness--models/notes.ts';
import { AGENT, drop, releases, Remote, startCore, temp, until } from './help.ts';

let folder: string;
let release: string;
beforeAll(async () => void ({ one: release } = await releases((folder = temp()))), 30_000);
afterAll(() => drop(folder));

test('a description belongs to the name of a model', () => {
  const notes = { claude: { 'opus 5.6': 'hard bugs' } };
  expect(noteOf(notes, 'claude', { name: 'Opus 5.6' })).toBe('hard bugs');
  expect(noteOf(notes, 'claude', { name: 'Opus  5.6 (recommended)' })).toBe('hard bugs');
  // It stands for another one.
  expect(noteOf(notes, 'claude', { name: 'Default (recommended)', about: 'Opus 5.6 · the best for most' })).toBe('hard bugs');
  for (const [agent, name] of [['claude', 'Opus 5.7'], ['claude', 'Default'], ['codex', 'Opus 5.6']] as const) expect(noteOf(notes, agent, { name })).toBeNull();
});

test('what computes on a computer', () => {
  expect(graphicsIn('NVIDIA GeForce RTX 4090, 24564\n')).toBe('NVIDIA GeForce RTX 4090 with 24 GB');
  expect(graphicsIn('NVIDIA H100, 81559\nNVIDIA H100, 81559\nTesla T4, 15360\n')).toBe('2 × NVIDIA H100 with 80 GB, Tesla T4 with 15 GB');
  expect(graphicsIn('NVIDIA-SMI has failed')).toBeNull();
  expect(room()).toMatch(/^\d+ GB$/);
});

test('the user describes a model, sees it where one is chosen, and an agent chooses by it', async () => {
  const running = await startCore({ release, home: path.join(folder, 'home'), agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'], careful: { mode: 'ask' } } });
  const browser = await webkit.launch();
  try {
    const { id } = await running.say('hello');
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    page.setDefaultTimeout(5_000);
    const shot = (what: string) => process.env.SHOTS && page.screenshot({ path: path.join(process.env.SHOTS, `models-${what}.png`) });
    await page.goto(`${running.url}/#owner`);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click();
    const own = page.getByRole('region', { name: 'Custom' });
    await own.getByLabel('SMALL').fill('routine work,  quick');
    await own.getByLabel('SMALL').press('Enter');
    await own.getByLabel('BIG').fill('the hardest bugs');
    // Whoever goes elsewhere has written it, too.
    await own.getByLabel('BIG').blur();
    await until('both', async () => Object.keys((await running.owner.states())['vibeness--models.notes']['base.custom'] ?? {}).length === 2);
    await shot('page');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'idle hello', exact: true }).click();
    await page.getByRole('button', { name: /^Model:/ }).click();
    await page.locator('.choices-note').getByText('routine work, quick').waitFor();
    await shot('menu');

    await running.owner.call('settings.set', { feature: 'vibeness--delegate', name: 'here', value: 'long builds' });
    const { answer } = await running.say('tool vibeness--delegate_agents {}', id);
    expect(answer).toMatch(/This computer\nThe user says: long builds\nSystem: .+GB free on the disk/);
    expect(answer).toContain('- Custom (like you)\n  Models: SMALL (the usual one): routine work, quick; BIG: the hardest bugs; BROKEN\n');
    const ask = (prompt: string, more = {}) => running.say(`tool vibeness--delegate_start ${JSON.stringify({ agent: 'Custom', prompt, ...more })}`, id).then((r) => r.answer);
    expect(await ask('settings', { model: 'Big' })).toContain('big low ask');
    // The same conversation goes on, with another one.
    expect(await ask('settings', { model: 'small' })).toContain('small low ask');
    expect(await ask('settings')).toContain('small low ask');
    expect(await ask('settings', { model: 'huge' })).toContain('has no model “huge” there. It has: ');

    await running.owner.call('vibeness--models.describe', { agent: 'base.custom', model: 'SMALL', note: ' ' });
    expect((await running.owner.states())['vibeness--models.notes']['base.custom']).toEqual({ big: 'the hardest bugs' });
    const web = new Remote(running.url, running.core.admit({ kind: 'project', folder }));
    await expect(web.call('vibeness--models.describe', { agent: 'x', model: 'y', note: 'z' })).rejects.toThrow();
  } finally {
    await browser.close();
    await running.stop();
  }
}, 60_000);
