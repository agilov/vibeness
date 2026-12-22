import { Check } from 'lucide-react';
import type { PlanEntry } from '../../server/types';

interface PlanCardProps {
  entries: PlanEntry[];
  isRunning: boolean;
}

/**
 * Live ACP execution plan (sessionUpdate: "plan") rendered as a compact checklist,
 * similar to the Antigravity / Claude step tracker.
 */
export function PlanCard({ entries, isRunning }: PlanCardProps) {
  if (entries.length === 0) return null;
  const done = entries.filter((e) => e.status === 'completed').length;

  return (
    <div className="dt-plan" data-running={isRunning}>
      <div className="dt-plan-header">
        <span className="dt-plan-title">Plan</span>
        <span className="dt-plan-count">
          {done}/{entries.length}
        </span>
      </div>
      <ol className="dt-plan-list">
        {entries.map((entry, idx) => {
          const status =
            entry.status === 'completed'
              ? 'completed'
              : entry.status === 'in_progress'
                ? // A finished turn should never leave a spinner behind
                  isRunning
                  ? 'in_progress'
                  : 'pending'
                : 'pending';
          return (
            <li key={idx} className="dt-plan-item" data-status={status}>
              <span className="dt-plan-marker" aria-hidden="true">
                {status === 'completed' ? (
                  <Check size={10} strokeWidth={3} />
                ) : status === 'in_progress' ? (
                  <span className="dt-plan-spinner" />
                ) : null}
              </span>
              <span className="dt-plan-text">{entry.content}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
