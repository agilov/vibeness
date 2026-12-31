import { afterAll, beforeAll, expect, test } from 'bun:test';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { inWords, nextOf, wrongWith, type Plan, type When } from '../features/vibeness--schedule/times.ts';
import { buildRelease } from '../scripts/release.ts';
import { chatOf, drop, Remote, repository, startCore, temp, textOf, until } from './help.ts';

const SHOTS = process.env.SHOTS;
let folder: string;
let release: string;
beforeAll(async () => {
  folder = temp();
  release = await buildRelease(path.join(folder, 'r'), '1');
}, 60_000);
afterAll(() => drop(folder));

test('when it is the next time', () => {
  const at = (text: string) => new Date(text).getTime();
  // A Thursday.
  const now = at('2026-12-31T10:00:00');
  const next = (when: When) => { const found = nextOf(when, now); return found && new Date(found).toString().slice(0, 21); };
  expect(next({ kind: 'days', time: '10:30', days: [1, 2, 3, 4, 5] })).toBe('Thu Dec 31 2026 10:30');
  expect(next({ kind: 'days', time: '10:00', days: [1, 2, 3, 4, 5] })).toBe('Fri Jan 01 2027 10:00');
  expect(next({ kind: 'days', time: '09:00', days: [4] })).toBe('Thu Jan 07 2027 09:00');
  expect(next({ kind: 'days', time: '09:00', days: [0, 6] })).toBe('Sat Jan 02 2027 09:00');
  expect(next({ kind: 'every', minutes: 90 })).toBe('Thu Dec 31 2026 11:30');
  expect(next({ kind: 'once', at: now - 1 })).toBeNull();
  // The clock is put forward in the night before.
  const spring = nextOf({ kind: 'days', time: '09:00', days: [0, 1, 2, 3, 4, 5, 6] }, at('2027-03-27T12:00:00'))!;
  expect(new Date(spring).getHours()).toBe(9);
  expect([wrongWith({ kind: 'days', time: '9:00', days: [1] }, now), wrongWith({ kind: 'days', time: '09:00', days: [] }, now), wrongWith({ kind: 'every', minutes: 1 }, now), wrongWith({ kind: 'once', at: now }, now)].every(Boolean)).toBe(true);
  expect(wrongWith({ kind: 'days', time: '09:00', days: [1] }, now)).toBeNull();
  expect([inWords({ kind: 'days', time: '09:00', days: [5, 1, 2, 3, 4] }), inWords({ kind: 'days', time: '09:00', days: [0, 6] }), inWords({ kind: 'days', time: '09:00', days: [3] }), inWords({ kind: 'days', time: '09:00', days: [0, 1] }), inWords({ kind: 'every', minutes: 120 })]).toEqual(['On weekdays at 09:00', 'At weekends at 09:00', 'Every Wednesday at 09:00', 'Mon, Sun at 09:00', 'Every 2 hours']);
});

test('it begins by itself, once, also what was missed while nobody was there', async () => {
  const home = path.join(folder, 'home');
  let running = await startCore({ release, home });
  const project = repository(path.join(home, 'shop'));
  const plans = async () => (await running.owner.states())['vibeness--schedule.all'] as Plan[];
  const save = (more: object) => running.owner.call<string>('vibeness--schedule.save', { text: 'hello from the clock', folder: project, agent: null, chat: null, when: { kind: 'once', at: Date.now() + 500 }, ...more });
  await save({});
  const { id } = await running.say('hi');
  await save({ text: 'hello again', chat: id });
  await until('both', async () => (await plans()).every((p) => p.last !== null), 25_000);
  const [one, two] = await plans();
  expect([one!.on, one!.next, one!.last!.error, two!.last!.chat]).toEqual([false, null, undefined, id]);
  const made = chatOf(home, one!.last!.chat!);
  expect(made).toMatchObject({ folder: project, title: 'hello from the clock', from: null, aside: null });
  await until('the answers', () => textOf(chatOf(home, made.id)).startsWith('hello from the clock') && textOf(chatOf(home, id)).startsWith('hello again'));
  await expect(save({ folder: '/no/such/folder' })).rejects.toThrow('There is no folder');
  await expect(save({ when: { kind: 'every', minutes: 1 } })).rejects.toThrow('minutes');
  const page = new Remote(running.url, running.core.admit({ kind: 'project', folder: project }));
  await expect(page.call('vibeness--schedule.save', {})).rejects.toThrow();

  // While it is closed, one is missed by minutes and one by days.
  await save({ text: 'morning', when: { kind: 'every', minutes: 60 } });
  await save({ text: 'long ago', when: { kind: 'every', minutes: 60 } });
  await running.stop();
  const find = (at: string): string => { for (const e of readdirSync(at, { withFileTypes: true })) { const file = path.join(at, e.name); if (e.isDirectory()) { const inner = find(file); if (inner) return inner; } else if (readFileSync(file, 'utf8').includes('long ago')) return file; } return ''; };
  const file = find(path.join(home, 'data'));
  expect(file).not.toBe('');
  writeFileSync(file, readFileSync(file, 'utf8').replace(/("title":\s*"morning"[\s\S]*?"next":\s*)\d+/, `$1${Date.now() - 60_000}`).replace(/("title":\s*"long ago"[\s\S]*?"next":\s*)\d+/, `$1${Date.now() - 3 * 86_400_000}`));
  running = await startCore({ release, home });
  await until('they are looked at', async () => (await plans()).every((p) => p.last !== null), 25_000);
  const [, , morning, old] = await plans();
  expect(morning!.last!.chat).not.toBeNull();
  expect(old!.last).toMatchObject({ chat: null, error: 'Vibeness was not running at that time' });
  expect(morning!.next! > Date.now() && old!.next! > Date.now()).toBe(true);
  await running.stop();
}, 60_000);

test('it is written on its page', async () => {
  const home = path.join(folder, 'window');
  const running = await startCore({ release, home });
  const project = repository(path.join(home, 'shop'));
  await running.owner.call('profiles.change', { id: 'default', folder: project });
  await running.say('hi');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 860 } });
    page.setDefaultTimeout(5_000);
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto(`${running.url}/#owner`);
    const field = page.getByRole('textbox', { name: 'Message' });
    await field.click();
    // On a slow computer, the feature may still be on its way.
    await page.keyboard.type('/sched');
    await page.getByRole('option', { name: 'schedule' }).waitFor({ timeout: 15_000 });
    await page.keyboard.type('ule Sum up the new issues');
    await page.keyboard.press('Enter');
    const what = page.getByRole('textbox', { name: 'What is to be done' });
    expect(await what.inputValue()).toBe('Sum up the new issues');
    await page.getByLabel('Time', { exact: true }).fill('08:15');
    for (const day of ['Wed', 'Thu', 'Fri']) await page.getByRole('button', { name: day, exact: true }).click();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'schedule-form.png') });
    await page.getByRole('button', { name: 'Schedule', exact: true }).last().click();
    const one = page.getByRole('listitem', { name: 'Sum up the new issues' });
    await one.getByText(/^Mon, Tue at 08:15, next /).waitFor();
    await one.getByRole('button', { name: /^Do it now/ }).click();
    await one.getByRole('button', { name: 'open the chat' }).waitFor();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'schedule-list.png') });
    await one.getByRole('switch').click();
    await one.getByText('Mon, Tue at 08:15', { exact: true }).waitFor();
    await one.getByRole('button', { name: 'open the chat' }).click();
    await page.getByRole('log').getByText('Sum up the new issues (1)').waitFor();
    await page.keyboard.press('ControlOrMeta+,');
    await one.getByRole('button', { name: /^Remove/ }).click();
    await one.waitFor({ state: 'detached' });
    expect(problems).toEqual([]);
  } finally {
    await browser.close();
    await running.stop();
  }
}, 40_000);
