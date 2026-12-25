import type { ToolCallMessagePartComponent } from '@assistant-ui/react';
import { createContext, useContext } from 'react';
import { CheckCircle2, Loader2, XCircle } from 'lucide-react';
import type { ToolDiff } from '../../server/types';

/** Opens the chat of a subagent. */
export const OpenSubagentContext = createContext<((id: string) => void) | null>(null);

function formatPayload(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function summarizeArgs(args: Record<string, unknown> | undefined): string {
  if (!args) return '';
  for (const key of ['CommandLine', 'file_path', 'path', 'Path', 'TargetFile', 'command', 'pattern', 'query', 'url', 'task']) {
    const val = args[key];
    if (typeof val === 'string' && val.trim()) {
      return val.length > 64 ? `${val.slice(0, 61)}...` : val;
    }
  }
  return '';
}

export const ToolCallCard: ToolCallMessagePartComponent = ({
  toolName,
  args,
  argsText,
  result,
  artifact,
  isError,
  status,
}) => {
  const isRunning = status.type === 'running';
  const failed = isError || status.type === 'incomplete';
  const summaryHint = summarizeArgs(args as Record<string, unknown> | undefined);
  const formattedArgs =
    args && Object.keys(args).length > 0 ? formatPayload(args) : argsText || '{}';
  const openSubagent = useContext(OpenSubagentContext);
  const subagent = (args as Record<string, unknown> | undefined)?.subagent;
  const diffs = (artifact as { diffs?: ToolDiff[] } | undefined)?.diffs ?? [];

  return (
    <details className="dt-tool-card" data-status={failed ? 'error' : isRunning ? 'running' : 'done'}>
      <summary className="dt-tool-summary">
        <span className="dt-tool-status-icon" aria-hidden="true">
          {isRunning ? (
            <Loader2 size={14} className="dt-spin" />
          ) : failed ? (
            <XCircle size={14} />
          ) : (
            <CheckCircle2 size={14} />
          )}
        </span>
        <span className="dt-tool-name">{toolName}</span>
        {summaryHint && <span className="dt-tool-hint">{summaryHint}</span>}
        {typeof subagent === 'string' && openSubagent && (
          <button
            type="button"
            className="dt-tool-open"
            onClick={(e) => {
              e.preventDefault();
              openSubagent(subagent);
            }}
          >
            Open
          </button>
        )}
        <span className="dt-tool-badge">
          {isRunning ? 'running' : failed ? 'error' : 'done'}
        </span>
      </summary>

      <div className="dt-tool-body">
        <div className="dt-tool-section">
          <div className="dt-tool-section-label">Input</div>
          <pre className="dt-tool-pre">
            <code>{formattedArgs}</code>
          </pre>
        </div>

        {diffs.length > 0 && (
          <div className="dt-tool-section">
            <div className="dt-tool-section-label">Diff</div>
            {diffs.map((d, i) => (
              <div key={d.path + '_' + i} className="dt-diff-block">
                <div className="dt-diff-path">{d.path}</div>
                {d.oldText && (
                  <pre className="dt-tool-pre dt-diff-old">
                    <code>{d.oldText}</code>
                  </pre>
                )}
                {d.newText && (
                  <pre className="dt-tool-pre dt-diff-new">
                    <code>{d.newText}</code>
                  </pre>
                )}
              </div>
            ))}
          </div>
        )}

        {result !== undefined && (
          <div className="dt-tool-section">
            <div className="dt-tool-section-label">
              {failed ? 'Error' : 'Output'}
            </div>
            <pre className="dt-tool-pre dt-tool-result">
              <code>{formatPayload(result)}</code>
            </pre>
          </div>
        )}
      </div>
    </details>
  );
};
