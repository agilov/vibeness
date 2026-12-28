import { createReadStream } from 'node:fs';
import { open, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { Turns, type KeptSession, type Part } from '@vibeness/sdk/internal';

type Row = Record<string, any>;
type Tool = Extract<Part, { type: 'tool' }>;

/** Its beginning has the folder and the first question, its end the title it was given. */
const HEAD = 128 * 1024;
const TAIL = 32 * 1024;
/** Files that are read at the same time. */
const ABREAST = 16;

/** What Claude Code has put into the message of the user, for the agent alone. */
const NOTES = /<(system-reminder|local-command-caveat|command-name|command-message|command-args|local-command-stdout|task-notification|bash-notification|ide_opened_file|ide_selection|user-prompt-submit-hook|teammate-message)\b[^>]*>[\s\S]*?(<\/\1>|$)/g;

const parse = (line: string): Row => {
  try {
    const row = JSON.parse(line);
    return row && typeof row === 'object' ? row : {};
  } catch {
    // Cut off by the limit, or being written right now.
    return {};
  }
};
const blocksOf = (content: unknown): Row[] => (typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content.filter((b) => b && typeof b === 'object') : []);
const textOf = (content: unknown) => blocksOf(content).flatMap((b) => (b.type === 'text' && typeof b.text === 'string' ? b.text : [])).join('\n').trim();
/** Not what the program tells itself. */
const isSaid = (row: Row) => (row.type === 'user' || row.type === 'assistant') && !row.isMeta && !row.isSidechain && !row.isCompactSummary;
const askedIn = (row: Row) => (row.type === 'user' && isSaid(row) ? textOf(row.message?.content).replace(NOTES, '').trim() : '');
const titleOf = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 56 ? `${line.slice(0, 55)}…` : line;
};

async function ends(file: string, size: number): Promise<{ head: Row[]; tail: Row[] }> {
  const handle = await open(file, 'r');
  try {
    const part = async (from: number, length: number) => {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, from);
      return buffer.toString('utf8', 0, bytesRead).split('\n').map(parse);
    };
    const head = await part(0, Math.min(HEAD, size));
    return { head, tail: size > HEAD ? await part(size - TAIL, TAIL) : head };
  } finally {
    await handle.close();
  }
}

/** Null if nothing was asked in it. */
async function lookAt(file: string, size: number, at: number): Promise<KeptSession | null> {
  const { head, tail } = await ends(file, size);
  const asked = head.map(askedIn).find(Boolean);
  if (!asked && size <= HEAD) return null;
  const given = (type: string, name: string) => tail.findLast((r) => r.type === type && typeof r[name] === 'string')?.[name] as string | undefined;
  const folder = head.find((r) => typeof r.cwd === 'string')?.cwd as string | undefined;
  if (!folder) return null;
  return { id: path.basename(file, '.jsonl'), title: titleOf(given('custom-title', 'customTitle') ?? given('ai-title', 'aiTitle') ?? asked ?? '') || 'Session of Claude Code', folder, at };
}

/** By file: only what has changed is read again. */
const seen = new Map<string, { as: string; session: KeptSession | null }>();

const namesIn = (folder: string) => readdir(folder).catch((): string[] => []);

/** `login`: the folder that is `~/.claude` for the login of the computer. */
export async function listSessions(login: string): Promise<KeptSession[]> {
  const root = path.join(login, 'projects');
  const files: string[] = [];
  for (const project of await namesIn(root))
    for (const name of await namesIn(path.join(root, project))) if (name.endsWith('.jsonl') && !name.startsWith('agent-')) files.push(path.join(root, project, name));
  const found: KeptSession[] = [];
  const next = async (): Promise<void> => {
    for (let file = files.pop(); file; file = files.pop()) {
      try {
        const { size, mtimeMs } = await stat(file);
        const as = `${size} ${mtimeMs}`;
        if (seen.get(file)?.as !== as) seen.set(file, { as, session: await lookAt(file, size, mtimeMs) });
        const { session } = seen.get(file)!;
        if (session) found.push(session);
      } catch {
        // It went in the meantime, or may not be read.
      }
    }
  };
  await Promise.all(Array.from({ length: ABREAST }, next));
  return found;
}

export async function readSession(login: string, id: string) {
  if (!/^[\w-]+$/.test(id)) return null;
  const root = path.join(login, 'projects');
  let file: string | null = null;
  for (const project of await namesIn(root)) if (await stat(path.join(root, project, `${id}.jsonl`)).catch(() => null)) file = path.join(root, project, `${id}.jsonl`);
  if (!file) return null;
  const { size, mtimeMs } = await stat(file);
  const about = await lookAt(file, size, mtimeMs);
  const turns = new Turns();
  const tools = new Map<string, Tool>();
  let last = 0;
  for await (const line of createInterface({ input: createReadStream(file) })) {
    const row = parse(line);
    if (!isSaid(row)) continue;
    last = Date.parse(row.timestamp) || last;
    const blocks = blocksOf(row.message?.content);
    if (row.type === 'user') {
      for (const b of blocks) {
        const tool = b.type === 'tool_result' && tools.get(b.tool_use_id);
        if (!tool) continue;
        tool.status = b.is_error ? 'failed' : 'completed';
        tool.output = textOf(b.content) || undefined;
      }
      const asked = askedIn(row);
      if (asked) turns.user(last, asked);
      continue;
    }
    for (const b of blocks) {
      if (b.type === 'text' && b.text?.trim()) turns.answer(last).parts.push({ type: 'text', text: b.text });
      else if (b.type === 'thinking' && b.thinking?.trim()) turns.answer(last).parts.push({ type: 'thought', text: b.thinking });
      else if (b.type === 'tool_use') {
        const tool: Tool = { type: 'tool', id: String(b.id), title: String(b.name ?? 'Tool'), status: 'pending', input: b.input };
        tools.set(tool.id, tool);
        turns.answer(last).parts.push(tool);
      }
    }
  }
  return about && turns.all.length > 0 ? { folder: about.folder, title: about.title, at: turns.all[0]!.at, turns: turns.all } : null;
}
