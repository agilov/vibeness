import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { ChatPart } from '../../server/types';

interface ActivityGroupProps {
  parts: ChatPart[];
  isRunning: boolean;
  startedAt: number;
  finishedAt?: number;
  renderChildren: () => ReactNode;
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

function humanizeToolName(name: string, title?: string): string {
  switch (name) {
    case 'page_list_tabs':
      return 'Listing open tabs';
    case 'page_get_state':
      return 'Inspecting live page';
    case 'page_hover':
      return 'Hovering element';
    case 'page_click':
      return 'Clicking element';
    case 'page_type':
      return 'Typing in page';
    case 'page_scroll':
      return 'Scrolling page';
    case 'page_screenshot':
      return 'Capturing screenshot';
    case 'page_get_dom':
      return 'Inspecting DOM';
    case 'page_get_console_logs':
      return 'Reading console logs';
    case 'view_file':
    case 'read_file':
      return 'Reading file';
    case 'grep_search':
    case 'find_by_name':
    case 'list_dir':
      return 'Searching project';
    case 'run_command':
      return title ? `Running ${title}` : 'Running command';
    case 'replace_file_content':
    case 'multi_replace_file_content':
    case 'write_to_file':
    case 'edit_file':
      return 'Editing files';
    default:
      return title || `Running ${name}`;
  }
}

function buildSummaryLabel(parts: ChatPart[], isRunning: boolean): string {
  const toolParts = parts.filter(
    (p): p is Extract<ChatPart, { type: 'tool-call' }> => p.type === 'tool-call',
  );
  const hasThinking = parts.some((p) => p.type === 'reasoning' && p.text.trim().length > 0);
  const activeTool = [...toolParts].reverse().find((t) => t.result === undefined);

  if (isRunning) {
    if (activeTool) {
      const action = humanizeToolName(activeTool.toolName, activeTool.title);
      return toolParts.length > 1 ? `${action} (${toolParts.length})` : action;
    }
    if (toolParts.length > 0) {
      const lastTool = toolParts[toolParts.length - 1];
      const action = humanizeToolName(lastTool.toolName, lastTool.title);
      return toolParts.length > 1 ? `${action} (${toolParts.length})` : action;
    }
    return 'Thinking…';
  }

  if (toolParts.length > 0) {
    const noun = toolParts.length === 1 ? '1 tool' : `${toolParts.length} tools`;
    return hasThinking ? `Thought & used ${noun}` : `Used ${noun}`;
  }

  return 'Thought';
}

export function ActivityGroup({
  parts,
  isRunning,
  startedAt,
  finishedAt,
  renderChildren,
}: ActivityGroupProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!isRunning) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [isRunning]);

  const elapsedMs = Math.max(0, (isRunning ? now : (finishedAt ?? now)) - startedAt);
  const label = buildSummaryLabel(parts, isRunning);
  const hasError = parts.some((p) => p.type === 'tool-call' && p.isError);

  return (
    <details
      className="dt-activity"
      data-running={isRunning}
      data-error={hasError}
      onToggle={(e) => setIsOpen(e.currentTarget.open)}
    >
      <summary className="dt-activity-summary">
        {isRunning && (
          <span className="dt-activity-dots" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
          </span>
        )}
        <span className="dt-activity-label" title={label}>
          {label}
        </span>
        {elapsedMs >= 1000 && (
          <span className="dt-activity-time">{formatDuration(elapsedMs)}</span>
        )}
        <ChevronRight size={13} className="dt-activity-chevron" aria-hidden="true" />
      </summary>
      {isOpen && <div className="dt-activity-rail">{renderChildren()}</div>}
    </details>
  );
}
