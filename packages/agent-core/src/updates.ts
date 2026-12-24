import { randomUUID } from 'node:crypto';
import type { Row } from './connection.ts';

export interface ToolDiff {
  path: string;
  oldText?: string | null;
  newText?: string | null;
}

export type ChatPart =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | {
      type: 'tool-call';
      toolCallId: string;
      toolName: string;
      title?: string;
      kind?: string;
      args: Record<string, unknown>;
      argsText: string;
      result?: unknown;
      diffs?: ToolDiff[];
      isError?: boolean;
    };

export interface PlanEntry {
  content: string;
  priority?: string;
  status: string;
}

const text = (value: unknown) => (typeof value === 'string' ? value : undefined);
const rows = (value: unknown): Row[] =>
  Array.isArray(value) ? value.filter((x) => x && typeof x === 'object') : [];

const ABOUT_SESSION = [
  'available_commands_update',
  'config_option_update',
  'current_mode_update',
  'session_info_update',
  'usage_update',
];

/** About the session and not a part of an answer. */
export function isSessionInfo(update: Row): boolean {
  return ABOUT_SESSION.includes(String(update.sessionUpdate));
}

export function readCommands(update: Row): Array<{ name: string; description?: string; inputHint?: string }> {
  return rows(update.availableCommands)
    .map((c) => ({
      name: String(c.name ?? ''),
      description: text(c.description),
      inputHint: text((c.input as Row | null | undefined)?.hint)?.trim() || undefined,
    }))
    .filter((c) => c.name.length > 0);
}

export function readUsage(update: Row): { used: number; size: number } | null {
  const { used, size } = update;
  return typeof used === 'number' && typeof size === 'number' && size > 0 && used >= 0 ? { used, size } : null;
}

export function readPlan(update: Row): PlanEntry[] {
  return rows(update.entries)
    .map((e) => ({
      content: String(e.content ?? ''),
      priority: text(e.priority),
      status: text(e.status) ?? 'pending',
    }))
    .filter((e) => e.content.trim().length > 0);
}

/** The parts of an answer after an update, or null if the update adds nothing to them. */
export function applyUpdate(parts: ChatPart[], update: Row): ChatPart[] | null {
  switch (update.sessionUpdate) {
    case 'agent_message_chunk':
      return addText(parts, 'text', update.content);
    case 'agent_thought_chunk':
      return addText(parts, 'reasoning', update.content);
    case 'tool_call':
    case 'tool_call_update':
      return applyToolCall(parts, update);
    default:
      return null;
  }
}

function addText(parts: ChatPart[], type: 'text' | 'reasoning', content: unknown): ChatPart[] | null {
  const chunk = content as { type?: string; text?: string } | undefined;
  if (chunk?.type !== 'text' || !chunk.text) return null;
  const last = parts.at(-1);
  return last?.type === type
    ? [...parts.slice(0, -1), { type, text: last.text + chunk.text }]
    : [...parts, { type, text: chunk.text }];
}

function applyToolCall(parts: ChatPart[], update: Row): ChatPart[] {
  const toolCallId = text(update.toolCallId) ?? `tool_${randomUUID()}`;
  const title = text(update.title);
  const kind = text(update.kind);
  const input = update.rawInput ?? update.args;
  const args = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const failed = update.status === 'failed' || update.status === 'error';
  const output = readToolOutput(update.rawOutput, update.content);
  const result = output.result ?? (failed || update.status === 'completed' ? '(completed)' : undefined);
  const diffs = output.diffs.length > 0 ? output.diffs : undefined;

  const index = parts.findIndex((p) => p.type === 'tool-call' && p.toolCallId === toolCallId);
  const prev = parts[index];
  if (prev?.type !== 'tool-call') {
    return [
      ...parts,
      {
        type: 'tool-call',
        toolCallId,
        toolName: text(update.name) ?? title ?? 'tool',
        title,
        kind,
        args,
        argsText: JSON.stringify(args, null, 2),
        result,
        diffs,
        isError: failed,
      },
    ];
  }
  const nextArgs = Object.keys(args).length > 0 ? args : prev.args;
  const next = [...parts];
  next[index] = {
    ...prev,
    toolName: text(update.name) ?? prev.toolName,
    title: title ?? prev.title,
    kind: kind ?? prev.kind,
    args: nextArgs,
    argsText: JSON.stringify(nextArgs, null, 2),
    result: result ?? prev.result,
    diffs: diffs ?? prev.diffs,
    isError: failed || prev.isError,
  };
  return next;
}

function readToolOutput(rawOutput: unknown, content: unknown): { result: unknown; diffs: ToolDiff[] } {
  const diffs: ToolDiff[] = [];
  const texts: string[] = [];
  for (const item of rows(content)) {
    if (item.type === 'diff' && typeof item.path === 'string') {
      diffs.push({ path: item.path, oldText: text(item.oldText) ?? null, newText: text(item.newText) ?? null });
      continue;
    }
    const block = item.type === 'content' ? (item.content as Row | null | undefined) : item;
    if (block?.type === 'text' && typeof block.text === 'string') texts.push(block.text);
  }

  if (rawOutput !== undefined) {
    const output = (rawOutput as Row | null)?.output;
    return { result: typeof output === 'string' ? output : rawOutput, diffs };
  }
  if (texts.length > 0) return { result: texts.join('\n'), diffs };
  return { result: diffs.length > 0 ? `Updated ${diffs.length} file(s)` : undefined, diffs };
}
