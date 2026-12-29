/** A task with a real agent from the start to the merge, by hand: `bun test/real-task.ts [claude] [<model>]`. Uses your login. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { statusOf } from '../src/base/chat.ts';
import { Program } from '../src/program/program.ts';
import { chatOf, drop, freePort, releases, Remote, temp, until } from './help.ts';

const [, , agent = 'claude', model = 'haiku'] = process.argv;
const folder = temp();
const home = path.join(folder, 'home');
const repo = path.join(folder, 'repo');
mkdirSync(repo);
const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' } });
git('init', '-q', '-b', 'main');
git('config', 'user.name', 'T');
git('config', 'user.email', 't@example.com');
writeFileSync(path.join(repo, 'hello.txt'), 'hello\n');
git('add', '-A');
git('commit', '-qm', 'first');
const { one, two } = await releases(folder);
const program = new Program({ unsigned: true, home, release: one, port: await freePort(), log: (t) => console.log('[program]', t) });
await program.start();
const core = new Remote(program.url, program.token);
const say = (what: string, ok: boolean, more = '') => console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${more}`);
try {
  await core.call('profiles.change', { id: 'default', agent: `${agent}.agent`, wants: { [`${agent}.agent`]: { model, mode: 'acceptEdits' } } });
  const asker = await core.call<string>('chats.create', { folder: repo, title: 'x' });
  await core.call('chats.send', { chat: asker, text: 'Propose exactly one task with the tool tasks_propose of the MCP server vibeness: title "Say goodbye", and the brief: "Add a file goodbye.txt with the one line goodbye. Do not commit. Then report with tasks_report." Do nothing else.' });
  await until('the proposal', () => !['working', 'asks'].includes(statusOf(chatOf(home, asker))), 90_000);
  const task = async () => (await core.states())['tasks.all']?.[0];
  say('it proposes', (await task())?.state === 'proposed', JSON.stringify(await task()));
  await core.call('tasks.start', { id: 'T1' });
  const { chat, copy } = await task();
  await until('the first step', () => chatOf(home, chat).messages.length > 1, 60_000);
  say('the core changes under it', await program.use(two));
  const answered = new Set<string>();
  await until('the work', async () => {
    const now = chatOf(home, chat);
    for (const ask of now.asks) {
      if (answered.has(String(ask.rpc))) continue;
      answered.add(String(ask.rpc));
      await core.call('chats.answer', { chat, rpc: ask.rpc, option: ask.options.find((o) => o.kind === 'allow_once')?.id });
    }
    return !['working', 'asks'].includes(statusOf(now));
  }, 120_000);
  say('it reports', Boolean((await task()).result), JSON.stringify((await task()).result));
  const review = await core.call('tasks.review', { id: 'T1' });
  say('the review shows the file', review.files.some((f: any) => f.path === 'goodbye.txt') && review.merge.state === 'clean', JSON.stringify(review.files));
  await core.call('tasks.accept', { id: 'T1', seen: review.seen });
  say('the result is in the repository', readFileSync(path.join(repo, 'goodbye.txt'), 'utf8').trim() === 'goodbye', git('log', '--oneline', '-3').trim().replaceAll('\n', ' | '));
  say('the copy is gone', !(await Bun.file(path.join(copy.dir, 'hello.txt')).exists()), git('status', '--short') || 'clean');
} catch (error) {
  say(String(error), false);
} finally {
  await program.stop();
  drop(folder);
  process.exit(0);
}
