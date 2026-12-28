import path from 'node:path';
import { AgentKind, AgentTool, CanRemoveChat, feature, PromptContext, type Chat } from '@vibeness/sdk';
import { SearchSource } from '@features/search';
import { bringTargetIn, createCopy, diffOf, discardCopy, hasCommit, keep, lookAt, planCopy, putOnTarget, removeCopy, resultOf, type Check } from './copies.ts';
import { findRepo } from './git.ts';
import { isInScope, overlaps, parseScope } from './scope.ts';
import { toCopies } from './steps.ts';
import type { Copy, Review, Task } from './types.ts';
import { aboutConflicts, aboutTask, commitMessage, PROPOSE, REPORT } from './words.ts';

interface Draft {
  title: string;
  brief: string;
  scope?: unknown;
  agent?: string;
}
type Which = { id: string };

const NO_REPO = 'Tasks need a git repository with at least one commit, on a branch.';
/** Beyond that, nobody reads it in this window. */
const MOST_DIFF = 200_000;

const isOpen = (task: Task) => task.state === 'proposed' || task.state === 'todo';
const isClosed = (task: Task) => task.state === 'done' || task.state === 'dropped';
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Agents propose and report. Only the user starts, merges and drops. */
export default feature((v) => {
  const tasks = v.stateOf<Task[]>('all', [], { steps: [toCopies] });
  /** Steps that have begun. What is here at the start was cut off. */
  const unfinished = v.state<Array<{ profile: string; id: string }>>('unfinished', []);

  const find = (profile: string, id: string): Task => {
    const task = tasks(profile).get().find((t) => t.id === id);
    if (!task) throw new Error(`There is no task ${id}`);
    return task;
  };
  const change = (profile: string, id: string, patch: Partial<Task>): Task => {
    const next = { ...find(profile, id), ...patch };
    tasks(profile).set(tasks(profile).get().map((t) => (t.id === id ? next : t)));
    return next;
  };
  const workOf = (chat: { id: string; profile: string }) => tasks(chat.profile).get().find((t) => t.chat === chat.id && t.state === 'started');

  const isWorking = ({ chat }: Task): boolean => {
    if (!chat || !v.chats.has(chat)) return false;
    const { run, waiting, asks } = v.chats.get(chat);
    return Boolean(run?.working) || waiting.length > 0 || asks.length > 0;
  };
  /** In progress, and its agent does nothing at the moment. */
  const resting = (task: Task): Task => {
    if (task.state !== 'started') throw new Error('The task is not in progress');
    if (isWorking(task)) throw new Error('The agent is still working. Stop it first.');
    return task;
  };
  const leave = async ({ chat }: Task) => void (chat && v.chats.has(chat) && (await v.chats.leave(chat)));

  // ── One step after the other in each repository: two clicks must not merge twice ──

  const turns = new Map<string, Promise<unknown>>();
  let stopping = false;
  const inTurn = <T>(profile: string, id: string, step: (task: Task) => Promise<T>): Promise<T> => {
    const { folder } = find(profile, id);
    const turn = (turns.get(folder) ?? Promise.resolve()).then(async () => {
      if (stopping) throw new Error('Tasks are being changed. Try it again.');
      unfinished.set([...unfinished.get(), { profile, id }]);
      try {
        return await step(find(profile, id));
      } finally {
        unfinished.set(unfinished.get().filter((s) => s.profile !== profile || s.id !== id));
      }
    });
    turns.set(folder, turn.catch(() => {}));
    return turn;
  };

  // ── Steps ──

  const add = async (profile: string, { title: asked, brief: said, scope, agent }: Draft, folder: string, by?: string): Promise<Task> => {
    const title = String(asked ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
    const brief = String(said ?? '').trim();
    if (!title) throw new Error('The task needs a title');
    if (!brief) throw new Error('Say what is to be done');
    const parsed = parseScope(scope);
    const known = agentOf(agent);
    // A working copy counts as the repository it was made from.
    const home = tasks(profile).get().find(({ copy }) => copy && (folder === copy.dir || folder.startsWith(copy.dir + path.sep)))?.folder;
    const repo = await findRepo(home ?? folder);
    if (!repo) throw new Error(NO_REPO);
    const all = tasks(profile).get();
    const id = `T${Math.max(0, ...all.map((t) => Number(t.id.slice(1)) || 0)) + 1}`;
    const task: Task = { id, title, brief, scope: parsed, folder: repo.root, agent: known, state: by ? 'proposed' : 'todo', by, at: Date.now() };
    tasks(profile).set([...all, task]);
    return task;
  };

  /** By its key, or as people and agents call it. */
  const agentOf = (asked: string | undefined): string | undefined => {
    if (!asked) return undefined;
    const kinds = [...v.read(AgentKind).get().values()];
    const name = String(asked).toLowerCase();
    const found = kinds.find((k) => k.key === asked) ?? kinds.find((k) => [k.value.title.toLowerCase(), k.feature].includes(name));
    if (!found) throw new Error(`There is no agent ${asked}. There are: ${kinds.map((k) => k.value.title).join(', ')}`);
    return found.key;
  };

  /** A task that a chat has proposed begins with the settings of that chat, above all its mode. */
  const wantsOf = ({ by, agent }: Task): Record<string, string> | undefined => {
    if (!by || !v.chats.has(by)) return undefined;
    const chat = v.chats.get(by);
    if (chat.agent !== (agent ?? null)) return undefined;
    const wants = { ...chat.wants, ...Object.fromEntries(chat.options.map((o) => [o.id, o.current])) };
    return Object.keys(wants).length > 0 ? wants : undefined;
  };

  const discard = (copy: Copy) => discardCopy(copy).catch((error) => console.error(`${copy.dir} is still there: ${messageOf(error)}`));

  const start = async (profile: string, task: Task): Promise<string> => {
    if (!isOpen(task)) throw new Error('The task has been started already');
    agentOf(task.agent);
    const repo = await findRepo(task.folder);
    if (!repo) throw new Error(NO_REPO);
    const copy = await planCopy(path.join(v.folder, 'copies'), repo, task.id, task.title);
    change(profile, task.id, { folder: repo.root, copy });
    let chat: string;
    try {
      await createCopy(copy);
      if (stopping) throw new Error('Tasks are being changed. Start it again.');
      chat = v.chats.create({ profile, folder: copy.dir, title: task.title, agent: task.agent, wants: wantsOf(task) });
      change(profile, task.id, { state: 'started', chat, startedAt: Date.now() });
    } catch (error) {
      await discard(copy);
      change(profile, task.id, { copy: undefined });
      throw error;
    }
    await v.chats.send(chat, task.brief);
    return chat;
  };

  const whyNot = (check: Exclude<Check, { state: 'clean' }>, { target }: Copy): string => {
    if (check.state === 'empty') return 'There is nothing to merge.';
    if (check.state === 'blocked') return check.reason;
    return `${check.state === 'conflict' ? `${target} has changed the same places` : 'You have uncommitted changes in the same files'}: ${check.files.join(', ')}`;
  };

  /** `seen` is what the user has looked at. */
  const accept = async (profile: string, task: Task, seen: string): Promise<void> => {
    const { copy } = resting(task);
    if (!copy) return void change(profile, task.id, { state: 'done', finishedAt: Date.now() });
    const ready = async () => {
      const look = await lookAt(copy);
      if (look.check.state !== 'clean') throw new Error(whyNot(look.check, copy));
      if (look.seen !== seen) throw new Error('The files have changed since you looked. Look at them again.');
      return look.check;
    };
    await ready();
    // It may have left something running that still writes.
    await leave(task);
    const check = await ready();
    resting(find(profile, task.id));
    const commit = await resultOf(copy, check, commitMessage(task));
    change(profile, task.id, { merging: commit });
    try {
      await putOnTarget(copy, commit, check.onto);
    } catch (error) {
      if (!(await hasCommit(copy, commit).catch(() => false))) {
        change(profile, task.id, { merging: undefined });
        throw error;
      }
    }
    await merged(profile, task.id, commit);
  };
  const merged = async (profile: string, id: string, commit: string) => {
    change(profile, id, { state: 'done', commit, merging: undefined, finishedAt: Date.now() });
    await clear(profile, id);
  };

  const drop = async (profile: string, task: Task): Promise<void> => {
    if (isClosed(task)) throw new Error('The task is closed already');
    let kept: string | null = null;
    if (task.state === 'started') {
      resting(task);
      await leave(task);
      // Fails when git cannot keep it all, and then nothing is dropped.
      if (task.copy) kept = await keep(task.copy);
    }
    change(profile, task.id, { state: 'dropped', finishedAt: Date.now(), ...(kept && { kept }) });
    await clear(profile, task.id);
  };

  /** The folder of a closed task goes. If it cannot, the task says why, and the user can try again. */
  const clear = async (profile: string, id: string): Promise<void> => {
    const task = find(profile, id);
    if (!isClosed(task) || !task.copy || task.cleared) return;
    try {
      if (isWorking(task)) throw new Error('Its agent is working');
      const kept = await keep(task.copy);
      if (kept) change(profile, id, { kept });
      await removeCopy(task.copy, kept);
      change(profile, id, { cleared: true, left: undefined });
    } catch (error) {
      change(profile, id, { left: messageOf(error) });
    }
  };

  const solve = async (profile: string, task: Task): Promise<void> => {
    const { copy, chat } = resting(task);
    if (!copy || !chat) throw new Error('This task has no copy of its own');
    const found = await bringTargetIn(copy);
    if (found.marked.length + found.other.length > 0) await v.chats.send(chat, aboutConflicts(copy, found));
  };

  /** The core has ended in the middle of a step. */
  const goOn = async (profile: string, task: Task): Promise<void> => {
    const { id, copy, merging, chat } = task;
    if (!copy) return;
    if (isOpen(task)) {
      await discard(copy);
      change(profile, id, { copy: undefined });
    } else if (task.state === 'started' && merging) {
      if (await hasCommit(copy, merging)) await merged(profile, id, merging);
      else change(profile, id, { merging: undefined });
    } else if (task.state === 'started' && chat && v.chats.has(chat) && v.chats.get(chat).messages.length === 0) {
      // Its agent has not been told yet.
      await v.chats.send(chat, task.brief);
    } else await clear(profile, id);
  };

  // ── What the window may ask for. Only that of the owner has tasks ──

  v.action('add', async ({ folder, ...draft }: Draft & { folder: string }, _, profile) => (await add(profile, draft, String(folder))).id);
  /** Before the start everything can be changed, afterwards nothing: the agent has read it. */
  v.action('update', ({ id, title, brief, scope, agent }: Which & Partial<Draft>, _, profile) => {
    const task = find(profile, id);
    if (!isOpen(task) || task.copy) throw new Error('The task has been started already');
    change(profile, id, {
      title: title?.trim() || task.title,
      brief: brief?.trim() || task.brief,
      scope: scope === undefined ? task.scope : parseScope(scope),
      agent: agentOf(agent) ?? task.agent,
      // The user has read it, so it is no longer only a proposal.
      state: 'todo',
    });
  });
  v.action('start', ({ id }: Which, _, profile) => inTurn(profile, id, (task) => start(profile, task)));
  v.action('accept', ({ id, seen }: Which & { seen: string }, _, profile) => inTurn(profile, id, (task) => accept(profile, task, seen)));
  v.action('drop', ({ id }: Which, _, profile) => inTurn(profile, id, (task) => drop(profile, task)));
  v.action('solve', ({ id }: Which, _, profile) => inTurn(profile, id, (task) => solve(profile, task)));
  v.action('clear', ({ id }: Which, _, profile) => inTurn(profile, id, () => clear(profile, id)));
  v.action('review', async ({ id }: Which, _, profile): Promise<Review> => {
    const { copy, scope, state } = find(profile, id);
    if (state !== 'started' || !copy) return { files: [], merge: null, ignored: [], seen: '' };
    const { files, check, ignored, seen } = await lookAt(copy);
    return { files: files.map((f) => ({ ...f, outside: !isInScope(f.path, scope) })), merge: check.state === 'clean' ? { state: 'clean' } : check, ignored: ignored.slice(0, 20), seen };
  });
  v.action('diff', async ({ id, file }: Which & { file: string }, _, profile) => {
    const { copy, state } = find(profile, id);
    if (state !== 'started' || !copy) throw new Error('The task is not in progress');
    return (await diffOf(copy, String(file))).slice(0, MOST_DIFF);
  });

  // ── What agents may do ──

  /** Not for chats in which a page or a website writes: a task gets more rights than they have. */
  const mayPropose = (chat: Chat) => !chat.from && !workOf(chat);
  v.add(AgentTool, {
    ...PROPOSE,
    free: true,
    offered: mayPropose,
    run: async ({ title, brief, scope, agent }, chat) => {
      const { id, folder, scope: own } = await add(chat.profile, { title, brief, scope, agent: agent || chat.agent || undefined }, chat.folder, chat.id);
      const meets = tasks(chat.profile).get().filter((t) => t.id !== id && !isClosed(t) && t.folder === folder && overlaps(t.scope, own)).map((t) => t.id);
      const warning = meets.length > 0 ? ` Its scope overlaps with ${meets.join(', ')}, so they should not run at the same time.` : '';
      return `Proposed as ${id}. The user finds it under Tasks and decides when to start it.${warning}`;
    },
  }, { name: 'propose' });
  v.add(AgentTool, {
    ...REPORT,
    free: true,
    offered: (chat) => Boolean(workOf(chat)),
    run: ({ summary }, chat) => {
      const said = String(summary ?? '').trim();
      if (!said) throw new Error('Say what you did');
      change(chat.profile, workOf(chat)!.id, { result: { summary: said.slice(0, 4_000), at: Date.now() } });
    },
  }, { name: 'report' });

  v.add(PromptContext, (chat) => {
    const task = workOf(chat);
    return task && aboutTask(task);
  });
  v.add(CanRemoveChat, (chat) => {
    const task = workOf(chat);
    return task && { deny: `This chat works on the task “${task.title}”. Finish the task first.` };
  });
  const NAMES = { proposed: 'proposed', todo: 'not started', started: 'in progress', done: 'done', dropped: 'dropped' };
  v.add(SearchSource, (query, profile) =>
    tasks(profile).get()
      .filter((t) => `${t.title} ${t.brief}`.toLowerCase().includes(query))
      .map((t) => ({ title: t.title, detail: `Task · ${NAMES[t.state]}`, chat: t.chat })),
  );

  for (const { profile, id } of unfinished.get())
    void inTurn(profile, id, (task) => goOn(profile, task)).catch((error) => console.error(`The task ${id} was cut off: ${messageOf(error)}`));
  // The newest is the first to end: until the steps are done, their states are still written.
  v.onStop(() => {
    stopping = true;
    return Promise.all(turns.values());
  });
});
