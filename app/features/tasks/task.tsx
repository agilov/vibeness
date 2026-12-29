import { Button } from '@vibeness/ui';
import { MessageSquare } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentMark, useLive, type WindowApi } from '@vibeness/sdk/window/internal';
import { ChangedFile } from './changes.tsx';
import { Note, TaskFields, useStep } from './form.tsx';
import type { Review, Task } from './types.ts';

/** A task with what the user needs to know at a glance. */
export interface TaskView extends Task {
  working: boolean;
  asks: boolean;
  /** In progress, but its agent does nothing or asks for something. */
  waits: boolean;
  /** Tasks in progress that could change the same files. */
  meets: Task[];
}

export const isOpen = (task: Task) => task.state === 'proposed' || task.state === 'todo';
const nameOf = (folder: string) => folder.split('/').filter(Boolean).pop() ?? folder;

/** Empty for tasks from before the time was kept. */
function ago(at: number | undefined): string {
  if (!at) return '';
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return ' just now';
  if (minutes < 60) return ` ${minutes} min ago`;
  if (minutes < 60 * 24) return ` ${Math.floor(minutes / 60)} h ago`;
  return ` ${new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
}

function statusOf(task: TaskView): string {
  if (task.state === 'done') return `${task.commit ? 'Merged' : 'Done'}${ago(task.finishedAt)}`;
  if (task.state === 'dropped') return `Dropped${ago(task.finishedAt)}`;
  if (task.state === 'proposed') return 'Proposed by an agent';
  if (task.state === 'todo') return '';
  if (task.asks) return 'Needs a permission';
  if (task.working) return 'Working';
  return task.result ? `Done${ago(task.result.at)}` : 'Stopped without a result';
}

interface Props {
  v: WindowApi;
  task: TaskView;
}

export function TaskRow({ v, task, opened, onToggle }: Props & { opened: boolean; onToggle(): void }) {
  const id = task.agent ?? '';
  const agent = useLive(v.agents).find((a) => a.id === id);
  return (
    <li className="task" data-opened={opened}>
      <button type="button" className="task-row" aria-expanded={opened} onClick={onToggle}>
        {agent && <AgentMark agent={agent} size={14} />}
        <span className="task-title" title={task.title}>{task.title}</span>
        <span className="task-meta" title={task.folder}>
          {nameOf(task.folder)}
          {task.scope.length > 0 && ` · ${task.scope.join(', ')}`}
        </span>
        <span className="task-status">{statusOf(task)}</span>
      </button>
      {opened && <div className="task-body">{isOpen(task) ? <OpenTask v={v} task={task} /> : task.state === 'started' ? <StartedTask v={v} task={task} /> : <ClosedTask v={v} task={task} />}</div>}
    </li>
  );
}

const openChat = (v: WindowApi, chat: string) => {
  v.app.page.set(null);
  v.app.chat.set(chat);
};

function ChatButton({ v, task }: Props) {
  const isThere = useLive(v.chats.list).some((c) => c.id === task.chat);
  if (!isThere) return null;
  return (
    <Button variant={task.asks ? 'primary' : 'outline'} size="sm" onClick={() => openChat(v, task.chat!)}>
      <MessageSquare size={13} /> {task.asks ? 'Answer in the chat' : 'Open chat'}
    </Button>
  );
}

function OpenTask({ v, task }: Props) {
  const [draft, setDraft] = useState({ brief: task.brief, scope: task.scope.join(', '), agent: task.agent ?? '' });
  const { running, error, run } = useStep(v);
  const changed = draft.brief !== task.brief || draft.scope !== task.scope.join(', ') || draft.agent !== (task.agent ?? '');
  const meets = task.meets.length > 0;
  const start = async () => {
    if (changed && !(await run('update', { id: task.id, ...draft }))) return;
    const started = await run<string>('start', { id: task.id });
    if (started) openChat(v, started.result);
  };
  return (
    <>
      <TaskFields v={v} draft={draft} onChange={(patch) => setDraft({ ...draft, ...patch })} />
      {meets && <Note tone="warning">Works on the same files as {task.meets.map((t) => `“${t.title}”`).join(', ')}. Merge that one first, or expect conflicts.</Note>}
      {error && <Note tone="danger">{error}</Note>}
      <div className="task-actions">
        <Button variant={meets ? 'outline' : 'primary'} size="sm" loading={running === 'start'} disabled={running !== null} onClick={() => void start()}>
          {meets ? 'Start anyway' : 'Start'}
        </Button>
        {changed && <Button variant="outline" size="sm" disabled={running !== null} onClick={() => void run('update', { id: task.id, ...draft })}>Save</Button>}
        <Button variant="ghost" size="sm" disabled={running !== null} onClick={() => void run('drop', { id: task.id })}>Remove</Button>
      </div>
    </>
  );
}

function StartedTask({ v, task }: Props) {
  const [review, setReview] = useState<Review | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { running, error, run } = useStep(v);
  const { id, working, copy } = task;

  useEffect(() => {
    let late = false;
    const look = () =>
      void v.call<Review>('review', { id }).then(
        (found) => late || (setReview(found), setTrouble(null)),
        (e) => late || (setReview(null), setTrouble(e instanceof Error ? e.message : String(e))),
      );
    look();
    // The user may commit or change branches in another window and come back.
    window.addEventListener('focus', look);
    return () => {
      late = true;
      window.removeEventListener('focus', look);
    };
  }, [v, id, working, task.result?.at, attempt]);

  // Also after a refusal: then something else has changed.
  const step = (name: string, args: object = {}) => void run(name, { id, ...args }).then(() => setAttempt((n) => n + 1));
  const merge = working ? null : review?.merge;
  const target = copy?.target;
  const ignored = review?.ignored ?? [];

  return (
    <>
      {task.result ? (
        <p className="task-summary">{task.result.summary}</p>
      ) : (
        <p className="task-summary" data-muted="true">
          {task.asks ? 'The agent waits for your permission to go on.' : working ? task.brief : 'The agent has stopped and has not said what it did. The chat shows why.'}
        </p>
      )}
      {review && review.files.length > 0 && (
        <ul className="task-files" aria-label="Changed files">
          {review.files.map((file) => <ChangedFile key={file.path} v={v} task={id} file={file} version={review.seen} />)}
        </ul>
      )}
      {!copy && <Note tone="plain">This task was started before tasks had copies of their own. Its agent works in {task.folder} itself.</Note>}
      {merge?.state === 'empty' && <Note tone="plain">There are no changes to merge.</Note>}
      {merge?.state === 'conflict' && <Note tone="warning">{target} has changed the same places since: {merge.files.join(', ')}.</Note>}
      {merge?.state === 'dirty' && <Note tone="warning">You have uncommitted changes in the same files: {merge.files.join(', ')}. Commit them or undo them first.</Note>}
      {merge?.state === 'blocked' && <Note tone="warning">{merge.reason}</Note>}
      {!working && ignored.length > 0 && <Note tone="plain">Git ignores these, so they are not merged and are deleted with the copy: {ignored.join(', ')}</Note>}
      {(error ?? trouble) && <Note tone="danger">{error ?? trouble}</Note>}
      {confirming && !working ? (
        <div className="task-actions">
          <span className="task-question">{copy ? 'Drop these changes? They stay in git under refs/vibeness.' : 'Drop this task? What its agent has changed stays as it is.'}</span>
          <Button variant="destructive" size="sm" loading={running === 'drop'} onClick={() => step('drop')}>Drop</Button>
          <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>Keep</Button>
        </div>
      ) : (
        <div className="task-actions">
          {merge?.state === 'conflict' && (
            <Button variant="primary" size="sm" loading={running === 'solve'} disabled={running !== null} onClick={() => step('solve')}>Let the agent resolve it</Button>
          )}
          {merge?.state === 'clean' && (
            <Button variant="primary" size="sm" loading={running === 'accept'} disabled={running !== null} onClick={() => step('accept', { seen: review!.seen })}>Merge into {target}</Button>
          )}
          {!copy && !working && <Button variant="primary" size="sm" disabled={running !== null} onClick={() => step('accept')}>Done</Button>}
          <ChatButton v={v} task={task} />
          {!working && <Button variant="ghost" size="sm" disabled={running !== null} onClick={() => setConfirming(true)}>Drop</Button>}
        </div>
      )}
    </>
  );
}

function ClosedTask({ v, task }: Props) {
  const { running, run } = useStep(v);
  return (
    <>
      <p className="task-summary" data-muted={!task.result}>{task.result?.summary ?? task.brief}</p>
      {task.left && <Note tone="warning">The copy is still in {task.copy!.dir}: {task.left}</Note>}
      <div className="task-actions">
        {task.left && <Button variant="outline" size="sm" loading={running !== null} onClick={() => void run('clear', { id: task.id })}>Try to remove it again</Button>}
        <ChatButton v={v} task={task} />
        {task.commit && <code className="task-commit">{task.commit.slice(0, 7)}</code>}
        {task.kept && <span className="task-question">Its last state is in git under <code className="task-commit">{task.kept}</code></span>}
      </div>
    </>
  );
}
