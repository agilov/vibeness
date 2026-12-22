import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { spawn, type ChildProcess } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import {
  createWorld,
  GuestClient,
  startRelay,
  startSite,
  type FakeSite,
  type RunningRelay,
  type World,
} from '@vibeness/testkit';

const CLI = path.join(import.meta.dir, '../dist/cli.js');
let relay: RunningRelay;
let site: FakeSite;
let world: World;
let child: ChildProcess | undefined;

beforeAll(async () => {
  relay = await startRelay();
}, 40_000);
afterAll(() => relay?.stop());
beforeEach(async () => {
  site = await startSite(relay.url);
  world = createWorld({ scenario: 'ready' });
});
afterEach(() => {
  child?.kill('SIGKILL');
  site.stop();
  world.destroy();
});

/** Runs the built command as a user would, in the fake world. */
function run(address: string, ...args: string[]) {
  let output = '';
  const proc = spawn(Bun.which('node')!, [CLI, address, ...args], {
    env: world.env,
    cwd: world.workspace,
  });
  child = proc;
  proc.stdout.on('data', (chunk) => (output += chunk));
  proc.stderr.on('data', (chunk) => (output += chunk));
  const exit = new Promise<number | null>((resolve) => proc.on('exit', resolve));
  return { proc, exit, output: () => output };
}

async function until(check: () => boolean, what: () => unknown): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${JSON.stringify(what())}`);
    await Bun.sleep(20);
  }
}

test('one command gives the website a chat with its own tools only', async () => {
  const command = run(site.address);
  const link = await Promise.race([
    site.link,
    command.exit.then(() => Promise.reject(new Error(command.output()))),
  ]);
  const page = await GuestClient.connect(link, { origin: site.origin });
  await until(() => command.output().includes('Connected.'), command.output);

  const { mode, options } = JSON.parse(await page.ask('[session]'));
  expect(mode).toBe('default');
  expect(options.tools).toEqual([]);
  expect(options.settingSources).toEqual([]);
  expect(options.strictMcpConfig).toBe(true);
  expect(options.allowedTools).toEqual(['mcp__vibeness-site']);
  // The user's own servers are in the world's settings and must not be here.
  expect(options.mcpServers).toEqual({ 'vibeness-site': { type: 'http', ...(site.offer.mcp as object) } });

  // Anything that still asks for approval is refused: nobody is there to answer.
  expect(await page.ask('[permission always]')).toContain('reject_once');

  command.proc.kill('SIGINT');
  expect(await command.exit).toBe(0);
  await page.waitFor((m): m is Extract<typeof m, { t: 'auth_err' }> => m.t === 'auth_err');
  expect(readdirSync(world.env.TMPDIR!)).toEqual([]);
  page.close();
}, 30_000);

async function sessionOf(agent: string) {
  const command = run(site.address, '--agent', agent);
  const page = await GuestClient.connect(await site.link, { origin: site.origin });
  return { command, page, session: JSON.parse(await page.ask('[session]')) };
}

test('Codex gets the tools of the website only', async () => {
  const { page, session } = await sessionOf('codex');
  const { url, headers } = site.offer.mcp as { url: string; headers: object };
  expect(session.mode).toBe('read-only');
  expect(session.codexConfig).toMatchObject({
    web_search: 'disabled',
    sandbox_mode: 'read-only',
    approval_policy: 'never',
    features: { shell_tool: false, unified_exec: false, view_image: false, browser_use: false },
  });
  // The user's own server is switched off by name.
  expect(session.codexConfig.mcp_servers).toEqual({
    mail: { enabled: false },
    'vibeness-site': { url, http_headers: headers, default_tools_approval_mode: 'approve' },
  });
  expect(await page.ask('[permission]')).toContain('reject_once');
  page.close();
}, 30_000);

test('Antigravity gets the tools of the website only', async () => {
  const { page, session } = await sessionOf('antigravity');
  expect(session.args).toEqual(['acp', '--agent', 'vibeness-site', '--include-default-customizations=false', '--sandbox']);
  expect(session.mcpServers).toMatchObject([{ name: 'vibeness-site', url: `${site.origin}/mcp` }]);
  // It asks before every call: only the server of the website is let through.
  expect(await page.ask('[site-tool vibeness-site]')).toBe('Tool: allow');
  expect(await page.ask('[site-tool mail]')).toBe('Tool: deny');
  expect(await page.ask('[permission]')).toContain('reject_once');
  page.close();
}, 30_000);

test('Claude Code does not get what Antigravity may do', async () => {
  const { page } = await sessionOf('claude');
  expect(await page.ask('[site-tool vibeness-site]')).toBe('Tool: deny');
  page.close();
}, 30_000);

test('tells the user, not the website, why Claude failed', async () => {
  world.updateSettings({ agentStartError: 'Secret reason' });
  const command = run(site.address);
  const page = await GuestClient.connect(await site.link, { origin: site.origin });
  await page.request('send', 'Hello');
  await until(() => page.status === 'error', () => page.inbox);
  await until(() => command.output().includes('Secret reason'), command.output);
  expect(JSON.stringify(page.inbox)).not.toContain('Secret reason');
  page.close();
}, 30_000);

test('explains what is missing', async () => {
  world.setHarness('claude', 'signed-out');
  const signedOut = run(site.address);
  expect(await signedOut.exit).toBe(1);
  expect(signedOut.output()).toContain('claude auth login');

  const wrongCode = run(`${site.origin}/connect/OLD`);
  expect(await wrongCode.exit).toBe(1);
  expect(wrongCode.output()).toContain('Get a new command');
}, 30_000);
