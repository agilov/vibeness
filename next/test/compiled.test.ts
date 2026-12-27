import { afterAll, beforeAll, expect, test } from 'bun:test';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { AGENT, chatOf, drop, freePort, Remote, temp, textOf, until, writeFeature } from './help.ts';

let folder: string;
beforeAll(() => void (folder = temp()));
afterAll(() => drop(folder));

test('the compiled program needs neither Bun nor the repository', async () => {
  const release = await buildRelease(path.join(folder, 'r'), '1');
  const file = path.join(folder, 'vibeness-next');
  await Bun.$`bun build ${path.join(import.meta.dir, '../src/program/main.ts')} --compile --outfile ${file}`.quiet();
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
  await core.call('features.accept', { id: 'mine', origin: 'user' });
  const chat = await core.call<string>('chats.create', { folder: '/', title: 'x' });
  await core.call('chats.send', { chat, text: 'tool mine_say' });
  await until('the answer', () => textOf(chatOf(home, chat)) === 'built here');
  child.kill('SIGTERM');
  expect(await child.exited).toBe(0);
  expect((await Bun.$`ps -Ao command=`.quiet().text()).includes(release)).toBe(false);
}, 30_000);
