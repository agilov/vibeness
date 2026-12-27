import { Badge, Button, Input } from '@vibeness/ui';
import { ListTodo } from 'lucide-react';
import { useState } from 'react';
import { feature, useLive, type Chat } from '@vibeness/sdk/window';
import { AboveComposer } from '@features/composer';
import { Panel } from '@features/desktop';
import type { Task } from './types.ts';
import './tasks.css';

const NAMES = { proposed: 'Proposed', started: 'In work', done: 'Done', dropped: 'Dropped' };

export default feature((v) => {
  const tasks = v.live<Task[]>('all');
  const waiting = () => (tasks.get() ?? []).filter((t) => t.state === 'proposed' || (t.state === 'started' && t.result)).length;

  function List() {
    const all = useLive(tasks) ?? [];
    const [title, setTitle] = useState('');
    const add = async () => {
      if (!title.trim()) return;
      await v.call('add', { title, brief: title, folder: v.app.folder.get() });
      setTitle('');
    };
    return (
      <div className="tasks">
        <form onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <Input aria-label="New task" placeholder="New task" value={title} onChange={(e) => setTitle(e.target.value)} />
        </form>
        {all.length === 0 && <p>No tasks yet. Write one, or let an agent propose it.</p>}
        <ul>
          {all.map((t) => (
            <li key={t.id}>
              <div>
                <b>{t.title}</b> <Badge variant={t.state === 'started' ? 'accent' : 'outline'}>{t.result && t.state === 'started' ? 'Ready' : NAMES[t.state]}</Badge>
              </div>
              {t.result && <p>{t.result}</p>}
              <nav>
                {t.state === 'proposed' && <Button size="sm" variant="primary" onClick={() => void v.call('start', { id: t.id })}>Start</Button>}
                {t.state === 'started' && <Button size="sm" variant={t.result ? 'primary' : 'outline'} onClick={() => void v.call('finish', { id: t.id, state: 'done' })}>Accept</Button>}
                {(t.state === 'proposed' || t.state === 'started') && <Button size="sm" variant="ghost" onClick={() => void v.call('finish', { id: t.id, state: 'dropped' })}>Drop</Button>}
                {t.chat && <Button size="sm" variant="ghost" onClick={() => { v.app.page.set(null); v.app.chat.set(t.chat!); }}>Open chat</Button>}
              </nav>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  function Strip({ chat }: { chat: Chat | null }) {
    const task = useLive(tasks)?.find((t) => t.chat === chat?.id && t.state === 'started');
    return task ? <div className="tasks-strip">This chat works on the task “{task.title}”.</div> : null;
  }

  v.add(Panel, { title: 'Tasks', icon: ListTodo, count: waiting, render: List });
  v.add(AboveComposer, Strip);
});
