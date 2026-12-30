/** Which login the agents of a server use: what it is without a word, what stays from before, and how a desktop changes it. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import type { LoginThere } from '../src/base/logins-there.ts';
import { newIdentity } from '../src/hosts/identity.ts';
import { readLink } from '../src/hosts/pairing.ts';
import { Program } from '../src/program/program.ts';
import { AGENT, chatOf, drop, freePort, openSettings, PLAIN_SHELL, releases, Remote, startCore, temp, textOf, until } from './help.ts';
import { relayHere } from './relay.ts';
import { oldDevice } from './hosts-old.ts';

const SHOTS = process.env.SHOTS;
const NAMES = ['PATH', 'SHELL', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'FAKE_OLD', 'FAKE_AGY', 'FAKE_SSH_LOG', 'FAKE_SSH_HOME'];
const usual = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
const MUSE = { id: 'p-muse', name: 'Muse', color: '#38bdf8' };
const WORK = { id: 'p-work', name: 'Work', color: '#34d399' };
let folder: string;
let one: string;
let two: string;
let browser: Browser;
let count = 0;
/** What `~/.claude` and `~/.codex` are on the server. */
let common: { claude: string; codex: string };
const stops: Array<() => unknown> = [];

beforeAll(async () => {
  folder = temp();
  ({ one, two } = await releases(folder));
  browser = await chromium.launch();
  const bin = path.join(folder, 'bin');
  mkdirSync(bin);
  // Claude Code and Codex answer like the agent of the tests, with the logins that Vibeness gives them.
  for (const name of ['claude-agent-acp', 'codex-acp']) writeFileSync(path.join(bin, name), `#!/bin/sh\nexec node "${AGENT.args[0]}"\n`, { mode: 0o755 });
}, 30_000);
afterAll(async () => {
  await browser.close();
  drop(folder);
});
beforeEach(() => {
  for (const name of NAMES) if (name !== 'PATH') delete process.env[name];
  common = { claude: path.join(folder, `claude-${++count}`), codex: path.join(folder, `codex-${count}`) };
  for (const at of Object.values(common)) mkdirSync(at);
  Object.assign(process.env, { PATH: `${path.join(folder, 'bin')}:${usual.PATH}`, SHELL: PLAIN_SHELL, CLAUDE_CONFIG_DIR: common.claude, CODEX_HOME: common.codex });
});
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  for (const name of NAMES) if (usual[name] === undefined) delete process.env[name]; else process.env[name] = usual[name];
});

const signIn = (at: string, who: string) => (mkdirSync(at, { recursive: true }), writeFileSync(path.join(at, 'login'), who));
const privateOf = (home: string, profile: string, feature = 'claude') => path.join(home, 'data/profiles', profile, 'private', feature);
/** Which kind of login each profile has there, by feature. */
function kindsIn(home: string): Record<string, Record<string, string>> {
  const { logins, uses } = JSON.parse(readFileSync(path.join(home, 'data/logins.json'), 'utf8'));
  const kindOf = (id: string) => logins.find((l: any) => l.id === id).kind;
  return Object.fromEntries(Object.entries<any>(uses).map(([profile, of]) => [profile, Object.fromEntries(Object.entries<any>(of).map(([feature, { main }]) => [feature, kindOf(main)]))]));
}
/** A home that an earlier version has left, with these profiles and settings. */
function homeOf(settings: object = {}, profiles = [MUSE]) {
  const home = path.join(folder, `server-${++count}`);
  mkdirSync(path.join(home, 'data'), { recursive: true });
  const all = [{ id: 'default', name: 'Personal', color: '#8b5cf6' }, ...profiles].map((p) => ({ ...p, folder, wants: {} }));
  writeFileSync(path.join(home, 'data/profiles.json'), JSON.stringify({ profiles: all, settings }));
  return home;
}
async function serve({ home = path.join(folder, `server-${++count}`), release = one }: { home?: string; release?: string } = {}) {
  const program = new Program({ home, release, port: await freePort(), agent: AGENT, serve: { name: 'box', folder }, unsigned: true });
  await program.start();
  stops.push(() => program.stop());
  return { home, program, link: async () => (await new Remote(program.url, program.token).call<{ link: string }>('devices.link')).link };
}
/** A desktop, with a call that may be for the host. */
async function desk(server: Awaited<ReturnType<typeof serve>>, profiles = ['Muse']) {
  const home = path.join(folder, `desk-${++count}`);
  const running = await startCore({ release: one, home, hosts: true });
  stops.push(running.stop);
  const { owner, url } = running;
  const ids: string[] = [];
  for (const name of profiles) ids.push(name === 'Personal' ? 'default' : await owner.call<string>('profiles.add', { name, folder }));
  const host = await owner.call<string>('hosts.add', { link: await server.link() }, ids[0]);
  if (ids.length > 1) await owner.call('hosts.assign', { id: host, profiles: ids });
  const online = () => until('the host', async () => (await owner.states())['base.hosts'].find((h: any) => h.id === host)?.state === 'online');
  await online();
  const at = async <T = any>(action: string, args: unknown, profile = ids[0]): Promise<T> => {
    const response = await fetch(`${url}/call`, { method: 'POST', headers: { 'x-token': 'owner' }, body: JSON.stringify({ action, args, profile, host }) });
    const { result, error } = (await response.json()) as { result: T; error?: string };
    if (error) throw new Error(error);
    return result;
  };
  const login = (profile = ids[0], agent = 'claude.agent') => at<LoginThere>('agents.login', { agent }, profile);
  const use = (choice: string, profile = ids[0], agent = 'claude.agent') => at<LoginThere>('agents.use-login', { agent, login: choice }, profile);
  const begin = (title: string, profile = ids[0], agent = 'claude.agent') => at<string>('chats.create', { folder, title, agent }, profile);
  const own = (chat: string) => chatOf(server.home, chat.split('~')[1]!);
  const send = (chat: string, text: string) => owner.call('chats.send', { chat, text }, own(chat).profile);
  const say = async (chat: string, text: string) => {
    const { length } = own(chat).messages;
    await send(chat, text);
    await until(`an answer to ${text}`, () => own(chat).messages.length >= length + 2 && !own(chat).run?.working && own(chat).waiting.length === 0);
    return textOf(own(chat));
  };
  return { ...running, home, host, ids: ids as [string, ...string[]], at, login, use, begin, own, send, say };
}

test('on a server, every profile uses its login; on this computer an added one still has its own', async () => {
  signIn(common.claude, 'ann@work.example');
  signIn(common.codex, 'ChatGPT');
  const server = await serve();
  const { owner, home, ids, login, begin, say } = await desk(server, ['Muse', 'Personal']);
  for (const profile of ids) {
    expect(await login(profile)).toMatchObject({ login: 'computer', account: { signedIn: true, name: 'ann@work.example · max' }, other: null });
    expect(await login(profile, 'codex.agent')).toMatchObject({ login: 'computer', account: { signedIn: true, name: 'ChatGPT' } });
  }
  expect(await say(await begin('x'), 'env CLAUDE_CONFIG_DIR')).toContain(common.claude);
  // No folder was made for a login that nobody has asked for.
  expect(kindsIn(server.home)[ids[0]]).toEqual({ claude: 'computer', codex: 'computer' });
  expect(existsSync(privateOf(server.home, ids[0]))).toBe(false);
  // It has one login for everybody, wherever it is.
  process.env.FAKE_AGY = '0';
  expect(await login(ids[0], 'antigravity.agent')).toMatchObject({ login: null, shared: [{ id: 'default' }] });

  expect([kindsIn(home).default!.claude, kindsIn(home)[ids[0]]!.claude]).toEqual(['computer', 'own']);
  expect(await owner.call('agents.account', { agent: 'claude.agent' }, ids[0])).toEqual({ signedIn: false });
  expect(await owner.call('agents.account', { agent: 'claude.agent' })).toMatchObject({ signedIn: true });
  expect(existsSync(path.join(home, 'data/profiles', ids[0], 'private/claude/login'))).toBe(false);
}, 40_000);

test('a server without a login says so, and signing in there is for the login that is chosen', async () => {
  const server = await serve();
  const { ids, at, login, use } = await desk(server);
  expect(await login()).toEqual({ login: 'computer', account: { signedIn: false }, other: null, shared: [] });
  /** What the button does: the command in a new shell of the profile. */
  const signInThere = async (who: string, into: string) => {
    const id = await at<string>('terminal.open', { folder, cols: 80, rows: 24, command: 'claude auth login' });
    await until(`${who} to be signed in`, async () => {
      if (existsSync(path.join(into, 'login'))) return true;
      // Not before the command is typed and asks.
      await Bun.sleep(1_500);
      await at('terminal.write', { id, text: `${who}\r` });
      return false;
    });
  };
  await signInThere('ann', common.claude);
  expect((await login()).account).toEqual({ signedIn: true, name: expect.stringContaining('ann') });
  const mine = privateOf(server.home, ids[0]);
  expect(existsSync(mine)).toBe(false);
  expect(await use('own')).toMatchObject({ login: 'own', account: { signedIn: false } });
  expect(kindsIn(server.home)[ids[0]]).toEqual({ claude: 'own', codex: 'computer' });
  await signInThere('bob', mine);
  expect((await login()).account!.name).toContain('bob');
  expect(readFileSync(path.join(common.claude, 'login'), 'utf8')).toContain('ann');
}, 40_000);

test('what an added profile has used before stays; what was only started does not count, and nothing is moved', async () => {
  signIn(common.claude, 'ann@work.example');
  signIn(common.codex, 'ChatGPT');
  const profiles = ['signed', 'talked', 'started', 'empty', 'chosen', 'folder'].map((name) => ({ id: `p-${name}`, name, color: '#38bdf8' }));
  const chosen = path.join(folder, `chosen-${++count}`);
  signIn(chosen, 'eve@chosen.example');
  const home = homeOf({ 'p-chosen': { claude: { login: 'own' }, codex: { login: 'computer' } }, 'p-folder': { claude: { login: 'folder', path: chosen } } }, profiles);
  signIn(privateOf(home, 'p-signed'), 'bob@own.example');
  mkdirSync(path.join(privateOf(home, 'p-talked'), 'projects/x'), { recursive: true });
  writeFileSync(path.join(privateOf(home, 'p-talked'), 'projects/x/s-1.jsonl'), `${JSON.stringify({ type: 'user', cwd: folder, message: { role: 'user', content: 'hello' } })}\n`);
  mkdirSync(path.join(privateOf(home, 'p-started'), 'projects'), { recursive: true });
  writeFileSync(path.join(privateOf(home, 'p-started'), '.claude.json'), '{"numStartups":1}');
  mkdirSync(privateOf(home, 'p-empty'), { recursive: true });
  // One that was chosen is not looked at.
  signIn(privateOf(home, 'p-chosen', 'codex'), 'an API key');
  const files = () => readdirSync(path.join(home, 'data/profiles'), { recursive: true }).map(String).filter((name) => name.includes('private')).sort();
  const before = files();
  const server = await serve({ home });
  const kinds = () => { const of = kindsIn(home); return Object.fromEntries(profiles.map(({ id }) => [id.slice(2), of[id]!.claude])); };
  expect(kinds()).toEqual({ signed: 'own', talked: 'own', started: 'computer', empty: 'computer', chosen: 'own', folder: 'folder' });
  expect(kindsIn(home)['p-chosen']!.codex).toBe('computer');
  expect(files()).toEqual(before);
  expect(readFileSync(path.join(privateOf(home, 'p-signed'), 'login'), 'utf8')).toBe('bob@own.example');

  const link = readLink(await server.link());
  const device = await oldDevice(server.program.url, link, newIdentity(), link.secret);
  stops.push(() => device.close());
  device.say({ begin: profiles });
  await until('it is let in', () => device.heard.some((h) => h.ready));
  const login = async (id: string) => (await device.ask({ call: `look ${id}`, action: 'agents.login', args: { agent: 'claude.agent' }, profile: id })).ok;
  expect(await login('p-signed')).toMatchObject({ login: 'own', account: { name: 'bob@own.example · max' }, shared: [] });
  expect(await login('p-talked')).toMatchObject({ login: 'own', account: { signedIn: false }, other: { name: 'ann@work.example · max' } });
  expect(await login('p-started')).toMatchObject({ login: 'computer', account: { name: 'ann@work.example · max' }, shared: [{ id: 'p-empty', name: 'empty' }] });
  // Where it is, nobody outside hears.
  const said = await login('p-folder');
  expect(said).toMatchObject({ login: 'folder', account: { name: 'eve@chosen.example · max' } });
  expect(JSON.stringify(said)).not.toContain(chosen);
}, 40_000);

test('an agent that cannot say whether somebody is signed in leaves the login as it was', async () => {
  const home = homeOf();
  mkdirSync(privateOf(home, MUSE.id), { recursive: true });
  writeFileSync(path.join(privateOf(home, MUSE.id), '.claude.json'), '{}');
  process.env.FAKE_OLD = 'yes';
  await serve({ home });
  expect(kindsIn(home)[MUSE.id]!.claude).toBe('own');
}, 20_000);

test('there and back from the desktop: it holds for new chats, and those that have begun keep theirs, also after a new core', async () => {
  signIn(common.claude, 'ann@work.example');
  const server = await serve();
  const { ids, login, use, begin, own, send, say } = await desk(server);
  const mine = privateOf(server.home, ids[0]);
  const busy = await begin('busy');
  await send(busy, 'count 60 30');
  await until('the answer to begin', () => textOf(own(busy)).startsWith('1 2'));

  expect(await use('own')).toMatchObject({ login: 'own', account: { signedIn: false }, other: { signedIn: true, name: 'ann@work.example · max' } });
  expect(own(busy).run?.working).toBe(true);
  await send(busy, 'env CLAUDE_CONFIG_DIR');
  expect(await server.program.use(two)).toBe(true);
  await until('both answers', () => own(busy).messages.length === 4 && !own(busy).run?.working && own(busy).waiting.length === 0, 20_000);
  expect(textOf(own(busy), 1).trim()).toBe(Array.from({ length: 60 }, (_, i) => i + 1).join(' '));
  expect(own(busy).messages.map((m) => m.error)).toEqual([undefined, undefined, undefined, undefined]);
  expect(textOf(own(busy))).toContain(common.claude);
  const next = await begin('next');
  expect(await say(next, 'env CLAUDE_CONFIG_DIR')).toContain(mine);
  // The other agent has not noticed.
  expect(await login(ids[0], 'codex.agent')).toMatchObject({ login: 'computer' });

  expect(await use('computer')).toMatchObject({ login: 'computer', account: { signedIn: true } });
  expect(await say(await begin('last'), 'env CLAUDE_CONFIG_DIR')).toContain(common.claude);
  expect(await say(next, 'env CLAUDE_CONFIG_DIR')).toContain(mine);
  // It is the same one each time, and not one more.
  const before = readFileSync(path.join(server.home, 'data/logins.json'), 'utf8');
  await use('own');
  await use('computer');
  expect(readFileSync(path.join(server.home, 'data/logins.json'), 'utf8')).toBe(before);
  expect(readFileSync(path.join(common.claude, 'login'), 'utf8')).toBe('ann@work.example');
}, 60_000);

test('two profiles on one server: they hear of each other as long as they share a login', async () => {
  signIn(common.claude, 'ann@work.example');
  const server = await serve();
  const { ids, login, use, begin, say } = await desk(server, ['Muse', 'Work']);
  const [muse, work] = ids as unknown as [string, string];
  // The first profile is on every server, and nobody is in it here.
  expect((await login(muse)).shared).toEqual([{ id: work, name: 'Work' }]);
  expect((await login(work)).shared).toEqual([{ id: muse, name: 'Muse' }]);
  expect(await use('own', work)).toMatchObject({ login: 'own', shared: [], other: { signedIn: true } });
  signIn(privateOf(server.home, work), 'bob@own.example');
  expect(await login(work)).toMatchObject({ account: { name: 'bob@own.example · max' }, other: null });
  expect(await login(muse)).toMatchObject({ account: { name: 'ann@work.example · max' }, shared: [] });
  const [one, two] = await Promise.all([begin('a', muse), begin('b', work)]);
  expect(await say(one, 'env CLAUDE_CONFIG_DIR')).toContain(common.claude);
  expect(await say(two, 'env CLAUDE_CONFIG_DIR')).toContain(privateOf(server.home, work));
}, 40_000);

test('from another computer only this one choice, and only for the profiles that it has here', async () => {
  signIn(common.claude, 'ann@work.example');
  const home = homeOf({}, [MUSE, WORK]);
  const server = await serve({ home });
  const link = readLink(await server.link());
  const device = await oldDevice(server.program.url, link, newIdentity(), link.secret);
  stops.push(() => device.close());
  device.say({ begin: [MUSE] });
  await until('it is let in', () => device.heard.some((h) => h.ready));
  let calls = 0;
  const ask = (action: string, args: object, profile?: string) => device.ask({ call: `c${++calls}`, action, args, profile });
  const agent = 'claude.agent';
  for (const [args, profile, why] of [
    [{ agent, login: 'own' }, WORK.id, 'does not belong to that profile'],
    [{ agent, login: 'own' }, undefined, 'does not belong to that profile'],
    [{ agent, login: 'own' }, 'p-nobody', 'no profile'],
    [{ agent, login: 'own' }, '../../etc', 'no profile'],
    [{ agent, login: 'folder' }, MUSE.id, 'no such login'],
    [{ agent, login: '/etc' }, MUSE.id, 'no such login'],
    [{ agent, login: ['own'] }, MUSE.id, 'no such login'],
    [{ agent }, MUSE.id, 'no such login'],
    [{ agent, login: 'own', path: '/etc' }, MUSE.id, 'Nothing else'],
    [{ agent, login: 'own', feature: 'codex', name: 'path' }, MUSE.id, 'Nothing else'],
    [{ agent: 'antigravity.agent', login: 'own' }, MUSE.id, 'one login for everybody'],
    [{ agent: 'nobody.agent', login: 'own' }, MUSE.id, 'nobody.agent'],
  ] as const) expect((await ask('agents.use-login', args, profile)).error, JSON.stringify([args, profile])).toContain(why);
  expect((await ask('agents.login', { agent }, WORK.id)).error).toContain('does not belong');
  expect((await ask('settings.set', { feature: 'claude', name: 'login', value: 'own' }, MUSE.id)).error).toContain('Not from another computer');
  expect(kindsIn(home)[MUSE.id]).toEqual({ claude: 'computer', codex: 'computer' });
  expect((await ask('agents.use-login', { agent, login: 'own' }, MUSE.id)).ok).toMatchObject({ login: 'own' });
  expect(kindsIn(home)[MUSE.id]).toEqual({ claude: 'own', codex: 'computer' });
  expect(kindsIn(home)[WORK.id]!.claude).toBe('computer');

  // At this computer, that is a matter of the settings, and a page has nothing to do with it.
  const here = await startCore({ release: one, home: path.join(folder, `desk-${++count}`) });
  stops.push(here.stop);
  await expect(here.owner.call('agents.use-login', { agent, login: 'own' })).rejects.toThrow('Only for a server');
  const pageOf = new Remote(here.url, here.core.admit({ kind: 'project', folder, answers: true }));
  await expect(pageOf.call('agents.login', { agent })).rejects.toThrow('Only for a server');
}, 40_000);

test('hosts_connect tells the agent which login is used and whose it is, and where there is another one', async () => {
  const relay = relayHere();
  stops.push(relay.stop);
  signIn(common.claude, 'ann@work.example');
  const home = homeOf({ [MUSE.id]: { codex: { login: 'own' } } });
  signIn(common.codex, 'ChatGPT');
  const server = await serve({ home });
  // It goes to the relay, and shows a link.
  const far = path.join(folder, `far-${++count}`);
  mkdirSync(path.join(far, '.vibeness/program'), { recursive: true });
  writeFileSync(path.join(far, '.vibeness/program/vibeness'), `#!/bin/sh\ncase "$1" in relay) cat >/dev/null ;; pair) echo '${await server.link()}' ;; esac\n`, { mode: 0o755 });
  copyFileSync(path.join(import.meta.dir, 'fake-ssh.sh'), path.join(folder, 'bin/ssh'));
  Object.assign(process.env, { FAKE_SSH_HOME: far, FAKE_SSH_LOG: path.join(folder, 'ssh.log') });

  // The profile that the server knows from before.
  const own = homeOf();
  const { owner, stop } = await startCore({ release: one, home: own, hosts: true });
  stops.push(stop);
  await owner.call('relay.set', { link: relay.link });
  const chat = await owner.call<string>('chats.create', { folder, title: 'x' }, MUSE.id);
  const say = async (text: string) => {
    const { length } = chatOf(own, chat).messages;
    await owner.call('chats.send', { chat, text }, MUSE.id);
    await until(text, () => chatOf(own, chat).messages.length >= length + 2 && !chatOf(own, chat).run?.working, 15_000);
    return textOf(chatOf(own, chat));
  };
  await say('/vibe connect ann@box.example');
  const said = await say('tool hosts_connect {"address":"box.example","user":"ann"}');
  const of = (agent: string) => said.split('\n').find((l) => l.startsWith(`- ${agent}:`));
  expect(of('Claude Code')).toBe('- Claude Code: installed; it uses the login of the server; signed in, a…@work.example · max');
  expect(of('Codex')).toBe('- Codex: installed; it uses a separate login for the profile Muse; not signed in. But somebody is signed in in the login of the server, ChatGPT: the user can choose that one under Settings → Remote hosts and need not sign in');
  expect(of('Antigravity')).toContain('it has one login for the whole server; not signed in');
  expect(said).toContain('MCP servers, skills and permissions');
  // The journal does not get the whole address either.
  expect(readFileSync(path.join(own, 'data/chats', `${chat}.jsonl`), 'utf8')).not.toContain('ann@work');
}, 60_000);

test('no address of an account is written where the program writes what it does', async () => {
  signIn(common.claude, 'ann@work.example');
  const said: string[] = [];
  const { log, error, warn } = console;
  Object.assign(console, Object.fromEntries(['log', 'error', 'warn'].map((name) => [name, (...all: unknown[]) => void said.push(all.map(String).join(' '))])));
  try {
    const server = await serve();
    const { login, use } = await desk(server);
    await login();
    await use('own');
    await use('computer');
  } finally {
    Object.assign(console, { log, error, warn });
  }
  expect(said.join('\n')).not.toContain('ann@');
}, 40_000);

/** The core of this release as if it had never heard of the choice, like those that are out there. */
function withoutChoice(): string {
  const at = path.join(folder, `old-${++count}`);
  cpSync(one, at, { recursive: true });
  let changed = 0;
  for (const name of readdirSync(at, { recursive: true }).map(String).filter((n) => n.endsWith('.js') && n.startsWith('core'))) {
    const file = path.join(at, name);
    const text = readFileSync(file, 'utf8');
    const old = text.replaceAll('agents.login', 'agents.unknown').replaceAll('agents.use-login', 'agents.unknown-too');
    if (old !== text) changed++;
    writeFileSync(file, old);
  }
  expect(changed).toBeGreaterThan(0);
  return at;
}

test('in the window: whose login it is, choosing, a profile beside it, and a server that cannot do it', async () => {
  signIn(common.claude, 'ann@work.example');
  signIn(common.codex, 'ChatGPT');
  const server = await serve();
  const { url, owner, ids, login } = await desk(server, ['Muse', 'Work']);
  const old = await serve({ release: withoutChoice() });
  await owner.call('hosts.add', { link: await old.link(), name: 'cellar' }, ids[0]);
  await owner.call('first.finish');
  const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
  stops.push(() => page.close());
  page.setDefaultTimeout(8_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(`${url}/#owner`);
  await page.getByRole('button', { name: /^Profile:/ }).click();
  await page.getByRole('menuitemradio', { name: 'Muse', exact: true }).click();
  await openSettings(page, 'Remote hosts');
  const row = (host: string, agent: string) => page.getByRole('listitem', { name: host, exact: true }).getByRole('listitem').filter({ hasText: agent });
  const claude = row('box', 'Claude Code');
  await claude.getByText('Login of the server · ann@work.example · max').waitFor();
  await row('box', 'Codex').getByText('Login of the server · ChatGPT').waitFor();
  await row('box', 'Antigravity').getByText('One login for the whole server').waitFor();
  await claude.getByRole('note').getByText('Work has the same login there').waitFor();
  await page.getByRole('listitem', { name: 'box', exact: true }).getByText('chats get its MCP servers, skills and permissions').waitFor();
  const shot = async (name: string) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOTS, `logins-${name}.png`) });
  };
  await shot('server');
  // The one that cannot do it says why, and still who is signed in as far as it knows.
  const far = row('cellar', 'Claude Code');
  await far.getByText('The Vibeness on this server is an older one').waitFor();
  expect(await far.getByRole('combobox').count()).toBe(0);

  await claude.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Separate, for Muse' }).waitFor();
  await shot('choice');
  await page.getByRole('option', { name: 'Separate, for Muse' }).click();
  await claude.getByText('Separate, for Muse · Nobody is signed in').waitFor();
  await claude.getByRole('status').getByText('It holds for new chats').waitFor();
  await claude.getByText('Login of the server: ann@work.example · max.').waitFor();
  await claude.getByRole('button', { name: 'Sign in there' }).waitFor();
  expect(await claude.getByRole('note').count()).toBe(0);
  await shot('separate');
  expect((await login()).login).toBe('own');
  await claude.getByRole('button', { name: 'Use that one' }).click();
  await claude.getByText('Login of the server · ann@work.example · max').waitFor();
  expect((await login()).login).toBe('computer');
  expect(problems).toEqual([]);
}, 60_000);
