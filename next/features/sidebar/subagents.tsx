import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { isActive, type SubagentSummary } from '@vibeness/sdk/window/internal';
import { INDENT } from './drag.ts';

const STATES: Record<SubagentSummary['state'], string> = { running: 'Running', waiting: 'Waiting for approval', done: 'Finished', failed: 'Failed', stopped: 'Stopped' };

/** To the next line of the list, whatever it is. */
export function focusLine(from: HTMLElement, by: 1 | -1): void {
  const lines = [...(from.closest('.vn-threads-list')?.querySelectorAll<HTMLElement>('[role=treeitem]') ?? [])];
  lines[lines.indexOf(from) + by]?.focus();
}

interface Props {
  chat: string;
  depth: number;
  all: SubagentSummary[];
  /** The one on screen. */
  shown: string | null;
  onOpen(id: string): void;
}

/** Below their chat, as long as they matter: the others are one line that unfolds. */
export function Subagents({ chat, depth, all, shown, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  // One that has finished stays in sight while something below it works, or while it is open.
  const inSight = (a: SubagentSummary): boolean => isActive(a) || a.id === shown || all.some((b) => b.parent === a.id && inSight(b));
  const shownNow = (a: SubagentSummary) => open || inSight(a);
  const hidden = all.filter((a) => !inSight(a)).length;

  const line = (a: SubagentSummary, level: number): ReactNode[] => [
    <div
      key={a.id}
      className="vn-subagent-item"
      data-under={chat}
      data-active={a.id === shown}
      data-state={a.state}
      role="treeitem"
      aria-level={depth + 1 + level}
      aria-selected={a.id === shown}
      aria-label={`Subagent ${a.number}: ${a.title}, ${STATES[a.state].toLowerCase()}`}
      title={`${a.title} · ${STATES[a.state]}`}
      tabIndex={-1}
      style={{ marginLeft: depth * INDENT + 8 + level * 12 }}
      onClick={() => onOpen(a.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') onOpen(a.id);
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') focusLine(e.currentTarget, e.key === 'ArrowUp' ? -1 : 1);
        else return;
        e.preventDefault();
      }}
    >
      {isActive(a) && <span className={a.state === 'waiting' ? 'vn-thread-warn-dot' : 'vn-thread-live-dot'} />}
      {a.state === 'failed' && <X size={10} />}
      <span className="vn-subagent-number">{a.number}</span>
      <span className="vn-thread-title">{a.title}</span>
    </div>,
    // No deeper than two: below that they stand beside each other.
    ...all.filter((b) => b.parent === a.id && shownNow(b)).flatMap((b) => line(b, Math.min(level + 1, 2))),
  ];

  return (
    <>
      {all.filter((a) => !all.some((b) => b.id === a.parent) && shownNow(a)).flatMap((a) => line(a, 1))}
      {hidden > 0 && (
        <button type="button" className="vn-subagent-item" data-under={chat} aria-expanded={open} style={{ marginLeft: depth * INDENT + 20 }} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
          {hidden} finished
        </button>
      )}
    </>
  );
}
