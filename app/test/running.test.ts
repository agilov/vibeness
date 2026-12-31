import { afterAll, beforeAll, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, webkit } from 'playwright';
import { addressOf } from '../features/vibeness--browser/address.ts';
import { readProcesses, runningOf } from '../features/vibeness--running/processes.ts';
import type { Running } from '../features/vibeness--running/types.ts';
import { buildRelease } from '../scripts/release.ts';
import { drop, freePort, openPanel, Remote, repository, startCore, temp, until } from './help.ts';

// What an agent leaves running, and the page of a server beside the chat.
const SHOTS = process.env.SHOTS;
let folder: string;
let release: string;
beforeAll(async () => {
  folder = temp();
  release = await buildRelease(path.join(folder, 'r'), '1');
}, 60_000);
afterAll(() => drop(folder));

const SERVER = `import http from 'node:http';
const refuses = process.argv[3] === 'refuses';
http.createServer((req, res) => {
  console.log('asked for ' + req.url);
  res.writeHead(200, { 'content-type': 'text/html', ...(refuses && { 'x-frame-options': 'DENY' }) }).end('<h1>The shop</h1><button onclick="this.textContent = innerWidth">How wide</button>');
}).listen(Number(process.argv[2]), '127.0.0.1', () => console.log('\\u001b[32mready\\u001b[0m'));
`;

test('which processes are commands of an agent', () => {
  const all = readProcesses(`
  10     1    05:00 npm exec claude-agent-acp
  11    10    05:00 node /x/claude-agent-acp
  12    11    04:59 node /x/mcp-server/index.js
  13    11 01:02:03 /bin/zsh -c source /x/snapshot.sh && eval 'npm run dev -- --port "3000"' < /dev/null
  14    13 01:02:03 node /x/bin/npm run dev -- --port 3000
  15    14 01:02:02 node /x/node_modules/.bin/vite --port 3000
  16    11    00:10 /opt/Python.framework/Python -m http.server 8763 --bind 127.0.0.1
  17     1  2-00:00:01 /usr/bin/python3 worker.py
  18    11    00:09 git status
  99     1    00:10 /usr/bin/python3 -m http.server 8763 --bind 127.0.0.1
`);
  const found = runningOf(all, new Set([11, 17]), ['npm run dev -- --port "3000"', 'python3 -m http.server 8763 --bind 127.0.0.1', 'git log']);
  expect(found.map(({ pid, command, members, seconds }) => ({ pid, command, members, seconds }))).toEqual([
    { pid: 13, command: 'npm run dev -- --port "3000"', members: [13, 14, 15], seconds: 3723 },
    { pid: 16, command: 'Python -m http.server 8763 --bind 127.0.0.1', members: [16], seconds: 10 },
    { pid: 17, command: 'python3 worker.py', members: [17], seconds: 172801 },
  ]);
  expect(['3000', ':3000/cart', 'localhost:5173', 'https://a.localhost/', '127.0.0.1:80/x', 'example.com', 'https://example.com', 'javascript:alert(1)', 'localhost.example.com', ''].map(addressOf)).toEqual([
    'http://localhost:3000/', 'http://localhost:3000/cart', 'http://localhost:5173/', 'https://a.localhost/', 'http://127.0.0.1/x', null, null, null, null, null,
  ]);
});

for (const [name, kind] of [['webkit', webkit], ['chromium', chromium]] as const) {
  test(`${name}: what runs on is seen, read, shown beside the chat, and stopped`, async () => {
    const home = path.join(folder, name);
    const running = await startCore({ release, home });
    const project = repository(path.join(home, 'shop'), { 'server.mjs': SERVER });
    const { owner } = running;
    const browser = await kind.launch();
    const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
    page.setDefaultTimeout(8_000);
    const shot = (what: string) => SHOTS && page.screenshot({ path: path.join(SHOTS, `running-${name}-${what}.png`) });
    const chat = await owner.call<string>('chats.create', { folder: project, title: 'Serves' });
    const list = () => owner.call<Running[]>('vibeness--running.list', { chat });
    try {
      const [port, other] = [await freePort(), await freePort()];
      await owner.call('chats.send', { chat, text: `leave-running ${path.join(home, 'log.txt')} node server.mjs ${port}` });
      await owner.call('chats.send', { chat, text: `hold node server.mjs ${other} refuses` });
      const all = await until('both', async () => ((await list()).filter((r) => r.ports.length > 0).length === 2 ? list() : null), 12_000);
      expect(all.map((r) => r.ports).flat().sort()).toEqual([port, other].sort());
      expect(all).toHaveLength(2);
      expect(all.every((r) => r.command.includes('server.mjs'))).toBe(true);
      const project2 = new Remote(running.url, running.core.admit({ kind: 'project', folder: project }));
      await expect(project2.call('vibeness--running.list', { chat })).rejects.toThrow();
      await owner.call('chats.send', { chat, text: 'show Done. See [the docs](https://example.com/docs/), https://example.org/a. and `https://code.example`.' });

      await page.goto(`${running.url}/#owner`);
      await page.locator('[data-row]').filter({ hasText: 'Serves' }).first().click().catch(async (e) => { await shot('stuck'); throw e; });
      const line = page.getByRole('group', { name: 'Running commands' });
      await line.getByText('2 commands are running').click();
      const section = page.getByRole('region', { name: 'Running', exact: true });
      const left = section.getByRole('listitem').filter({ hasText: `server.mjs ${port}` });
      await left.locator('summary').click();
      await left.getByText('ready', { exact: true }).waitFor();
      expect((await page.getByRole('region', { name: 'Links' }).getByRole('link').allInnerTexts()).map((t) => t.trim().replace(/\s+/g, ' '))).toEqual(['example.org/a', 'the docs example.com/docs']);
      await shot('overview');

      await left.getByRole('button', { name: `localhost:${port}` }).click();
      const web = page.getByRole('region', { name: 'Browser' });
      const inside = web.frameLocator('iframe');
      await inside.getByText('The shop').waitFor();
      await inside.getByRole('button').click();
      const wide = Number(await inside.getByRole('button').innerText());
      await web.getByRole('button', { name: 'As wide as a phone' }).click();
      await until('it is narrower', async () => (await inside.getByRole('button').click(), Number(await inside.getByRole('button').innerText()) === Math.min(390, wide)));
      await shot('browser');
      const address = web.getByLabel('Address');
      await address.fill(`localhost:${other}`);
      await address.press('Enter');
      await web.getByText('does not let itself be shown').waitFor();
      await address.fill('example.com');
      await address.press('Enter');
      await web.getByRole('alert').waitFor();
      // It is shown as soon as there is one.
      const late = await freePort();
      await address.fill(String(late));
      await address.press('Enter');
      await web.getByText('Nothing answers').waitFor();
      await owner.call('chats.send', { chat, text: `leave-running ${path.join(home, 'late.txt')} node server.mjs ${late}` });
      await inside.getByText('The shop').waitFor();

      await openPanel(page, 'Overview');
      await left.getByRole('button', { name: /^Stop / }).click();
      await left.waitFor({ state: 'detached' });
      expect((await list()).some((r) => r.ports.includes(port))).toBe(false);
      await expect(fetch(`http://127.0.0.1:${port}`)).rejects.toThrow();
    } finally {
      // Nothing of a test stays behind.
      for (const { pid } of await list().catch(() => [])) await owner.call('vibeness--running.stop', { chat, pid }).catch(() => {});
      await browser.close();
      await running.stop();
    }
  }, 60_000);
}
