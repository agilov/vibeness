import { Button } from '@vibeness/ui';
import { ChevronDown, ChevronRight, ListTodo, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cell, derived, feature, useLive, type Chat } from '@vibeness/sdk/window';
import { AboveComposer } from '@features/composer';
import { Page, Panel } from '@features/desktop';
import { NewTask } from './form.tsx';
import { overlaps } from './scope.ts';
import { isOpen, TaskRow, type TaskView } from './task.tsx';
import type { Task } from './types.ts';
import './tasks.css';

export default feature((v) => {
  const tasks = v.live<Task[]>('all');
  /** The task that somebody has asked to see. */
  const focus = cell<string | null>(null);

  /** Newest first. What an agent does is read from its chat, so it is right after a crash, too. */
  const views = derived((): TaskView[] => {
    const all = tasks.get() ?? [];
    const chats = new Map(v.base.chats.get().map((c) => [c.id, c.status]));
    const started = all.filter((t) => t.state === 'started');
    return all
      .map((task) => {
        const status = task.state === 'started' && task.chat ? chats.get(task.chat) : undefined;
        const [asks, working] = [status === 'asks', status === 'working' || status === 'asks'];
        const meets = isOpen(task) ? started.filter((o) => o.folder === task.folder && overlaps(o.scope, task.scope)) : [];
        return { ...task, asks, working, waits: task.state === 'started' && (!working || asks), meets };
      })
      .reverse();
  });

  function List({ narrow }: { narrow: boolean }) {
    const all = useLive(views);
    const wanted = useLive(focus);
    const waiting = all.filter((t) => t.waits);
    const chat = useLive(v.app.chat);
    const usual = useLive(v.app.folder);
    // Where the user is at work. In a working copy, that is the repository it was made from.
    const at = useLive(v.base.chats).find((c) => c.id === chat)?.folder ?? usual;
    const folder = all.find((t) => t.copy?.dir === at)?.folder ?? at;
    const [opened, setOpened] = useState<string | null>(waiting[0]?.id ?? null);
    const [creating, setCreating] = useState(false);
    const [showClosed, setShowClosed] = useState(false);
    useEffect(() => {
      if (!wanted) return;
      setOpened(wanted);
      focus.set(null);
    }, [wanted]);
    const closed = all.filter((t) => t.state === 'done' || t.state === 'dropped');
    const section = (title: string, some: TaskView[]) =>
      some.length > 0 && (
        <section aria-label={title}>
          <h2>{title} <span>{some.length}</span></h2>
          <ul>
            {some.map((task) => <TaskRow key={task.id} v={v} task={task} opened={opened === task.id} onToggle={() => setOpened(opened === task.id ? null : task.id)} />)}
          </ul>
        </section>
      );
    return (
      <div className="tasks" data-narrow={narrow}>
        <div className="tasks-head">
          <h1>Tasks</h1>
          {!creating && <Button variant="outline" size="sm" onClick={() => { setCreating(true); setOpened(null); }}><Plus size={13} /> New task</Button>}
        </div>
        {creating && <NewTask v={v} folder={folder} onCancel={() => setCreating(false)} onCreated={(id) => { setCreating(false); setOpened(id); }} />}
        {section('Waiting for you', waiting)}
        {section('In progress', all.filter((t) => t.state === 'started' && !t.waits))}
        {section('Not started', all.filter(isOpen))}
        {all.length === 0 && !creating && <p className="tasks-empty">No tasks yet. Ask an agent in a chat to split work into tasks, or write one yourself.</p>}
        {closed.length > 0 && (
          <Button variant="ghost" size="sm" className="tasks-closed" aria-expanded={showClosed} onClick={() => setShowClosed(!showClosed)}>
            {showClosed ? <ChevronDown size={13} /> : <ChevronRight size={13} />} Closed ({closed.length})
          </Button>
        )}
        {showClosed && section('Closed', closed)}
      </div>
    );
  }

  function Strip({ chat }: { chat: Chat | null }) {
    const task = useLive(views).find((t) => t.chat === chat?.id);
    if (!task) return null;
    if (task.cleared) return <div className="tasks-strip">The task “{task.title}” is closed and its copy is gone, so this chat can only be read.</div>;
    if (task.state !== 'started') return null;
    return (
      <div className="tasks-strip">
        This chat works on the task “{task.title}”.
        {!task.working && <Button size="sm" variant="ghost" onClick={() => { focus.set(task.id); v.app.page.set('tasks.page'); }}>Review changes</Button>}
      </div>
    );
  }

  v.add(Panel, { title: 'Tasks', icon: ListTodo, count: () => views.get().filter((t) => t.waits || t.state === 'proposed').length, render: () => <List narrow /> });
  v.add(Page, { title: 'Tasks', icon: ListTodo, render: () => <List narrow={false} /> }, { name: 'page' });
  v.add(AboveComposer, Strip);
  v.onStop(() => v.app.page.get() === 'tasks.page' && v.app.page.set(null));
});
