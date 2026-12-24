import { closeSync, fstatSync, openSync, readdirSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { configFolder } from './moves.ts';

/**
 * The files in which Claude Code and Codex keep their sessions. The agent has all of a session from the
 * harness itself; the messages read here are only what the user sees above.
 */

export interface TranscriptMessage {
  id: string;
  role: 'user' | 'assistant';
  createdAt: number;
  finishedAt: number;
  parts: Array<{ type: 'text'; text: string }>;
  status: 'complete';
}

export interface Transcript {
  providerId: string;
  sessionId: string;
  /** Where the session was started. The harness finds it only from there. */
  cwd: string;
  title: string | null;
  messages: TranscriptMessage[];
  /** Another program is in the middle of an answer. */
  busy: boolean;
}

/** Transcripts grow to many megabytes. The beginning has the folder, the end what was said last. */
const HEAD = 1 << 20;
const TAIL = 6 << 20;
const SHOWN = 60;
/** No answer goes without a sign of life for longer; after that it was cut off. */
const SILENCE = 10 * 60_000;

type Entry = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function entriesOf(text: string): Entry[] {
  return text.split('\n').flatMap((line) => {
    try {
      const entry = JSON.parse(line) as Entry;
      return entry && typeof entry === 'object' ? [entry] : [];
    } catch {
      return []; // Cut off by the limit, or being written right now.
    }
  });
}

function readEnds(file: string): { head: Entry[]; tail: Entry[]; modified: number } {
  const fd = openSync(file, 'r');
  try {
    const { size, mtimeMs } = fstatSync(fd);
    const part = (start: number, length: number) => {
      const buffer = Buffer.alloc(Math.max(0, Math.min(length, size - start)));
      const read = readSync(fd, buffer, 0, buffer.length, start);
      return entriesOf(buffer.toString('utf8', 0, read));
    };
    return { head: part(0, HEAD), tail: part(Math.max(0, size - TAIL), TAIL), modified: mtimeMs };
  } finally {
    closeSync(fd);
  }
}

const subfolders = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name));
  } catch {
    return [];
  }
};

function findTranscript(providerId: string, sessionId: string, login: Record<string, string>): string | null {
  if (providerId === 'claude') {
    const root = path.join(configFolder(providerId, login), 'projects');
    const files = subfolders(root).map((dir) => path.join(dir, `${sessionId}.jsonl`));
    return files.find((file) => statSync(file, { throwIfNoEntry: false })?.isFile()) ?? null;
  }
  if (providerId === 'codex') {
    const root = path.join(configFolder(providerId, login), 'sessions');
    // year / month / day
    for (const day of subfolders(root).flatMap(subfolders).flatMap(subfolders)) {
      const name = readdirSync(day).find((f) => f.endsWith(`${sessionId}.jsonl`));
      if (name) return path.join(day, name);
    }
  }
  return null;
}

/** What the harness put into the user's message, for the agent only. */
const NOTES =
  /<(system-reminder|local-command-caveat|command-name|command-message|command-args|local-command-stdout|environment_context|user_instructions|skills_instructions|turn_aborted|task-notification|bash-notification|ide_opened_file|ide_selection|hook_output)\b[^>]*>[\s\S]*?(<\/\1>|$)/g;

function textOf(content: unknown): string {
  const blocks = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? (content as Entry[]) : [];
  return blocks
    .filter((b) => ['text', 'input_text', 'output_text'].includes(b?.type) && typeof b.text === 'string')
    .map((b) => b.text.replace(NOTES, '').trim())
    .filter(Boolean)
    .join('\n\n');
}

/** Consecutive pieces of one answer become one message. */
function toMessages(said: Array<{ role: 'user' | 'assistant'; text: string; at: number }>, sessionId: string): TranscriptMessage[] {
  const messages: TranscriptMessage[] = [];
  for (const { role, text, at } of said) {
    const last = messages.at(-1);
    if (role === 'assistant' && last?.role === 'assistant') {
      last.parts.push({ type: 'text', text });
      last.finishedAt = at;
    } else {
      messages.push({ id: `${sessionId}_${at}_${role}`, role, createdAt: at, finishedAt: at, parts: [{ type: 'text', text }], status: 'complete' });
    }
  }
  return messages.slice(-SHOWN);
}

const lastOf = (entries: Entry[], is: (e: Entry) => boolean) => [...entries].reverse().find(is);
const timeOf = (entry: Entry) => Date.parse(entry.timestamp) || 0;

/** `login`: the folders of the login that the session belongs to; see `loginFolders`. */
export function readTranscript(providerId: string, sessionId: string, login: Record<string, string>): Transcript | null {
  const file = findTranscript(providerId, sessionId, login);
  if (!file) return null;
  const { head, tail, modified } = readEnds(file);
  const chat = providerId === 'claude' ? readClaude(head, tail, path.basename(path.dirname(file))) : readCodex(head, tail);
  if (!chat.cwd) return null;
  return {
    providerId,
    sessionId,
    cwd: chat.cwd,
    title: chat.title,
    messages: toMessages(chat.said, sessionId),
    busy: chat.open && Date.now() - modified < SILENCE,
  };
}

function readClaude(head: Entry[], tail: Entry[], folder: string) {
  // Entries carry the folder the agent was in at that moment. The session belongs to the one that
  // gave the transcript's folder its name.
  const cwds = [...head, ...tail].map((e) => e.cwd).filter((c): c is string => typeof c === 'string');
  const cwd = cwds.find((c) => c.replace(/[^a-zA-Z0-9]/g, '-') === folder) ?? cwds[0] ?? null;

  const turns = tail.filter((e) => (e.type === 'user' || e.type === 'assistant') && !e.isSidechain && !e.isMeta && !e.isCompactSummary);
  const last = turns.at(-1);
  const stopped = last?.type === 'user' && textOf(last.message?.content).startsWith('[Request interrupted');
  const ended = last?.type === 'assistant' && last.message?.stop_reason !== 'tool_use';
  return {
    cwd,
    title: (lastOf(tail, (e) => e.type === 'custom-title')?.customTitle ?? lastOf(tail, (e) => e.type === 'ai-title')?.aiTitle ?? null) as string | null,
    open: Boolean(last) && !stopped && !ended,
    said: turns
      .map((e) => ({ role: e.type as 'user' | 'assistant', text: textOf(e.message?.content), at: timeOf(e) }))
      .filter((m) => m.text),
  };
}

function readCodex(head: Entry[], tail: Entry[]) {
  const meta = head.find((e) => e.type === 'session_meta')?.payload;
  const turn = lastOf(tail, (e) => e.type === 'event_msg' && /^(task_started|task_complete|turn_aborted)$/.test(e.payload?.type));
  return {
    cwd: typeof meta?.cwd === 'string' ? (meta.cwd as string) : null,
    title: null,
    open: turn?.payload.type === 'task_started',
    said: tail
      .filter((e) => e.type === 'response_item' && e.payload?.type === 'message' && /^(user|assistant)$/.test(e.payload.role))
      .map((e) => ({ role: e.payload.role as 'user' | 'assistant', text: textOf(e.payload.content), at: timeOf(e) }))
      .filter((m) => m.text && !m.text.startsWith('# AGENTS.md instructions')),
  };
}
