import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { useState, type ComponentType } from 'react';
import type { ToolPart } from '@vibeness/sdk/window/internal';
import { DiffOf } from './diff.tsx';

const asText = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value, null, 2));

/** The one thing of the input that says the most. */
function hintOf(input: unknown): string {
  const args = (input ?? {}) as Record<string, unknown>;
  const names = ['command', 'CommandLine', 'file_path', 'path', 'TargetFile', 'pattern', 'query', 'url', 'task'];
  const found = names.map((name) => args[name]).find((value): value is string => typeof value === 'string' && value.trim() !== '');
  return found && found.length > 64 ? `${found.slice(0, 61)}…` : (found ?? '');
}

interface ToolCardProps {
  call: ToolPart;
  /** The message it belongs to is not finished. */
  going: boolean;
  Body?: ComponentType<{ call: ToolPart }>;
  isOpen: boolean;
  onOpenSubagent(id: string): void;
}

export function ToolCard({ call, going, Body, isOpen, onOpenSubagent }: ToolCardProps) {
  const failed = call.status === 'failed';
  // Whoever was stopped has left its calls as they were.
  const runs = !failed && call.status !== 'completed' && (going || call.subagent !== undefined);
  const hint = hintOf(call.input);
  const { subagent, diffs = [] } = call;
  const [open, setOpen] = useState(isOpen);
  return (
    <details open={open} onToggle={(e) => e.target === e.currentTarget && setOpen(e.currentTarget.open)} className="dt-tool-card" data-status={failed ? 'error' : runs ? 'running' : 'done'}>
      <summary className="dt-tool-summary">
        <span className="dt-tool-status-icon" aria-hidden="true">
          {runs ? <Loader2 size={14} className="dt-spin" /> : failed ? <XCircle size={14} /> : <CheckCircle2 size={14} />}
        </span>
        <span className="dt-tool-name">{call.name ?? call.title}</span>
        {(call.name && call.title !== call.name) || hint ? <span className="dt-tool-hint">{call.name && call.title !== call.name ? call.title : hint}</span> : null}
        {subagent !== undefined && (
          <button type="button" className="dt-tool-open" onClick={(e) => { e.preventDefault(); onOpenSubagent(subagent); }}>
            Open
          </button>
        )}
        <span className="dt-tool-badge">{runs ? 'running' : failed ? 'error' : 'done'}</span>
      </summary>
      {open && <div className="dt-tool-body">
        {Body ? (
          <Body call={call} />
        ) : (
          <>
            {call.input !== undefined && (
              <div>
                <div className="dt-tool-section-label">Input</div>
                <pre className="dt-tool-pre"><code>{asText(call.input)}</code></pre>
              </div>
            )}
            {diffs.length > 0 && (
              <div>
                <div className="dt-tool-section-label">Diff</div>
                {diffs.map((d, i) => (
                  <div key={i} className="dt-diff-block">
                    <div className="dt-diff-path">{d.path}</div>
                    <DiffOf {...d} />
                  </div>
                ))}
              </div>
            )}
            {call.output !== undefined && (
              <div>
                <div className="dt-tool-section-label">{failed ? 'Error' : 'Output'}</div>
                <pre className="dt-tool-pre"><code>{call.output}</code></pre>
              </div>
            )}
          </>
        )}
      </div>}
    </details>
  );
}
