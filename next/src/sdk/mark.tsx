import type { AgentInfo } from '../base/core.ts';

/** The sign of an agent, as its feature has drawn it; for one without, a plain one. */
export function AgentMark({ agent: { mark }, size = 16 }: { agent: Pick<AgentInfo, 'mark'>; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flex: 'none', color: mark?.color ?? 'var(--text-muted)' }}>
      {mark ? (
        <>
          {mark.lines && <path d={mark.lines} stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />}
          {mark.shape && <path d={mark.shape} fill="currentColor" />}
        </>
      ) : (
        <>
          <rect x="3" y="3" width="10" height="10" rx="2.5" stroke="currentColor" strokeWidth="1.4" />
          <circle cx="8" cy="8" r="1.8" fill="currentColor" />
        </>
      )}
    </svg>
  );
}
