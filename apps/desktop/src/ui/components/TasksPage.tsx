import { ArrowLeft, ChevronDown, ChevronRight, MessageSquare, Plus } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { ProviderStatus, TaskReview, TaskView } from '../../server/types';
import { apiFetch } from '../api';
import { HarnessTileGlyph } from './HarnessesPage';
import { Badge, Button, Input, Select, Textarea } from '@vibeness/ui/primitives';

interface TasksPageProps {
  tasks: TaskView[];
  providers: ProviderStatus[];
  /** Where new tasks go. */
  folder: string;
  /** The task to show opened. */
  focusId?: string | null;
  onTasks: (tasks: TaskView[]) => void;
  /** The working copy of the task is gone. */
  onClosed: (task: TaskView) => void;
  onOpenChat: (threadId: string) => void;
  /** Whether the chat still exists. */
  hasChat: (threadId: string) => boolean;
  onBack: () => void;
}

const nameOf = (folder: string) => folder.split('/').filter(Boolean).pop() ?? folder;
const target = (task: TaskView) => task.worktree?.target ?? 'the branch';
const isOpen = (task: TaskView) => task.state === 'proposed' || task.state === 'todo';

function ago(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

function statusOf(task: TaskView): string {
  if (task.state === 'done') return `Merged ${ago(task.finishedAt ?? task.createdAt)}`;
  if (task.state === 'dropped') return `Dropped ${ago(task.finishedAt ?? task.createdAt)}`;
  if (task.state === 'proposed') return 'Proposed by an agent';
  if (task.state === 'todo') return '';
  if (task.asks) return 'Needs a permission';
  if (task.working) return 'Working';
  return task.result ? `Done ${ago(task.result.at)}` : 'Stopped without a result';
}

export function TasksPage(props: TasksPageProps) {
  const { tasks, focusId, onBack } = props;
  const waiting = tasks.filter((t) => t.waitsForUser);
  const working = tasks.filter((t) => t.state === 'started' && !t.waitsForUser);
  const open = tasks.filter(isOpen);
  const closed = tasks.filter((t) => t.state === 'done' || t.state === 'dropped');
  const [opened, setOpened] = useState<string | null>(focusId ?? waiting[0]?.id ?? null);
  const [creating, setCreating] = useState(false);
  const [showClosed, setShowClosed] = useState(false);

  const section = (title: string, list: TaskView[]) =>
    list.length > 0 && (
      <section className="vn-tasks-section" aria-label={title}>
        <h2>
          {title} <span>{list.length}</span>
        </h2>
        <ul>
          {list.map((task) => (
            <TaskRow
              key={task.id}
              {...props}
              task={task}
              opened={opened === task.id}
              onToggle={() => setOpened(opened === task.id ? null : task.id)}
            />
          ))}
        </ul>
      </section>
    );

  return (
    <div className="vn-harnesses-wrap">
      <div className="vn-harnesses-container">
        <div className="vn-harnesses-head">
          <div className="vn-harnesses-head-left">
            <Button variant="ghost" size="sm" onClick={onBack}>
              <ArrowLeft size={13} />
              <span>Back</span>
            </Button>
            <div>
              <h1>Tasks</h1>
              <p className="vn-harnesses-sub">
                Each task gets its own chat and its own copy of the repository. Nothing reaches your branch until you merge it.
              </p>
            </div>
          </div>
          {!creating && (
            <Button variant="outline" size="sm" onClick={() => (setCreating(true), setOpened(null))}>
              <Plus size={13} />
              <span>New task</span>
            </Button>
          )}
        </div>

        {creating && (
          <NewTask
            {...props}
            onCancel={() => setCreating(false)}
            onCreated={(id) => {
              setCreating(false);
              setOpened(id);
            }}
          />
        )}
        {section('Waiting for you', waiting)}
        {section('In progress', working)}
        {section('Not started', open)}
        {tasks.length === 0 && !creating && (
          <p className="vn-tasks-empty">
            No tasks yet. Ask an agent in a chat to split work into tasks, or write one yourself.
          </p>
        )}
        {closed.length > 0 && (
          <Button variant="ghost" size="sm" className="vn-tasks-closed" aria-expanded={showClosed} onClick={() => setShowClosed(!showClosed)}>
            {showClosed ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span>Closed ({closed.length})</span>
          </Button>
        )}
        {showClosed && section('Closed', closed)}
      </div>
    </div>
  );
}

/** Runs a step on a task; the answer brings the new list. */
function useStep(onTasks: TasksPageProps['onTasks']) {
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (step: string, body: Record<string, unknown>): Promise<TaskView | null> => {
      setRunning(step);
      setError(null);
      try {
        const res = await apiFetch(`/tasks${step}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = (await res.json()) as { ok: boolean; error?: string; task?: TaskView; tasks?: TaskView[] };
        if (!data.ok || !data.task || !data.tasks) throw new Error(data.error ?? 'That did not work');
        onTasks(data.tasks);
        return data.task;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return null;
      } finally {
        setRunning(null);
      }
    },
    [onTasks],
  );
  return { running, error, run };
}

function Fields({
  draft,
  providers,
  onChange,
}: {
  draft: { brief: string; scope: string; harness: string };
  providers: ProviderStatus[];
  onChange: (patch: Partial<{ brief: string; scope: string; harness: string }>) => void;
}) {
  const options = providers.map((p) => ({ value: p.id, label: p.name }));
  return (
    <>
      <label className="vn-task-field">
        <span>What to do</span>
        <Textarea
          rows={5}
          value={draft.brief}
          placeholder="The agent sees only this text, not your other chats"
          onChange={(e) => onChange({ brief: e.target.value })}
        />
      </label>
      <div className="vn-task-field-row">
        <label className="vn-task-field">
          <span>May change</span>
          <Input
            value={draft.scope}
            placeholder="Any file. Or: src/cart, docs/cart.md"
            onChange={(e) => onChange({ scope: e.target.value })}
          />
        </label>
        <div className="vn-task-field">
          <span>Agent</span>
          <Select value={draft.harness} options={options} onValueChange={(harness) => onChange({ harness })} />
        </div>
      </div>
    </>
  );
}

function NewTask({
  providers,
  folder,
  onTasks,
  onCancel,
  onCreated,
}: TasksPageProps & { onCancel: () => void; onCreated: (id: string) => void }) {
  const [draft, setDraft] = useState({ title: '', brief: '', scope: '', harness: providers[0]?.id ?? 'claude' });
  const { running, error, run } = useStep(onTasks);
  return (
    <form
      className="vn-task-new"
      aria-label="New task"
      onSubmit={(e) => {
        e.preventDefault();
        void run('', draft).then((task) => task && onCreated(task.id));
      }}
    >
      <label className="vn-task-field">
        <span>Title, in {nameOf(folder)}</span>
        <Input autoFocus value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
      </label>
      <Fields draft={draft} providers={providers} onChange={(patch) => setDraft({ ...draft, ...patch })} />
      {error && <Note tone="danger">{error}</Note>}
      <div className="vn-task-actions">
        <Button type="submit" variant="primary" size="sm" loading={running !== null} disabled={!draft.title.trim() || !draft.brief.trim()}>
          Add task
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Note({ tone, children }: { tone: 'warning' | 'danger' | 'plain'; children: ReactNode }) {
  return (
    <div className="vn-task-note" data-tone={tone} role={tone === 'danger' ? 'alert' : undefined}>
      {children}
    </div>
  );
}

function TaskRow(props: TasksPageProps & { task: TaskView; opened: boolean; onToggle: () => void }) {
  const { task, opened, onToggle } = props;
  return (
    <li className="vn-task" data-opened={opened}>
      <button type="button" className="vn-task-row" aria-expanded={opened} onClick={onToggle}>
        <HarnessTileGlyph id={task.harness} size={14} />
        <span className="vn-task-title">{task.title}</span>
        <span className="vn-task-meta">
          {nameOf(task.folder)}
          {task.scope.length > 0 && ` · ${task.scope.join(', ')}`}
        </span>
        <span className="vn-task-status">{statusOf(task)}</span>
      </button>
      {opened && <div className="vn-task-body">{isOpen(task) ? <OpenTask {...props} /> : <StartedTask {...props} />}</div>}
    </li>
  );
}

function OpenTask({ task, tasks, providers, onTasks, onOpenChat }: TasksPageProps & { task: TaskView }) {
  const [draft, setDraft] = useState({ brief: task.brief, scope: task.scope.join(', '), harness: task.harness });
  const { running, error, run } = useStep(onTasks);
  const changed = draft.brief !== task.brief || draft.scope !== task.scope.join(', ') || draft.harness !== task.harness;
  const others = tasks.filter((t) => task.overlapsWith.includes(t.id));

  return (
    <>
      <Fields draft={draft} providers={providers} onChange={(patch) => setDraft({ ...draft, ...patch })} />
      {others.length > 0 && (
        <Note tone="warning">
          Works on the same files as {others.map((t) => `“${t.title}”`).join(', ')}. Merge that one first, or expect conflicts.
        </Note>
      )}
      {error && <Note tone="danger">{error}</Note>}
      <div className="vn-task-actions">
        <Button
          variant={others.length > 0 ? 'outline' : 'primary'}
          size="sm"
          loading={running === '/start'}
          disabled={running !== null}
          onClick={() =>
            void (async () => {
              if (changed && !(await run('/update', { id: task.id, ...draft }))) return;
              const started = await run('/start', { id: task.id });
              if (started?.threadId) onOpenChat(started.threadId);
            })()
          }
        >
          {others.length > 0 ? 'Start anyway' : 'Start'}
        </Button>
        {changed && (
          <Button variant="outline" size="sm" disabled={running !== null} onClick={() => void run('/update', { id: task.id, ...draft })}>
            Save
          </Button>
        )}
        <Button variant="ghost" size="sm" disabled={running !== null} onClick={() => void run('/drop', { id: task.id })}>
          Remove
        </Button>
      </div>
    </>
  );
}

function StartedTask({ task, onTasks, onClosed, onOpenChat, hasChat }: TasksPageProps & { task: TaskView }) {
  const [review, setReview] = useState<TaskReview | null>(null);
  const [confirming, setConfirming] = useState(false);
  const { running, error, run } = useStep(onTasks);
  const active = task.state === 'started';
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!active) return;
    let stale = false;
    const load = () =>
      apiFetch(`/tasks/review?id=${encodeURIComponent(task.id)}`)
        .then((res) => res.json() as Promise<{ review?: TaskReview }>)
        .then((data) => !stale && data.review && setReview(data.review))
        .catch(() => {});
    void load();
    // The user may commit or switch branches in another window and come back.
    window.addEventListener('focus', load);
    return () => {
      stale = true;
      window.removeEventListener('focus', load);
    };
  }, [active, task.id, task.working, task.result?.at, attempt]);

  const close = async (step: '/accept' | '/drop') => {
    const done = await run(step, { id: task.id });
    if (done) onClosed(done);
    else setAttempt((n) => n + 1);
  };
  const merge = review?.merge;
  const chat = task.threadId && hasChat(task.threadId) ? task.threadId : null;
  const openChat = chat && (
    <Button variant={task.asks ? 'primary' : 'outline'} size="sm" onClick={() => onOpenChat(chat)}>
      <MessageSquare size={13} />
      <span>{task.asks ? 'Answer in the chat' : 'Open chat'}</span>
    </Button>
  );

  return (
    <>
      {task.result ? (
        <p className="vn-task-summary">{task.result.summary}</p>
      ) : (
        <p className="vn-task-summary" data-muted="true">
          {task.asks
            ? 'The agent waits for your permission to go on.'
            : task.working
              ? task.brief
              : active
                ? 'The agent has stopped and has not said what it did. The chat shows why.'
                : task.brief}
        </p>
      )}

      {review && review.files.length > 0 && (
        <ul className="vn-task-files" aria-label="Changed files">
          {review.files.map((file) => (
            <ChangedFile key={file.path} taskId={task.id} file={file} version={`${task.result?.at}:${task.working}:${attempt}`} />
          ))}
        </ul>
      )}

      {active && !task.working && merge?.state === 'empty' && <Note tone="plain">There are no changes to merge.</Note>}
      {active && !task.working && merge?.state === 'conflict' && (
        <Note tone="warning">
          {target(task)} has changed the same places since: {merge.files.join(', ')}.
        </Note>
      )}
      {active && !task.working && merge?.state === 'dirty' && (
        <Note tone="warning">
          You have uncommitted changes in the same files: {merge.files.join(', ')}. Commit them or undo them first.
        </Note>
      )}
      {error && <Note tone="danger">{error}</Note>}

      {active && confirming ? (
        <div className="vn-task-actions">
          <span className="vn-task-question">Drop these changes? They stay in git under refs/vibeness/{task.id}….</span>
          <Button variant="destructive" size="sm" loading={running === '/drop'} onClick={() => void close('/drop')}>
            Drop
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
            Keep
          </Button>
        </div>
      ) : (
        <div className="vn-task-actions">
          {active && !task.working && merge?.state === 'conflict' && chat && (
            <Button
              variant="primary"
              size="sm"
              loading={running === '/solve'}
              disabled={running !== null}
              onClick={() => void run('/solve', { id: task.id }).then(() => setAttempt((n) => n + 1))}
            >
              Let the agent resolve it
            </Button>
          )}
          {active && !task.working && merge?.state === 'clean' && (
            <Button variant="primary" size="sm" loading={running === '/accept'} disabled={running !== null} onClick={() => void close('/accept')}>
              Merge into {target(task)}
            </Button>
          )}
          {openChat}
          {active && !task.working && (
            <Button variant="ghost" size="sm" disabled={running !== null} onClick={() => setConfirming(true)}>
              Drop
            </Button>
          )}
          {task.commit && <code className="vn-task-commit">{task.commit.slice(0, 7)}</code>}
        </div>
      )}
    </>
  );
}

function ChangedFile({ taskId, file, version }: { taskId: string; file: TaskReview['files'][number]; version: string }) {
  const [open, setOpen] = useState(false);
  const [diff, setDiff] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    apiFetch(`/tasks/diff?id=${encodeURIComponent(taskId)}&file=${encodeURIComponent(file.path)}`)
      .then((res) => res.json() as Promise<{ diff?: string; error?: string }>)
      .then((data) => !stale && setDiff(data.diff ?? data.error ?? ''))
      .catch(() => !stale && setDiff('Could not read the changes'));
    return () => {
      stale = true;
    };
  }, [open, taskId, file.path, version]);

  return (
    <li>
      <button type="button" className="vn-task-file" aria-expanded={open} disabled={file.binary} onClick={() => setOpen(!open)}>
        <span className="vn-task-file-path">{file.path}</span>
        {file.outside && <Badge variant="warning">outside its scope</Badge>}
        <span className="vn-task-file-count">
          {file.binary ? (
            'binary'
          ) : (
            <>
              <ins>+{file.added}</ins> <del>−{file.removed}</del>
            </>
          )}
        </span>
      </button>
      {open && diff !== null && <Diff text={diff} />}
    </li>
  );
}

const MAX_LINES = 1_000;

function Diff({ text }: { text: string }) {
  // Without the header of git: the path is right above.
  const start = text.indexOf('\n@@');
  const lines = (start === -1 ? text : text.slice(start + 1)).trimEnd().split('\n');
  return (
    <pre className="vn-task-diff">
      {lines.slice(0, MAX_LINES).map((line, i) => (
        <span key={i} data-kind={line.startsWith('@@') ? 'place' : line[0] === '+' ? 'add' : line[0] === '-' ? 'remove' : undefined}>
          {line || ' '}
        </span>
      ))}
      {lines.length > MAX_LINES && <span data-kind="place">{lines.length - MAX_LINES} more lines are not shown</span>}
    </pre>
  );
}
