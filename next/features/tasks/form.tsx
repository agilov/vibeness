import { Button, Input, Select, Textarea } from '@vibeness/ui';
import { useCallback, useState, type ReactNode } from 'react';
import { useLive, type WindowApi } from '@vibeness/sdk/window';

export interface Fields {
  brief: string;
  scope: string;
  agent: string;
}

export function Note({ tone, children }: { tone: 'warning' | 'danger' | 'plain'; children: ReactNode }) {
  return (
    <div className="task-note" data-tone={tone} role={tone === 'danger' ? 'alert' : undefined}>
      {children}
    </div>
  );
}

/** Runs one step at a time, and says what went wrong with the last. */
export function useStep(v: WindowApi) {
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async <T,>(step: string, args: object): Promise<{ result: T } | null> => {
      setRunning(step);
      setError(null);
      try {
        return { result: await v.call<T>(step, args) };
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return null;
      } finally {
        setRunning(null);
      }
    },
    [v],
  );
  return { running, error, run };
}

export function TaskFields({ v, draft, onChange }: { v: WindowApi; draft: Fields; onChange(patch: Partial<Fields>): void }) {
  const agents = useLive(v.base.agents).map((a) => ({ value: a.id, label: a.title }));
  return (
    <>
      <label className="task-field">
        <span>What to do</span>
        <Textarea rows={5} value={draft.brief} placeholder="The agent sees only this text, not your other chats" onChange={(e) => onChange({ brief: e.target.value })} />
      </label>
      <div className="task-fields">
        <label className="task-field">
          <span>May change</span>
          <Input value={draft.scope} placeholder="Any file. Or: src/cart, docs/cart.md" onChange={(e) => onChange({ scope: e.target.value })} />
        </label>
        <div className="task-field" role="group" aria-label="Agent">
          <span>Agent</span>
          <Select value={draft.agent} options={agents} placeholder="As in new chats" onValueChange={(agent) => onChange({ agent })} />
        </div>
      </div>
    </>
  );
}

const nameOf = (folder: string) => folder.split('/').filter(Boolean).pop() ?? folder;

/** A task that is being written. It outlives a look at a chat or at another panel. */
export type NewDraft = Fields & { title: string; folder: string };
export const emptyDraft = (v: WindowApi, folder: string): NewDraft => ({ folder, title: '', brief: '', scope: '', agent: v.app.start.get().agent ?? v.base.agents.get()[0]?.id ?? '' });

export function NewTask({ v, draft, onChange, onCancel, onCreated }: { v: WindowApi; draft: NewDraft; onChange(draft: NewDraft): void; onCancel(): void; onCreated(id: string): void }) {
  const { running, error, run } = useStep(v);
  return (
    <form
      className="task-new"
      aria-label="New task"
      onSubmit={(e) => {
        e.preventDefault();
        void run<string>('add', draft).then((added) => added && onCreated(added.result));
      }}
    >
      <label className="task-field">
        <span title={draft.folder}>Title, in {nameOf(draft.folder)}</span>
        <Input autoFocus value={draft.title} onChange={(e) => onChange({ ...draft, title: e.target.value })} />
      </label>
      <TaskFields v={v} draft={draft} onChange={(patch) => onChange({ ...draft, ...patch })} />
      {error && <Note tone="danger">{error}</Note>}
      <div className="task-actions">
        <Button type="submit" variant="primary" size="sm" loading={running !== null} disabled={!draft.title.trim() || !draft.brief.trim()}>Add task</Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
