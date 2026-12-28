import { createReadStream } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Turns, type KeptSession, type Part } from '@vibeness/sdk/internal';

type Row = Record<string, any>;
type Tool = Extract<Part, { type: 'tool' }>;

/** The instructions for the agent stand before the first question, and are long. */
const HEAD = 256 * 1024;
const ABREAST = 16;
const NOTES = /<(environment_context|permissions instructions|user_instructions|skills_instructions|turn_aborted|INSTRUCTIONS)\b[^>]*>[\s\S]*?(<\/\1>|$)/g;

const parse = (line: string): Row => {
  try {
    const row = JSON.parse(line);
    return row && typeof row === 'object' ? row : {};
  } catch {
    // Cut off by the limit, or being written right now.
    return {};
  }
};
const textOf = (content: unknown) =>
  (Array.isArray(content) ? content : []).flatMap((b) => (['input_text', 'output_text', 'text'].includes(b?.type) && typeof b.text === 'string' ? b.text : [])).join('\n').trim();
function askedIn({ type, payload }: Row): string {
  if (type !== 'response_item' || payload?.type !== 'message' || payload.role !== 'user') return '';
  const text = textOf(payload.content);
  return text.startsWith('# AGENTS.md instructions') ? '' : text.replace(NOTES, '').trim();
}
const titleOf = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 56 ? `${line.slice(0, 55)}…` : line;
};

/** Null if nothing was asked in it, or if an agent has begun it for another one. */
async function lookAt(file: string, size: number, at: number): Promise<KeptSession | null> {
  const handle = await open(file, 'r');
  let head: Row[];
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(Math.min(HEAD, size)), 0, Math.min(HEAD, size), 0);
    head = buffer.toString('utf8', 0, bytesRead).split('\n').map(parse);
  } finally {
    await handle.close();
  }
  const about = head.find((r) => r.type === 'session_meta')?.payload;
  const asked = head.map(askedIn).find(Boolean);
  const id = about?.id ?? about?.session_id;
  if (typeof id !== 'string' || typeof about.cwd !== 'string' || about.source?.subagent || (!asked && size <= HEAD)) return null;
  return { id, title: titleOf(asked ?? '') || 'Session of Codex', folder: about.cwd, at };
}

/** By file: only what has changed is read again. */
const seen = new Map<string, { as: string; session: KeptSession | null }>();

/** They are in folders by year, month and day. */
async function filesIn(folder: string, depth = 0): Promise<string[]> {
  const inside = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const all = await Promise.all(inside.map(async (e) => (e.isDirectory() && depth < 3 ? filesIn(path.join(folder, e.name), depth + 1) : e.isFile() && e.name.endsWith('.jsonl') ? [path.join(folder, e.name)] : [])));
  return all.flat();
}

/** `login`: the folder that is `~/.codex` for the login of the computer. */
async function sessionsIn(login: string): Promise<Array<KeptSession & { file: string }>> {
  const files = await filesIn(path.join(login, 'sessions'));
  const found: Array<KeptSession & { file: string }> = [];
  const next = async (): Promise<void> => {
    for (let file = files.pop(); file; file = files.pop()) {
      try {
        const { size, mtimeMs } = await stat(file);
        const as = `${size} ${mtimeMs}`;
        if (seen.get(file)?.as !== as) seen.set(file, { as, session: await lookAt(file, size, mtimeMs) });
        const { session } = seen.get(file)!;
        if (session) found.push({ ...session, file });
      } catch {
        // It went in the meantime, or may not be read.
      }
    }
  };
  await Promise.all(Array.from({ length: ABREAST }, next));
  return found;
}

export const listSessions = async (login: string): Promise<KeptSession[]> => (await sessionsIn(login)).map(({ file: _, ...session }) => session);

/** What a call was given: JSON, or a text such as a patch. */
function inputOf({ arguments: args, input }: Row): unknown {
  const text = args ?? input;
  try {
    return JSON.parse(text);
  } catch {
    return typeof text === 'string' && text ? { input: text } : undefined;
  }
}

export async function readSession(login: string, id: string) {
  const about = (await sessionsIn(login)).find((s) => s.id === id);
  if (!about) return null;
  const turns = new Turns();
  const tools = new Map<string, Tool>();
  let last = 0;
  for await (const line of createInterface({ input: createReadStream(about.file) })) {
    const row = parse(line);
    last = Date.parse(row.timestamp) || last;
    const { payload } = row;
    if (row.type !== 'response_item' || !payload) continue;
    const asked = askedIn(row);
    if (asked) turns.user(last, asked);
    else if (payload.type === 'message' && payload.role === 'assistant') {
      const text = textOf(payload.content);
      if (text) turns.answer(last).parts.push({ type: 'text', text });
    } else if (payload.type === 'function_call' || payload.type === 'custom_tool_call') {
      const tool: Tool = { type: 'tool', id: String(payload.call_id), title: String(payload.name ?? 'Tool'), status: 'pending', input: inputOf(payload) };
      tools.set(tool.id, tool);
      turns.answer(last).parts.push(tool);
    } else if (payload.type === 'function_call_output' || payload.type === 'custom_tool_call_output') {
      const tool = tools.get(payload.call_id);
      const output = typeof payload.output === 'string' ? payload.output : textOf(payload.output);
      if (tool) Object.assign(tool, { status: 'completed', output: output || undefined });
    }
  }
  return turns.all.length > 0 ? { folder: about.folder, title: about.title, at: turns.all[0]!.at, turns: turns.all } : null;
}
