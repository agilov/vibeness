import { AgentTool, CanRemoveChat, feature, PromptContext } from '@vibeness/sdk';
import { SearchSource } from '@features/search';
import type { Task } from './types.ts';

/** Agents propose, the user starts and accepts. */
export default feature((v) => {
  const tasks = v.state<Task[]>('all', []);
  const started = (chat: string) => tasks.get().find((t) => t.chat === chat && t.state === 'started');
  const change = (id: string, patch: Partial<Task>) => tasks.set(tasks.get().map((t) => (t.id === id ? { ...t, ...patch } : t)));
  const find = (id: string) => {
    const task = tasks.get().find((t) => t.id === id);
    if (!task) throw new Error(`There is no task ${id}`);
    return task;
  };
  const add = (title: string, brief: string, folder: string) => {
    if (!title?.trim()) throw new Error('The task needs a title');
    const id = `T${tasks.get().length + 1}`;
    tasks.set([...tasks.get(), { id, title: title.trim(), brief: brief ?? '', folder, state: 'proposed' }]);
    return id;
  };

  v.action('add', ({ title, brief, folder }: Pick<Task, 'title' | 'brief' | 'folder'>) => add(title, brief, folder));
  v.action('start', async ({ id }: { id: string }) => {
    const task = find(id);
    if (task.state !== 'proposed') return;
    const chat = v.chats.create({ folder: task.folder, title: task.title });
    change(id, { state: 'started', chat });
    await v.chats.send(chat, task.brief || task.title);
  });
  v.action('finish', ({ id, state }: { id: string; state: 'done' | 'dropped' }) => change(id, { state }));

  v.add(AgentTool, {
    description: 'Propose a task to the user. It starts nothing.',
    input: { title: { type: 'string' }, brief: { type: 'string' } },
    run: ({ title, brief }, chat) => `Proposed as ${add(title, brief, chat.folder)}. The user decides.`,
  }, { name: 'propose' });
  v.add(AgentTool, {
    description: 'Say that the task of this chat is done, and what came out.',
    input: { summary: { type: 'string' } },
    offered: (chat) => Boolean(started(chat.id)),
    run: ({ summary }, chat) => change(started(chat.id)!.id, { result: summary }),
  }, { name: 'report' });

  v.add(PromptContext, (chat) => {
    const task = started(chat.id);
    return task && `You work on the task “${task.title}”. When it is done, call tasks_report.`;
  });
  v.add(CanRemoveChat, (chat) => {
    const task = started(chat.id);
    return task && { deny: `This chat works on the task “${task.title}”. Finish the task first.` };
  });
  v.add(SearchSource, (query) =>
    tasks.get()
      .filter((t) => `${t.title} ${t.brief}`.toLowerCase().includes(query))
      .map((t) => ({ title: t.title, detail: `Task · ${t.state}`, chat: t.chat })),
  );
});
