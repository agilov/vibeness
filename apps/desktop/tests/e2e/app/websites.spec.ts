import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  GuestClient,
  startRelay,
  type RunningCore,
  type RunningRelay,
} from '@vibeness/testkit';
import { generateIdentityKeyPair } from '@vibeness/protocol';
import { expect, test as base } from '../fixtures';

const SITE = 'https://editor.test';

const test = base.extend<
  { connect: (opts?: Partial<Parameters<typeof GuestClient.connect>[1]> & { link?: string }) => Promise<GuestClient> },
  { relay: RunningRelay }
>({
  relay: [
    async ({}, use) => {
      const relay = await startRelay();
      await use(relay);
      await relay.stop();
    },
    { scope: 'worker', timeout: 40_000 },
  ],
  connect: async ({ core, relay }, use) => {
    const clients: GuestClient[] = [];
    await use(async ({ link, ...opts } = {}) => {
      const client = await GuestClient.connect(link ?? (await createLink(core, relay)).link, {
        origin: SITE,
        ...opts,
      });
      clients.push(client);
      return client;
    });
    for (const client of clients) client.close();
  },
});

async function createLink(core: RunningCore, relay: RunningRelay, origin = SITE) {
  const created = await core.api<{ id: string; link: string }>('/guests', {
    body: { origin, relayUrl: relay.url },
  });
  await expect
    .poll(async () => (await core.api<{ relayConnected: boolean }>('/host/info')).relayConnected)
    .toBe(true);
  return created;
}

type Threads = { activeThreadId: string; threads: Array<{ id: string; title: string; guestOrigin?: string }> };
const guestThread = async (core: RunningCore) =>
  (await core.api<Threads>('/threads')).threads.find((t) => t.guestOrigin)!;

test('a website chats through a link made in Vibeness', async ({ app, relay, connect }) => {
  await app.customize('Hosts');
  const websites = app.page.getByRole('region', { name: 'Websites' });
  await websites.getByLabel('Website', { exact: true }).fill('http://editor.test');
  await websites.getByLabel('Relay').fill(relay.url);
  await websites.getByRole('button', { name: 'Create link' }).click();
  await expect(websites.getByRole('alert')).toHaveText('The website must use https');

  await websites.getByLabel('Website', { exact: true }).fill('editor.test/some/page');
  await websites.getByRole('button', { name: 'Create link' }).click();
  await expect(websites.getByText('Link not used yet')).toBeVisible();
  const link = await websites.getByTestId('guest-link').innerText();

  let site!: GuestClient;
  await expect(async () => {
    site = await connect({ link });
  }).toPass();
  await expect(websites.getByText('Has access')).toBeVisible();
  expect(await site.request('send', 'Hello from the site')).toEqual({ ok: true });
  await expect.poll(() => site.lastReply).toContain('Hello from the site');
  await expect.poll(() => site.status).toBe('idle');

  await websites.getByRole('button', { name: `End access of ${SITE}` }).click();
  await site.waitFor((m): m is Extract<typeof m, { t: 'auth_err' }> => m.t === 'auth_err');
  await expect(websites.getByText('Has access')).toBeHidden();
});

test('only the user approves what a website asks for', async ({ app, connect }) => {
  const site = await connect();
  await site.request('send', '[permission always]');
  await expect.poll(() => site.status).toBe('waiting_approval');
  // The command itself stays in Vibeness.
  expect(JSON.stringify(site.inbox)).not.toContain('echo vibeness');

  await app.page.getByRole('button', { name: 'Review' }).click();
  await expect(app.permission).toContainText('echo vibeness');
  await expect(app.page.getByRole('note')).toContainText(`${SITE} uses this chat`);
  await expect(app.permission.getByRole('button', { name: 'Always allow' })).toHaveCount(0);
  await app.permission.getByRole('button', { name: 'Allow once' }).click();
  await expect.poll(() => site.lastReply).toContain('selected:allow_once');
});

test('keeps asking whatever mode is chosen', async ({ core, connect }) => {
  const site = await connect();
  const session = async () =>
    JSON.parse(await site.ask('[session]')) as { mode: string; options: Record<string, unknown> };
  // Rules like "always allow Bash" from the user's own settings must not reach the site.
  expect(await session()).toMatchObject({
    mode: 'default',
    options: { settingSources: [], strictMcpConfig: true, permissionMode: 'default' },
  });

  const { id: threadId } = await guestThread(core);
  await core.api('/mode', { body: { threadId, modeId: 'auto' } });
  await core.api('/mode', { body: { threadId, modeId: 'vibeness_auto' } });
  await core.api('/provider', { body: { threadId, providerId: 'codex' } });
  expect((await session()).mode).toBe('default');

  await site.ask('[leave-mode auto]');
  expect((await session()).mode).toBe('default');
});

test('a website can be limited to chosen MCP servers', async ({ app, core, relay, world, connect }) => {
  await app.customize('Hosts');
  const websites = app.page.getByRole('region', { name: 'Websites' });
  await websites.getByLabel('Website', { exact: true }).fill(SITE);
  await websites.getByLabel('Relay').fill(relay.url);
  await websites.getByRole('radio', { name: /^Only MCP servers/ }).click();
  await websites.getByRole('checkbox', { name: /^editor/ }).click();
  await websites.getByRole('button', { name: 'Create link' }).click();
  const link = await websites.getByTestId('guest-link').innerText();
  await expect(websites.getByText('MCP: editor')).toBeVisible();
  expect(JSON.stringify(await core.api('/guests'))).not.toContain('secret');

  let site!: GuestClient;
  await expect(async () => {
    site = await connect({ link });
  }).toPass();
  const { mode, options } = JSON.parse(await site.ask('[session]'));
  expect(mode).toBe('default');
  expect(options).toMatchObject({ settingSources: [], strictMcpConfig: true, tools: [] });
  expect(Object.keys(options.mcpServers)).toEqual(['editor']);
  // Not even the path of the project is known to the agent.
  const thread = (await core.api<{ threads: Array<{ guestOrigin?: string; cwd: string }> }>('/threads')).threads.find((t) => t.guestOrigin)!;
  expect(thread.cwd.startsWith(world.vibenessHome)).toBe(true);
  // Looking at the chat does not move the user into that empty folder.
  await app.page.getByRole('button', { name: 'Chats', exact: true }).click();
  await app.threads.first().click();
  await expect(app.page.getByRole('note')).toBeVisible();
  expect((await core.api<{ cwd: string }>('/workspace')).cwd).toBe(world.workspace);

  await expect(
    core.api('/guests', { body: { origin: SITE, relayUrl: relay.url, tools: 'mcp', mcpServers: ['nope'] } }),
  ).rejects.toThrow('no MCP server');
});

test('a website cannot reach anything but its chat', async ({ core, connect }) => {
  const site = await connect();
  const API = '/__vibeness/api';
  const attempts = [
    ['GET', `${API}/threads`],
    ['POST', `${API}/terminal`],
    ['POST', `${API}/host/pair-token`],
    ['POST', `${API}/guests`],
    ['POST', `${API}/permission`],
  ] as const;
  for (const [method, target] of attempts) {
    const reqId = `${method} ${target}`;
    await site.sendRaw({ t: 'http_req', reqId, method, path: target, body: method === 'POST' ? '{}' : undefined });
    const res = await site.waitFor(
      (m): m is Extract<typeof m, { t: 'guest_res' }> => m.t === 'guest_res' && m.reqId === reqId,
    );
    expect(res).toMatchObject({ ok: false, error: 'Not available to websites' });
  }
  await site.sendRaw({ t: 'sse_open', streamId: 's', path: `${API}/events` });
  await site.request('stop');
  expect(site.inbox.filter((m) => m.t === 'http_res' || m.t === 'sse_event')).toEqual([]);
  expect((await core.api<{ sessions: unknown[] }>('/terminal')).sessions).toEqual([]);

  expect(await site.request('send', '/vibe a tool')).toMatchObject({ ok: false });
  expect(await site.request('send', 'x'.repeat(20_001))).toMatchObject({ ok: false });
  // The user's own chats are neither shown nor changed.
  expect(site.messages.size).toBe(0);
  await site.request('send', 'read @/etc/passwd');
  await expect.poll(() => site.lastReply).toContain('@\u200b/etc/passwd');
  expect(JSON.stringify(site.inbox)).not.toContain('Findings');
});

test('a link works for one browser on one website', async ({ core, relay, connect }) => {
  const { link } = await createLink(core, relay);
  await expect(connect({ link, origin: 'https://evil.test' })).rejects.toThrow(`only on ${SITE}`);
  // The relay replaces an origin claimed inside the frame.
  await expect(connect({ link, origin: 'https://evil.test', claimOrigin: SITE })).rejects.toThrow('only on');

  const keyPair = await generateIdentityKeyPair();
  const first = await connect({ link, keyPair });
  await expect(connect({ link })).rejects.toThrow('already used');
  await expect(connect({ link, keyPair, origin: 'https://evil.test' })).rejects.toThrow('only on');

  await first.request('send', 'Remember me');
  await expect.poll(() => first.lastReply).toContain('Remember me');
  // Another tab of the same site shows the same chat and does not depend on the first one.
  const second = await connect({ link, keyPair });
  await expect.poll(() => second.lastReply).toContain('Remember me');
  await second.request('send', 'From the second tab');
  await expect.poll(() => first.lastReply).toContain('From the second tab');
  first.close();
  await second.request('send', 'Still here');
  await expect.poll(() => second.lastReply).toContain('Still here');
  await expect(core.api('/hosts', { body: { pairingToken: link } })).rejects.toThrow('for a website');
});

test('access ends when revoked or expired', async ({ core, relay, world, launch, connect }) => {
  const { id, link } = await createLink(core, relay);
  const keyPair = await generateIdentityKeyPair();
  const site = await connect({ link, keyPair });
  await site.request('send', '[permission]');
  await expect.poll(() => site.status).toBe('waiting_approval');
  await core.api(`/guests?id=${id}`, { method: 'DELETE' });
  await site.waitFor((m): m is Extract<typeof m, { t: 'auth_err' }> => m.t === 'auth_err');
  await expect(connect({ link, keyPair })).rejects.toThrow('not valid');
  // What it had started is cancelled, not left waiting.
  const { threads } = await core.api<{ threads: Array<{ guestOrigin?: string; pendingPermissionCount: number }> }>('/threads');
  expect(threads.find((t) => t.guestOrigin)?.pendingPermissionCount).toBe(0);

  const other = await createLink(core, relay);
  await core.stop();
  const file = path.join(world.vibenessHome, 'daemon/guests.json');
  expect(readFileSync(file, 'utf8')).not.toContain(other.link);
  const saved = JSON.parse(readFileSync(file, 'utf8')) as { grants: Array<{ expiresAt: number }> };
  for (const grant of saved.grants) grant.expiresAt = Date.now() - 1;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(saved));
  const next = await launch();
  expect((await next.api<{ guests: unknown[] }>('/guests')).guests).toEqual([]);
});

test('a website keeps its access and chat after a restart', async ({ core, relay, launch, connect }) => {
  const { link } = await createLink(core, relay);
  const keyPair = await generateIdentityKeyPair();
  const site = await connect({ link, keyPair });
  await site.request('send', 'Before the restart');
  await expect.poll(() => site.lastReply).toContain('Before the restart');
  await expect.poll(() => site.status).toBe('idle');
  await core.stop();

  const next = await launch();
  await expect
    .poll(async () => (await next.api<{ relayConnected: boolean }>('/host/info')).relayConnected)
    .toBe(true);
  const again = await connect({ link, keyPair });
  await expect.poll(() => again.lastReply).toContain('Before the restart');
  await again.request('send', '[session]');
  await expect.poll(() => again.lastReply).toContain('"mode":"default"');
  // The user's own chat stays the default one.
  const { activeThreadId, threads } = await next.api<Threads>('/threads');
  expect(threads.find((t) => t.id === activeThreadId)?.guestOrigin).toBeUndefined();

  await again.request('reset');
  await expect.poll(() => again.messages.size).toBe(0);
});
