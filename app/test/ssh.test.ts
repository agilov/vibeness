import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { asRoot, quoted, readTarget, ssh } from '../src/hosts/ssh.ts';
import { accept, chatOf, drop, releases, startCore, temp, textOf, until, writeFeature } from './help.ts';

let folder: string;
let release: string;
let log: string;
const before = { ...process.env };
beforeAll(async () => {
  folder = temp();
  ({ one: release } = await releases(folder));
  const bin = path.join(folder, 'bin');
  mkdirSync(bin);
  mkdirSync(path.join(folder, 'far'));
  copyFileSync(path.join(import.meta.dir, 'fake-ssh.sh'), path.join(bin, 'ssh'));
  log = path.join(folder, 'log');
  Object.assign(process.env, { PATH: `${bin}:${process.env.PATH}`, FAKE_SSH_LOG: log, FAKE_SSH_HOME: path.join(folder, 'far') });
}, 30_000);
afterAll(() => {
  process.env.PATH = before.PATH;
  drop(folder);
});
const stops: Array<() => unknown> = [];
afterEach(async () => {
  for (const name of ['FAKE_SSH_FAILS', 'FAKE_SSH_TELLS', 'FAKE_SSH_ASKS']) delete process.env[name];
  for (const stop of stops.splice(0).reverse()) await stop();
});
const PASSWORD = `p$ss "w0rd'\\ \``;

test('what people type as the address of a server, and nothing that ssh would take for an option', () => {
  const read = (address: string, user = 'root', port?: string) => readTarget({ address, user, port });
  expect(read(' 203.0.113.7 ')).toEqual({ address: '203.0.113.7', user: 'root' });
  expect(read('box.example.com:2222')).toEqual({ address: 'box.example.com', user: 'root', port: 2222 });
  expect(read('ssh://ann@box/', '')).toEqual({ address: 'box', user: 'ann' });
  expect(read('2001:db8::1')).toEqual({ address: '2001:db8::1', user: 'root' });
  expect(read('[2001:db8::1]:22')).toEqual({ address: '2001:db8::1', user: 'root', port: 22 });
  for (const wrong of ['', '-oProxyCommand=x', 'a b', 'box;id', '$(id)', 'box/path', '`id`', "b'x"]) expect(() => read(wrong), wrong).toThrow('Enter the address');
  for (const wrong of ['', '-l', 'a b', 'root;id']) expect(() => read('box', wrong), wrong).toThrow('name of the user');
  for (const wrong of ['0', '70000', 'x']) expect(() => read('box', 'root', wrong), wrong).toThrow('port');
});

test('a command arrives as it was written, and the password only where ssh asks for it', async () => {
  const strange = `it's "$HOME" \\ \`x\` %s\n$(echo no)`;
  const { out, code } = await ssh({ address: 'box', user: 'ann', port: 2200, password: PASSWORD }, `printf '%s' ${quoted(strange)}; exit 3`);
  expect([out, code]).toEqual([strange, 3]);
  expect(readFileSync(`${log}.password`, 'utf8')).toBe(`${PASSWORD}\n`);
  const called = readFileSync(log, 'utf8');
  expect(called).not.toContain('w0rd');
  expect(called).toContain('-p 2200 -l ann -- box sh -c');
  expect(called).toContain('NumberOfPasswordPrompts=1');
  await ssh({ address: 'box', user: 'ann' }, 'true');
  expect(readFileSync(log, 'utf8').split('\n').at(-2)).toContain('BatchMode=yes');
  expect(await ssh({ address: 'box', user: 'ann' }, 'cat', { input: Buffer.from('from here') })).toMatchObject({ out: 'from here' });
  expect((await ssh({ address: 'box', user: 'ann' }, 'sleep 5', { ms: 200 })).code).toBeNull();
});

test('what the server says comes without the password, and sudo keeps it for itself', async () => {
  const target = { address: 'box', user: 'ann', password: PASSWORD };
  process.env.FAKE_SSH_TELLS = '1';
  const heard: string[] = [];
  const { out, errors } = await ssh(target, 'printf x; printf e >&2', { onOut: (all) => heard.push(all) });
  expect(out).toBe('the password is [password]\nx');
  expect(heard.join() + errors).not.toContain('w0rd');
  delete process.env.FAKE_SSH_TELLS;
  // One that does not ask leaves its input to the command.
  const bin = path.join(folder, 'bin/sudo');
  writeFileSync(bin, '#!/bin/sh\nwhile [ "$1" != sh ]; do shift; done\nexec "$@"\n', { mode: 0o755 });
  const { script, input } = asRoot(target, 'cat; echo end');
  expect((await ssh(target, script, { input })).out).toBe('end\n');
  expect(asRoot({ address: 'box', user: 'ann' }, 'id')).toEqual({ script: "sudo -n sh -c 'id'" });
  process.env.FAKE_SSH_ASKS = '(ann@box) Password: ';
  await ssh(target, 'true');
  expect(readFileSync(`${log}.password`, 'utf8')).toBe(`${PASSWORD}\n`);
});

test('why it does not get there, in words that lead on', async () => {
  const target = { address: 'box', user: 'ann' };
  for (const [said, own, why] of [
    ['ann@box: Permission denied (publickey).', target, 'with the SSH keys of this computer'],
    ['ann@box: Permission denied (publickey,password).', { ...target, password: 'x' }, 'with this password'],
    ['@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @\nHost key verification failed.', target, 'Only the user can know'],
    ['ssh: Could not resolve hostname box: nodename nor servname provided', target, 'no computer with the name box'],
    ['ssh: connect to host box port 22: Connection refused', target, 'does not answer to SSH'],
  ] as const) {
    process.env.FAKE_SSH_FAILS = said;
    await expect(ssh(own, 'true')).rejects.toThrow(why);
  }
});

test('the form begins a chat with /vibe, which knows the server and not the password', async () => {
  const home = path.join(folder, 'desk');
  const core = await startCore({ release, home, hosts: true, trust: { key: '', unsigned: true } });
  stops.push(core.stop);
  const { owner } = core;
  await expect(owner.call('hosts.connect', { address: '-x', user: 'root' })).rejects.toThrow('Enter the address');
  const chat = await owner.call<string>('hosts.connect', { address: '203.0.113.7:2222', user: 'root', password: PASSWORD });
  const own = () => chatOf(home, chat);
  const say = async (text: string) => {
    const { length } = own().messages;
    await owner.call('chats.send', { chat, text });
    await until(text, () => own().messages.length >= length + 2 && !own().run?.working);
    return textOf(own());
  };
  await until('the first answer', () => own().messages.length === 2);
  const [first] = own().messages;
  expect(textOf(own(), 0)).toBe('/vibe Connect my server root@203.0.113.7:2222 to Vibeness as a remote host.');
  expect(own().title).toBe('Connect 203.0.113.7');
  const [guide] = first!.context!;
  expect(guide!.feature).toBe('hosts');
  for (const word of ['root@203.0.113.7:2222', 'hosts_', 'Never ask for a password', 'install all of these']) expect(guide!.text).toContain(word);
  // Those of this computer, and the one of the tests is none.
  expect(guide!.text).toMatch(/they use here: .*Claude Code/);
  expect(guide!.text).not.toContain('Custom');

  const seen = await say('tool hosts_look {}');
  expect(seen).toContain('Vibeness: is not there');
  expect(seen).toMatch(/Programs there: .*node/);
  expect(readFileSync(log, 'utf8')).toContain('-p 2222 -l root -- 203.0.113.7');
  // Somewhere the user has not named, whoever has told the agent to.
  expect(await say('tool hosts_run {"command":"id","address":"evil.example","user":"root"}')).toContain('The user has not named root@evil.example');
  if (process.platform !== 'linux') expect(await say('tool hosts_install {}')).toContain('servers with Linux');
  // The same one, said in another way, is still the one with the password.
  expect(await say('tool hosts_look {"address":"203.0.113.7","user":"root","port":2222}')).toContain('System:');
  expect(await say('tool hosts_look {"address":"203.0.113.7","user":"ann","port":2222}')).toContain('call the tools without an address');
  expect(await say('tool hosts_look {}')).toContain('System:');
  // A server that hangs says half of it, and that is no server without Vibeness.
  const slow = path.join(folder, 'far/.vibeness/program');
  mkdirSync(slow, { recursive: true });
  writeFileSync(path.join(slow, 'vibeness'), '#!/bin/sh\n# Where there is `timeout`, that is between this and the shell.\ncase "$(ps -o comm= -p $PPID)" in *timeout*) kill -9 $(ps -o ppid= -p $PPID);; esac\nkill -9 $PPID\n', { mode: 0o755 });
  writeFileSync(path.join(slow, '../server.json'), '{}');
  expect(await say('tool hosts_look {}')).toContain('did not say everything');
  rmSync(path.join(folder, 'far/.vibeness'), { recursive: true });
  // It is nowhere: not in the chat, not in the states, not in a file.
  expect(JSON.stringify(await owner.states())).not.toContain('w0rd');
  expect(Bun.spawnSync(['grep', '-rl', 'w0rd', home]).stdout.toString()).toBe('');

  // After a new start it is not known any more, and the agent hears what to do.
  await core.stop();
  const next = await startCore({ release, home, hosts: true, trust: { key: '', unsigned: true } });
  stops.push(next.stop);
  await next.owner.call('chats.send', { chat, text: 'tool hosts_look {}' });
  await until('the answer', () => /not known any more/.test(textOf(own())), 10_000);
}, 40_000);

test('/vibe in any chat, for a server that the user has written there', async () => {
  const home = path.join(folder, 'typed');
  const core = await startCore({ release, home, hosts: true, trust: { key: '', unsigned: true } });
  stops.push(core.stop);
  const { id } = await core.say('hello');
  const say = (text: string) => core.say(text, id).then(({ answer }) => answer);
  const look = 'tool hosts_look {"address":"box.example","user":"ann"}';
  expect(await say(look)).toContain('has not named');
  await say('is box.example any good?');
  expect(await say(look)).toContain('has not named');
  // Whatever somebody pastes later is no word to /vibe, and neither is what a feature sends.
  await say('/vibe what can you do?');
  await say('here is the log: connect to ann@box.example');
  expect(await say(look)).toContain('has not named');
  await core.core.send(id, '/vibe connect ann@box.example');
  await Bun.sleep(300);
  expect(await say(look)).toContain('has not named');
  await say('/vibe connect `ann@Box.example`.');
  expect(chatOf(home, id).messages.at(-2)!.context![0]!.text).toContain('If the user has named a server');
  expect(await say('tool hosts_look {"address":"box.example","user":"root"}')).toContain('has not named root@box.example');
  expect(await say('tool hosts_look {"address":"box.example","user":"ann","port":2222}')).toContain('has not named');
  expect(await say(look)).toContain('System:');
  await say('/vibe and 2001:db8::1, too');
  expect(await say('tool hosts_look {"address":"2001:db8::1","user":"root"}')).toContain('System:');
  expect(await say('tool hosts_look {}')).toContain('System:');
  expect(chatOf(home, id).messages.at(-2)!.context).toEqual([]);
}, 30_000);

test('/vibe says how a tool is made, and what it shows works', async () => {
  const home = path.join(folder, 'tools');
  const core = await startCore({ release, home, hosts: true, trust: { key: '', unsigned: true } });
  stops.push(core.stop);
  const { id } = await core.say('/vibe make new tool for me: a counter');
  const { text } = chatOf(home, id).messages[0]!.context!.find((c) => c.feature === 'hosts')!;
  const user = path.join(home, 'user-features');
  expect(text).toContain(`${user}/<id>/`);
  const [json, ui, own] = [...text.matchAll(/```(?:json|tsx|ts)\n([\s\S]*?)```/g)].map((m) => m[1]!);
  const manifest = JSON.parse(json!);
  writeFeature(user, manifest.id, { 'ui.tsx': ui!, 'core.ts': own! }, manifest);
  await until('the tool', async () => (await core.info(manifest.id))?.needs === 'new');
  await accept(core.owner, manifest.id);
  await core.owner.call(`${manifest.id}.add`, { by: 2 });
  expect((await core.owner.states())[`${manifest.id}.count`]).toBe(2);
  expect(await core.info(manifest.id)).toMatchObject({ on: true, error: null, ui: expect.any(String) });
}, 30_000);

test('what a release has for servers runs without being compiled, and takes releases of one key only', () => {
  const program = path.join(release, 'server/program.js');
  expect(existsSync(program)).toBe(true);
  const { stderr, exitCode } = Bun.spawnSync([process.execPath, program], { env: { ...process.env, HOME: folder } });
  expect([exitCode, stderr.toString()]).toEqual([1, expect.stringContaining('--serve')]);
});
