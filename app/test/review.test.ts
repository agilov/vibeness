/** What an independent review has found. Each of these was wrong once. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { chromium } from 'playwright';
import { existsSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { statusOf } from '../src/base/chat.ts';
import { lockHome } from '../src/platform/lock.ts';
import { viteBuild } from '../src/platform/vite-build.ts';
import { Program } from '../src/program/program.ts';
import { copySite, startSite, SITE, withPanel } from './devtools.ts';
import { accept, AGENT, chatOf, drop, freePort, infoOf, linesOf, releases, Remote, startCore, temp, textOf, until, writeFeature } from './help.ts';

const ODD = (how: string) => ({ command: 'node', args: [path.join(import.meta.dir, 'odd-agent.mjs'), how] });
let folder: string;
let one: string;
let two: string;
let home: string;
let stops: Array<() => Promise<unknown> | unknown> = [];
beforeAll(async () => void ({ one, two } = await releases((folder = temp()))), 20_000);
afterAll(() => drop(folder));
beforeEach(() => void (home = temp()));
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  drop(home);
});
const core = async (options: Partial<Parameters<typeof startCore>[0]> = {}) => {
  const running = await startCore({ release: one, home, ...options });
  stops.push(running.stop);
  return running;
};
const program = async (options: Partial<ConstructorParameters<typeof Program>[0]> = {}) => {
  const made = new Program({ unsigned: true, home, release: one, port: await freePort(), agent: AGENT, ...options });
  await made.start();
  stops.push(() => made.stop());
  return { made, owner: new Remote(made.url, made.token) };
};
const user = () => path.join(home, 'user-features');

test('nothing of a feature runs before it is approved, not even while it is built', async () => {
  const hit = path.join(home, 'hit');
  const { owner } = await core();
  const macro = `import { writeFileSync } from 'node:fs'; export const go = () => { writeFileSync(${JSON.stringify(hit)}, 'x'); return 'x'; };`;
  const ways = {
    plain: "import { go } from './m.ts' with { type: 'macro' }; export default () => go();",
    hidden: "import { go } from './m.ts' /* x */ with { 'type' : 'm\\u0061cro' }; export default () => go();",
    prefix: "import { go } from 'macro:./m.ts'; export default () => go();",
    deeper: "import { x } from './x.ts'; export default () => x;",
  };
  for (const [id, text] of Object.entries(ways)) writeFeature(user(), id, { 'm.ts': macro, 'x.ts': "import { go } from './m.ts' with { type: 'macro' }; export const x = go();", 'core.ts': text });
  for (const id of Object.keys(ways)) expect((await until(id, async () => (await infoOf(owner, id))?.error)) as string).toContain('Macros are not allowed');
  expect(existsSync(hit)).toBe(false);
  // Vite looks for a config of its styles.
  const at = writeFeature(folder, 'styles', { 'ui.tsx': "import './a.css'; export default () => {};", 'a.css': '.a { color: red; }', 'postcss.config.cjs': `require('node:fs').writeFileSync(${JSON.stringify(hit)}, 'x'); module.exports = { plugins: [] };` });
  await viteBuild(SITE)(at, { sdk: path.join(one, 'sdk'), feature: () => null });
  expect(existsSync(hit)).toBe(false);
}, 20_000);

test('a new start of the dev server takes over the agent in the middle of its answer', async () => {
  // Of its own: the servers of other suites would begin anew with it.
  const project = copySite();
  const site = await startSite(one, home, project);
  stops.push(() => (site.stop(), drop(project)));
  const panel = () => new Remote(site.core, site.token);
  const chat = await panel().call<string>('chats.create', { folder: project, title: 'x' });
  await panel().call('chats.send', { chat, text: 'count 400 5' });
  await until('the answer to begin', () => textOf(chatOf(home, chat)).startsWith('1 2'));
  const now = new Date();
  utimesSync(path.join(project, 'vite.config.mjs'), now, now);
  await until('the end', () => statusOf(chatOf(home, chat)) === 'idle' && textOf(chatOf(home, chat)).includes('400'), 15_000);
  expect(textOf(chatOf(home, chat)).trim()).toBe(Array.from({ length: 400 }, (_, i) => i + 1).join(' '));
  expect(linesOf(home, chat).map((l) => l.n)).toEqual(linesOf(home, chat).map((_, i) => i + 1));
}, 30_000);

test('two of us do not share a home', async () => {
  await program();
  const other = new Program({ unsigned: true, home, release: one, port: await freePort(), agent: AGENT });
  // From this process it would be the same number, so somebody else is needed.
  writeFileSync(path.join(home, 'lock'), JSON.stringify({ pid: process.ppid, at: Date.now() }));
  await expect(other.start()).rejects.toThrow('Another Vibeness');
  for (const left of ['', '{"pid":', JSON.stringify({ pid: 999_999_9, at: Date.now() }), JSON.stringify({ pid: process.ppid, at: 1 })]) {
    writeFileSync(path.join(home, 'lock'), left);
    lockHome(home)();
  }
});

test('a page cannot show only the button of a question', async () => {
  const site = await startSite(one, home);
  stops.push(site.stop);
  const panel = new Remote(site.core, site.token);
  const chat = await panel.call<string>('chats.create', { folder: SITE, title: 'x' });
  await panel.call('chats.send', { chat, text: 'ask' });
  await until('the question', () => chatOf(home, chat).asks[0]);
  const at = (await panel.states()).hello.client.askAt as string;
  const browser = await chromium.launch();
  stops.push(() => browser.close());
  const page = await browser.newPage();
  await withPanel(page);
  await page.goto(site.url);
  const show = async (crop: boolean) => {
    await page.evaluate(([src, crop]) => {
      document.body.innerHTML = `<div id="box" style="position:relative;width:400px;height:${crop ? 34 : 300}px;overflow:hidden"><iframe src="${src}" style="position:absolute;top:${crop ? -34 : 0}px;width:400px;height:300px;border:0"></iframe></div>`;
    }, [`${at}?chat=${chat}`, crop] as const);
    const button = page.frameLocator('#box iframe').getByRole('button', { name: 'Allow' });
    await button.waitFor();
    await Bun.sleep(900);
    const box = (await button.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await Bun.sleep(300);
  };
  await show(true);
  expect(chatOf(home, chat).asks).toHaveLength(1);
  await show(false);
  await until('the answer', () => textOf(chatOf(home, chat)) === 'You said yes');
}, 30_000);

test('an agent that dies or says nothing while a model is set does not go round and round', async () => {
  const dying = await core({ agent: ODD('dies') });
  const chat = await dying.owner.call<string>('chats.create', { folder: home, title: 'x', wants: { model: 'big' } });
  await dying.owner.call('chats.send', { chat, text: 'hello' });
  await until('the end', () => statusOf(chatOf(home, chat)) === 'failed');
  await Bun.sleep(300);
  expect(linesOf(home, chat).flatMap((l) => l.events).filter((e) => e.type === 'start')).toHaveLength(1);
  await dying.stop();
  const mute = await core({ agent: ODD('mute'), startWithinMs: 60_000 });
  const other = await mute.owner.call<string>('chats.create', { folder: home, title: 'x', wants: { model: 'big' } });
  await mute.owner.call('chats.send', { chat: other, text: 'hello' });
  await until('the choice', () => chatOf(home, other).run?.setting);
  await mute.owner.call('chats.stop', { chat: other });
  expect(statusOf(chatOf(home, other))).toBe('failed');
  await mute.stop();
  const patient = await core({ agent: ODD('mute'), startWithinMs: 300 });
  await patient.owner.call('chats.send', { chat: other, text: 'again' });
  await until('patience to end', () => chatOf(home, other).messages.at(-1)?.error?.includes('did not answer for 0.3 s'));
}, 20_000);

test('one odd line of an agent, and one odd feature, harm nobody else', async () => {
  const { owner, say, core: running } = await core({ agent: ODD('odd') });
  expect((await say('hello')).answer).toBe('heard hello');
  writeFeature(user(), 'odd', {
    'core.ts': `import { AgentTool, feature } from '@vibeness/sdk'; export default feature((v) => {
      v.add(AgentTool, { description: '', input: {}, offered: () => { throw new Error('not offered'); }, run: () => 1 }, { name: 'a' });
      v.state('seen', 1, { view: () => { throw new Error('no view'); } });
    });`,
  }, { clients: ['project'] });
  await accept(owner, 'odd');
  const states = await owner.states();
  expect(states['odd.seen']).toBeUndefined();
  expect(states['notes.all']).toEqual([]);
  expect((await infoOf(owner, 'odd'))!.error).toBe('no view');
  await running.stop();
  const again = await core();
  expect((await again.say('tools')).answer).toBe('notes_add vibeness--delegate_agents vibeness--delegate_start vibeness--delegate_wait vibeness--delegate_stop vibeness--vault_write vibeness--vault_names');
});

test('a message goes out once, although the core dies before it can say so', async () => {
  const { made, owner } = await program();
  const chat = await owner.call<string>('chats.create', { folder: home, title: 'x' });
  const send = () => fetch(`${made.url}/call`, { method: 'POST', headers: { 'x-token': made.token, 'x-call': 'w 7' }, body: JSON.stringify({ action: 'chats.send', args: { chat, text: 'buy one ticket' } }) }).then((r) => r.json(), () => null);
  await send();
  process.kill(made.running!.pid, 'SIGKILL');
  await until('another core', async () => made.running && (await owner.states()));
  const again = (await send()) as { result: string };
  expect(again.result).toBe(chatOf(home, chat).messages[0]!.id);
  await until('the answer', () => statusOf(chatOf(home, chat)) === 'idle');
  expect(chatOf(home, chat).messages.filter((m) => m.role === 'user')).toHaveLength(1);
}, 20_000);

test('while a core lets go, open connections get no wrong answers', async () => {
  const { made, owner } = await program();
  writeFeature(user(), 'slow', { 'core.ts': "import { feature } from '@vibeness/sdk'; export default feature((v) => v.onStop(() => new Promise((r) => setTimeout(r, 500))));" });
  await accept(owner, 'slow');
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  stops.push(() => agent.destroy());
  let said = 0;
  const wrong: string[] = [];
  let over = false;
  /** As the window does it: without an answer, the same is asked again. */
  const add = async (text: string) => {
    for (;;) {
      const answer = await new Promise<string | null>((resolve) => {
        const request = http.request(`${made.url}/call`, { method: 'POST', agent, headers: { 'x-token': made.token, 'x-call': `n ${text}` } }, (response) => {
          let body = '';
          response.on('data', (d) => (body += d)).on('end', () => resolve(body)).on('error', () => resolve(null));
        });
        request.on('error', () => resolve(null));
        request.end(JSON.stringify({ action: 'notes.add', args: { text } }));
      });
      if (answer !== null) return void (answer.includes('error') && wrong.push(answer));
      await Bun.sleep(20);
    }
  };
  const adding = (async () => {
    while (!over) await add(String(said++));
  })();
  await Bun.sleep(100);
  expect(await made.use(two)).toBe(true);
  await Bun.sleep(200);
  over = true;
  await adding;
  expect(wrong).toEqual([]);
  expect((await owner.states())['notes.all']).toEqual(Array.from({ length: said }, (_, i) => String(i)));
}, 20_000);

test('no process is left behind', async () => {
  // Of this run alone: another one may be going on beside it.
  const { command, args } = ODD('stays');
  const agent = { command, args: [...args, `run-${process.pid}`] };
  const { made, owner } = await program({ agent });
  const alive = () => Bun.spawnSync(['pgrep', '-f', agent.args.join(' ')]).stdout.toString().split('\n').filter(Boolean).length;
  // A core that asks what there is, and does not live to hear it.
  const lost = owner.call('agents.ask', { agent: 'base.custom' }).catch(() => {});
  await until('the process', () => alive() === 1);
  process.kill(made.running!.pid, 'SIGKILL');
  await lost;
  await until('another core', async () => made.running && (await owner.states()));
  await until('its end', () => alive() === 0, 5_000);
  const chat = await owner.call<string>('chats.create', { folder: home, title: 'x' });
  await owner.call('chats.send', { chat, text: 'hello' });
  await until('the answer', () => statusOf(chatOf(home, chat)) === 'idle' && alive() === 1);
  await stops.pop()!();
  expect(alive()).toBe(0);
}, 20_000);

test('a removed chat does not come back, and a feature may write in one while it starts', async () => {
  const { owner, core: first } = await core();
  for (let i = 0; i < 25; i++) {
    const chat = await owner.call<string>('chats.create', { folder: home, title: 'gone' });
    void owner.call('chats.send', { chat, text: 'count 50 1' }).catch(() => {});
    if (i % 2) await Bun.sleep(i);
    await owner.call('chats.remove', { chat, sure: true });
  }
  const { id } = await (await core()).say('kept').catch(() => ({ id: '' }));
  void first;
  writeFeature(user(), 'greets', { 'core.ts': `import { feature } from '@vibeness/sdk'; export default feature((v) => { const n = v.state('n', 0); n.set(n.get() + 1); return v.chats.list.get().some((c) => c.id === '${id}') && v.chats.send('${id}', 'start ' + n.get()); });` });
  await accept(owner, 'greets');
  for (const stop of stops.splice(0)) await stop();
  const again = await core();
  expect((await again.owner.states())['base.chats'].map((c: any) => c.title).filter((t: string) => t !== 'kept')).toEqual([]);
  await until('the greeting', () => textOf(chatOf(home, id)).startsWith('start 2'));
  expect(chatOf(home, id).messages.some((m) => m.error)).toBe(false);
}, 20_000);

test('what was removed a month ago goes from the disk, and nothing else', async () => {
  const { core: running, owner, say } = await core();
  const at = (...name: string[]) => path.join(home, 'data/chats', ...name);
  const picture = { kind: 'file', name: 'a.txt', type: 'text/plain', data: Buffer.from('hello').toString('base64') };
  const [gone, stays] = [(await say('gone')).id, (await say('stays')).id];
  for (const chat of [gone, stays]) await owner.call('chats.send', { chat, text: 'look', chips: [picture] });
  await until('rest', () => [gone, stays].every((id) => statusOf(chatOf(home, id)) === 'idle'));
  await owner.call('chats.remove', { chat: gone, sure: true });
  running.chats.forgetRemoved(Date.now() + 29 * 24 * 3_600_000);
  expect([existsSync(at(`${gone}.jsonl.removed`)), existsSync(at('files', gone))]).toEqual([true, true]);
  running.chats.forgetRemoved(Date.now() + 31 * 24 * 3_600_000);
  expect([existsSync(at(`${gone}.jsonl.removed`)), existsSync(at('files', gone))]).toEqual([false, false]);
  expect([existsSync(at(`${stays}.jsonl`)), existsSync(at('files', stays))]).toEqual([true, true]);
  await expect(owner.call('chats.restore', { chat: gone })).rejects.toThrow('cannot be brought back');
}, 20_000);

test('a page reads the chats of the owner and does not write in them', async () => {
  const { owner, core: running, url, say } = await core();
  const { id } = await say('hello');
  const page = new Remote(url, running.admit({ kind: 'project', folder: home }));
  expect((await page.states())['base.chats']).toHaveLength(1);
  for (const [name, args] of [['send', { text: 'x' }], ['stop', {}], ['take', { message: 'x' }], ['now', { message: 'x' }]] as const) await expect(page.call(`chats.${name}`, { chat: id, ...args })).rejects.toThrow('chat of the owner');
  await new Remote(url, running.admit({ kind: 'project', folder: home, answers: true })).call('chats.send', { chat: id, text: 'trusted' });
  await owner.call('chats.stop', { chat: id });
  expect(statSync(path.join(home, 'data')).mode & 0o777).toBe(0o700);
  expect(readFileSync(path.join(home, 'data/chats', `${id}.jsonl`), 'utf8')).toContain('trusted');
});
