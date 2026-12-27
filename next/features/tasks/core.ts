import { AgentTool, CanRemoveChat, feature, PromptContext } from '@vibeness/sdk';
import { SearchSource } from '@features/search';
import type { Task } from './types.ts';

/** Agents propose, the user starts and accepts. */
export default feature((v) => {
  const tasks = v.stateOf<Task[]>('all', []);
  const started = (chat: { id: string; profile: string }) => tasks(chat.profile).get().find((t) => t.chat === chat.id && t.state === 'started');
  const change = (profile: string, id: string, patch: Partial<Task>) => tasks(profile).set(tasks(profile).get().map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const find = (profile: string, id: string) => {
    const task = tasks(profile).get().find((t) => t.id === id);
    if (!task) throw new Error(`There is no task ${id}`);
    return task;
  };
  const add = (profile: string, title: string, brief: string, folder: string) => {
    if (!title?.trim()) throw new Error('The task needs a title');
    const id = `T${tasks(profile).get().length + 1}`;
    tasks(profile).set([...tasks(profile).get(), { id, title: title.trim(), brief: brief ?? '', folder, state: 'proposed' }]);
    return id;
  };

  v.action('add', ({ title, brief, folder }: Pick<Task, 'title' | 'brief' | 'folder'>, _, profile) => add(profile, title, brief, folder));
  v.action('start', async ({ id }: { id: string }, _, profile) => {
    const task = find(profile, id);
    if (task.state !== 'proposed') return;
    const chat = v.chats.create({ profile, folder: task.folder, title: task.title });
    change(profile, id, { state: 'started', chat });
    await v.chats.send(chat, task.brief || task.title);
  });
  v.action('finish', ({ id, state }: { id: string; state: 'done' | 'dropped' }, _, profile) => change(profile, id, { state }));

  v.add(AgentTool, {
    description: 'Propose a task to the user. It starts nothing.',
    free: true,
    input: { title: { type: 'string' }, brief: { type: 'string' } },
    run: ({ title, brief }, chat) => `Proposed as ${add(chat.profile, title, brief, chat.folder)}. The user decides.`,
  }, { name: 'propose' });
  v.add(AgentTool, {
    description: 'Say that the task of this chat is done, and what came out.',
    free: true,
    input: { summary: { type: 'string' } },
    offered: (chat) => Boolean(started(chat)),
    run: ({ summary }, chat) => change(chat.profile, started(chat)!.id, { result: summary }),
  }, { name: 'report' });

  v.add(PromptContext, (chat) => {
    const task = started(chat);
    return task && `You work on the task “${task.title}”. When it is done, call tasks_report.`;
  });
  v.add(CanRemoveChat, (chat) => {
    const task = started(chat);
    return task && { deny: `This chat works on the task “${task.title}”. Finish the task first.` };
  });
  v.add(SearchSource, (query, profile) =>
    tasks(profile).get()
      .filter((t) => `${t.title} ${t.brief}`.toLowerCase().includes(query))
      .map((t) => ({ title: t.title, detail: `Task · ${t.state}`, chat: t.chat })),
  );
});
