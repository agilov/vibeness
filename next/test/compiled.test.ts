import { afterAll, beforeAll, expect, test } from 'bun:test';
import { once } from 'node:events';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { likeInTerminal } from '../src/platform/packaged.ts';
import { accept, AGENT, chatOf, drop, freePort, Remote, startCore, temp, textOf, until, writeFeature } from './help.ts';

let folder: string;
let release: string;
let file: string;
beforeAll(async () => {
  folder = temp();
  file = path.join(folder, 'vibeness-next');
  [release] = await Promise.all([
    buildRelease(path.join(folder, 'r'), '1'),
    Bun.$`bun build ${path.join(import.meta.dir, '../src/program/main.ts')} --compile --outfile ${file}`.quiet(),
  ]);
}, 30_000);
afterAll(() => drop(folder));

test('the compiled program needs neither Bun nor the repository', async () => {
  const home = path.join(folder, 'home');
  writeFeature(path.join(home, 'user-features'), 'mine', {
    'core.ts': 'import { AgentTool, feature } from "@vibeness/sdk"; export default feature((v) => v.add(AgentTool, { description: "", input: {}, run: () => "built here" }, { name: "say" }));',
  });
  const node = path.dirname(Bun.which('node')!);
  const child = Bun.spawn([file, '--release', release, '--home', home, '--port', String(await freePort()), '--agent', `node ${AGENT.args[0]}`], {
    cwd: '/',
    env: { PATH: `/usr/bin:/bin:${node}`, HOME: home },
    stdout: 'pipe',
  });
  const { value } = await child.stdout.getReader().read();
  const [url, token] = new TextDecoder().decode(value).trim().split('/#');
  const core = new Remote(url!, token!);
  await accept(core, 'mine');
  const chat = await core.call<string>('chats.create', { folder: '/', title: 'x' });
  await core.call('chats.send', { chat, text: 'tool mine_say' });
  await until('the answer', () => textOf(chatOf(home, chat)) === 'built here');
  child.kill('SIGTERM');
  expect(await child.exited).toBe(0);
  expect(Bun.spawnSync(['ps', '-Ao', 'command=']).stdout.toString()).not.toContain(release);
}, 30_000);

test('compiled, it serves without a window, and lets a desktop in', async () => {
  const home = path.join(folder, 'served');
  const env = { PATH: `/usr/bin:/bin:${path.dirname(Bun.which('node')!)}`, HOME: folder, SHELL: '/bin/sh' };
  const child = Bun.spawn([file, '--serve', '--release', release, '--home', home, '--port', String(await freePort()), '--folder', folder, '--agent', `node ${AGENT.args[0]}`], { cwd: '/', env, stdout: 'pipe' });
  let said = '';
  void (async () => {
    for await (const bytes of child.stdout as unknown as AsyncIterable<Uint8Array>) said += new TextDecoder().decode(bytes);
  })();
  await until('what to do next', () => said.includes('vibeness-next login'), 15_000);
  const [link] = /vb2:\S+/.exec(Bun.spawnSync([file, 'pair', '--home', home], { env }).stdout.toString())!;
  const here = await startCore({ release, home: path.join(folder, 'desk'), hosts: true });
  await here.owner.call('hosts.add', { link });
  expect(Bun.spawnSync([file, 'devices', '--home', home], { env }).stdout.toString()).toContain('connected');
  await here.stop();
  child.kill('SIGTERM');
  expect(await child.exited).toBe(0);
}, 30_000);

/** As the shell of the desktop starts it from Finder. */
function forWindow(home: string, shell: string) {
  const child = Bun.spawn([file, '--release', release, '--for-window'], {
    cwd: '/',
    env: { PATH: '/usr/bin:/bin', HOME: home, SHELL: shell, VIBENESS_NEXT_HOME: home },
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const address = async () => {
    const { value } = await child.stdout.getReader().read();
    const [url, token] = new TextDecoder().decode(value).trim().split('/#');
    return { url: url!, token: token! };
  };
  return { child, address };
}

/** A shell whose settings add a folder to the PATH, and say something else, too. */
function shellWith(added: string): string {
  const shell = path.join(folder, 'shell');
  writeFileSync(shell, `#!/bin/sh\necho Welcome\nPATH="${added}:$PATH"\n[ "$1" = -ilc ] && eval "$2" || exec /bin/sh\n`);
  chmodSync(shell, 0o755);
  return shell;
}

test('for a window: ends with it, keeps its address, and one home has one program', async () => {
  const home = path.join(folder, 'window');
  const shell = shellWith('/somewhere/bin');
  const first = forWindow(home, shell);
  const { url, token } = await first.address();
  expect((await new Remote(url, token).states())['base.profiles']).toHaveLength(1);

  const second = forWindow(home, shell);
  expect(await second.child.exited).toBe(1);
  expect(await new Response(second.child.stderr).text()).toContain('Another Vibeness');

  // What the system does when the window is gone, however that came.
  await first.child.stdin.end();
  expect(await first.child.exited).toBe(0);
  expect(existsSync(path.join(home, 'lock'))).toBe(false);

  const again = forWindow(home, shell);
  expect((await again.address()).url).toBe(url);
  await again.child.stdin.end();
  await again.child.exited;

  // Somebody else is there now: another address for this time only.
  const other = net.createServer().listen(Number(new URL(url).port), '127.0.0.1');
  await once(other, 'listening');
  const beside = forWindow(home, shell);
  expect((await beside.address()).url).not.toBe(url);
  await beside.child.stdin.end();
  await beside.child.exited;
  other.close();
  expect(readFileSync(path.join(home, 'port'), 'utf8')).toBe(new URL(url).port);
}, 30_000);

test('for a window: the PATH and the language are those of a terminal', () => {
  const env: NodeJS.ProcessEnv = { PATH: '/usr/bin:/bin', SHELL: shellWith('/somewhere/bin') };
  likeInTerminal(env);
  expect(env.PATH!.split(':')[0]).toBe('/somewhere/bin');
  expect(env.PATH!.split(':').filter((at) => at === '/bin')).toHaveLength(1);
  expect(env.LANG).toBe('en_US.UTF-8');
  const own: NodeJS.ProcessEnv = { PATH: '/bin', SHELL: '/nowhere', LANG: 'ru_RU.UTF-8' };
  likeInTerminal(own);
  expect(own).toMatchObject({ PATH: '/bin', LANG: 'ru_RU.UTF-8' });
});
