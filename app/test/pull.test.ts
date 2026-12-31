import { afterAll, beforeAll, expect, test } from 'bun:test';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { pullOf, together } from '../features/vibeness--pull-request/pull.ts';
import { buildRelease } from '../scripts/release.ts';
import { drop, git, openPanel, repository, startCore, temp, until } from './help.ts';

const SHOTS = process.env.SHOTS;
let folder: string;
beforeAll(() => void (folder = temp()));
afterAll(() => drop(folder));

const run = (name: string, status: string, conclusion: string, more = {}) => ({ __typename: 'CheckRun', name, workflowName: 'CI', status, conclusion, detailsUrl: `https://github.com/ann/shop/actions/${name}`, ...more });
const said = (more = {}) => ({ number: 12, title: 'A cart', url: 'https://github.com/ann/shop/pull/12', state: 'OPEN', isDraft: false, headRefName: 'cart', reviewDecision: 'CHANGES_REQUESTED', mergeable: 'MERGEABLE', additions: 40, deletions: 2,
  statusCheckRollup: [run('test', 'COMPLETED', 'FAILURE'), run('types', 'COMPLETED', 'SUCCESS'), run('windows', 'IN_PROGRESS', ''), run('old', 'COMPLETED', 'SKIPPED'), { __typename: 'StatusContext', context: 'preview', state: 'SUCCESS', targetUrl: 'javascript:alert(1)' }], ...more });

test('what gh says of a pull request', () => {
  const pull = pullOf(JSON.stringify(said()))!;
  expect(pull).toMatchObject({ number: 12, state: 'open', review: 'changes', hasConflicts: false, added: 40, removed: 2 });
  expect(pull.checks.map((c) => [c.name, c.state, c.url !== null])).toEqual([['CI / test', 'failed', true], ['CI / types', 'passed', true], ['CI / windows', 'running', true], ['CI / old', 'skipped', true], ['preview', 'passed', false]]);
  expect(together(pull.checks)).toBe('failed');
  expect(pullOf(JSON.stringify(said({ state: 'MERGED' })))!.state).toBe('merged');
  expect(pullOf(JSON.stringify(said({ isDraft: true, statusCheckRollup: null })))).toMatchObject({ state: 'draft', checks: [] });
  expect(pullOf('{"url":"file:///x","number":1}')).toBeNull();
  expect(pullOf('no')).toBeNull();
});

test('a chat shows its pull request, and the agent is asked to fix it', async () => {
  const known = (process.env.FAKE_GH = path.join(folder, 'gh.json'));
  writeFileSync(known, JSON.stringify(said()));
  const home = path.join(folder, 'home');
  const running = await startCore({ release: await buildRelease(path.join(folder, 'r'), '1'), home });
  const project = repository(path.join(home, 'shop'));
  const browser = await chromium.launch();
  try {
    const { owner } = running;
    const chat = await owner.call<string>('chats.create', { folder: project, title: 'Cart' });
    const look = () => owner.call<{ number: number } | null>('vibeness--pull-request.look', { chat });
    // The main branch has none, so nobody is asked.
    expect(await look()).toBeNull();
    expect(() => readFileSync(`${known}.asked`)).toThrow();
    git(project, 'switch', '-q', '-c', 'cart');
    const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
    page.setDefaultTimeout(6_000);
    await until('it is asked again', async () => (await look()) !== null, 20_000);
    await page.goto(`${running.url}/#owner`);
    await page.locator('[data-row]').filter({ hasText: 'Cart' }).first().click();
    await page.getByRole('link', { name: 'Pull request 12: 1 check failed, 1 check running, changes requested' }).waitFor();
    await openPanel(page, 'Overview');
    const pull = page.getByRole('region', { name: 'Pull request' });
    expect(await pull.getByRole('list', { name: 'Checks' }).getByRole('listitem').allInnerTexts()).toEqual(['CI / test', 'CI / windows', 'CI / types', 'preview', 'CI / old']);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'pull.png') });
    await pull.getByRole('button', { name: 'Ask the agent to fix it' }).click();
    expect(await page.getByRole('textbox', { name: 'Message' }).innerText()).toContain('CI / test (https://github.com/ann/shop/actions/test)');
  } finally {
    delete process.env.FAKE_GH;
    await browser.close();
    await running.stop();
  }
}, 60_000);
