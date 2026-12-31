import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { Part, PlanEntry, ToolCall } from '@vibeness/sdk/window/internal';

export const Dots = () => (
  <span className="dt-activity-dots" aria-hidden="true"><span /><span /><span /><span /></span>
);

function duration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  return seconds % 60 > 0 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds / 60}m`;
}

/** Nothing goes on until the user has said something. */
export const ASKS = 'Waiting for your answer';

function labelOf(parts: Part[], going: boolean, asks: boolean, doing: (call: ToolCall) => string): string {
  const calls = parts.filter((p) => p.type === 'tool');
  if (going) {
    if (asks) return ASKS;
    // What has ended, or was refused, is not what the agent does now.
    const now = calls.findLast((c) => c.status !== 'completed' && c.status !== 'failed');
    if (!now) return 'Thinking…';
    return calls.length > 1 ? `${doing(now)} (${calls.length})` : doing(now);
  }
  if (calls.length === 0) return 'Thought';
  const used = calls.length === 1 ? '1 tool' : `${calls.length} tools`;
  return parts.some((p) => p.type === 'thought' && p.text.trim()) ? `Thought & used ${used}` : `Used ${used}`;
}

interface ActivityProps {
  parts: Part[];
  going: boolean;
  /** The agent waits for the user. */
  asks: boolean;
  from: number;
  to?: number;
  /** The user wants to see it without asking. */
  isOpen: boolean;
  doing(call: ToolCall): string;
  children(): ReactNode;
}

/** Thoughts and tools between two texts, closed until somebody wants to know. */
export function Activity({ parts, going, asks, from, to, isOpen, doing, children }: ActivityProps) {
  const [open, setOpen] = useState(isOpen);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!going) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [going]);
  const ms = (going ? now : (to ?? from)) - from;
  const label = labelOf(parts, going, asks, doing);
  return (
    <details open={open} className="dt-activity" data-error={parts.some((p) => p.type === 'tool' && p.status === 'failed')} onToggle={(e) => e.target === e.currentTarget && setOpen(e.currentTarget.open)}>
      <summary className="dt-activity-summary">
        {going && !asks && <Dots />}
        <span className="dt-activity-label" title={label}>{label}</span>
        {ms >= 1000 && !(going && asks) && <span className="dt-activity-time">{duration(ms)}</span>}
        <ChevronRight size={13} className="dt-activity-chevron" aria-hidden="true" />
      </summary>
      {open && <div className="dt-activity-rail">{children()}</div>}
    </details>
  );
}

export function Thought({ text, isOpen }: { text: string; isOpen: boolean }) {
  const [open, setOpen] = useState(isOpen);
  if (!text.trim()) return null;
  return (
    <div className="dt-reasoning">
      <button type="button" className="dt-reasoning-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <span>Thought process</span>
      </button>
      {open && <div className="dt-reasoning-body">{text}</div>}
    </div>
  );
}

export function Plan({ entries, going }: { entries: PlanEntry[]; going: boolean }) {
  if (entries.length === 0) return null;
  return (
    <section className="dt-plan" aria-label="Plan">
      <div className="dt-plan-header">
        <span>Plan</span>
        <span className="dt-plan-count">{entries.filter((e) => e.status === 'completed').length}/{entries.length}</span>
      </div>
      <ol className="dt-plan-list">
        {entries.map(({ text, status: said }, i) => {
          // What is finished has nothing in progress.
          const status = said === 'in_progress' && !going ? 'pending' : said;
          return (
            <li key={i} className="dt-plan-item" data-status={status}>
              <span className="dt-plan-marker" aria-hidden="true">
                {status === 'completed' ? <Check size={10} strokeWidth={3} /> : status === 'in_progress' ? <span className="dt-plan-spinner" /> : null}
              </span>
              <span className="dt-plan-text">{text}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
