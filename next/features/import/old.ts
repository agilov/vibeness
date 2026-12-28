import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The files of the Vibeness before this one. They are only read, and nothing in them is taken for granted. */
export type Row = Record<string, any>;
export const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);
export const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter(isRow) : []);
export const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value : undefined);

export const oldHome = (): string => process.env.VIBENESS_HOME || path.join(os.homedir(), '.vibeness');

/** Its names become names of files. */
const isId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]+$/.test(value);

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function isThere(home: string): boolean {
  try {
    return readdirSync(path.join(home, 'threads')).some((name) => name.endsWith('.json'));
  } catch {
    return false;
  }
}

export interface OldProfile {
  id: string;
  name: string;
  color?: string;
  icon?: string;
  folder?: string;
  agent?: string;
  /** By the feature of the agent. `path`: only named, never looked into. */
  logins: Record<string, { login: 'computer' } | { login: 'own' } | { login: 'folder'; path: string }>;
  /** Antigravity had a login of its own, which there cannot be here. */
  ownAntigravity: boolean;
}

/** Agents by the names they had. Others keep theirs, for the day when there is such a feature. */
export const agentOf = (old: unknown): string => {
  const id = isId(old) ? old : 'agy';
  // Those are added by hand (`features/agents`), also after their chats have come.
  if (['pi', 'gemini', 'opencode', 'goose'].includes(id)) return `agents.${id}`;
  return `${id === 'agy' ? 'antigravity' : id}.agent`;
};

const isFolder = (at: string) => statSync(at, { throwIfNoEntry: false })?.isDirectory() ?? false;

export function readProfiles(home: string): OldProfile[] {
  const kept = readJson(path.join(home, 'profiles.json'));
  const known = rows(isRow(kept) ? kept.profiles : null).filter((p, i, all) => isId(p.id) && all.findIndex((other) => other.id === p.id) === i);
  // It began with one, which was only written down with the first change.
  const all = known.length > 0 ? known : [{ id: 'default', name: 'Personal' }];
  return all.map((p): OldProfile => {
    const isSystem = (agent: string) => (p.harnesses?.[agent] ? p.harnesses[agent].mode === 'system' : p.id === 'default');
    const loginOf = (agent: string): OldProfile['logins'][string] => {
      const chosen = textOf(p.configFolders?.[agent]);
      if (!chosen && isSystem(agent)) return { login: 'computer' };
      const at = chosen ?? path.join(home, 'profiles', p.id, agent);
      // Nobody has ever signed in there.
      return isFolder(at) ? { login: 'folder', path: at } : { login: 'own' };
    };
    const folder = textOf(p.baseDir);
    return {
      id: p.id,
      name: textOf(p.name)?.trim() ?? p.id,
      color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : undefined,
      icon: textOf(p.icon),
      folder: folder && path.isAbsolute(folder) && isFolder(folder) ? folder : undefined,
      agent: isId(p.defaultProviderId) ? p.defaultProviderId : undefined,
      logins: { claude: loginOf('claude'), codex: loginOf('codex') },
      ownAntigravity: !isSystem('agy'),
    };
  });
}

export const threadsOf = (home: string, profile: string): string => path.join(home, 'threads', `${profile}.json`);

const QUOTE = 34;
const BACKSLASH = 92;
const isOpening = (c: number) => c === 123 || c === 91;
const isClosing = (c: number) => c === 125 || c === 93;

/**
 * The chats in a file, each as its own piece of JSON. All of them are in one, which can be hundreds of megabytes: read at
 * once, it would hold up everything else. `cut`: the file ends in the middle. Throws if a newer version has written it.
 */
export async function* threadsIn(file: string): AsyncGenerator<{ json: string } | { cut: true }> {
  if (!existsSync(file)) return;
  let depth = 0;
  let inText = false;
  let isEscaped = false;
  /** The last text directly in the outermost object: before a list, it is its name. */
  let name = '';
  let inThreads = false;
  let pieces: Buffer[] = [];
  let isFirst = true;
  let isWhole = false;
  for await (const chunk of createReadStream(file, { highWaterMark: 1 << 20 }) as AsyncIterable<Buffer>) {
    if (isFirst) {
      const version = /^\s*\{\s*"version"\s*:\s*(\d+)/.exec(chunk.toString('latin1', 0, 200))?.[1];
      if (version && version !== '1') throw new Error('It was written by a version that is not known here');
      isFirst = false;
    }
    let from = 0;
    for (let i = 0; i < chunk.length; i++) {
      const c = chunk[i]!;
      if (inText) {
        if (isEscaped) isEscaped = false;
        else if (c === BACKSLASH) isEscaped = true;
        else if (c === QUOTE) inText = false;
        else if (depth === 1) name += String.fromCharCode(c);
      } else if (c === QUOTE) {
        inText = true;
        if (depth === 1) name = '';
      } else if (isOpening(c)) {
        depth++;
        if (depth === 2) inThreads = c === 91 && name === 'threads';
        if (depth === 3 && inThreads) from = i;
      } else if (isClosing(c)) {
        isWhole = --depth === 0;
        if (depth === 2 && inThreads) {
          pieces.push(chunk.subarray(from, i + 1));
          const json = Buffer.concat(pieces).toString('utf8');
          pieces = [];
          yield { json };
        }
      }
    }
    if (depth >= 3 && inThreads) pieces.push(Buffer.from(chunk.subarray(from)));
  }
  if (!isWhole) yield { cut: true };
}

/** What subagents of a chat have said, by their id. */
export const readSubagents = (home: string, thread: string): Row => {
  const kept = isId(thread) ? readJson(path.join(home, 'threads', 'subagents', `${thread}.json`)) : null;
  return isRow(kept) ? kept : {};
};

export type OldPlace = { chat: string; from?: string } | { group: string; name: string; folded: boolean; items: OldPlace[]; from?: string };

/** The order of the user. Chats are named `<computer>:<chat>`; `chatOf` says which one that is here. */
export function readOrder(home: string, profile: string): (chatOf: (thread: string) => string | null) => { pinned: OldPlace[]; items: OldPlace[] } {
  const kept = readJson(path.join(home, 'sidebar', `${profile}.json`));
  return (chatOf) => {
    const read = (list: unknown, depth = 0): OldPlace[] =>
      rows(list).flatMap((item): OldPlace[] => {
        const from = typeof item.from === 'string' ? { from: item.from } : {};
        if (typeof item.group === 'string') return depth > 8 ? [] : [{ group: item.group, name: String(item.name ?? ''), folded: item.folded === true, items: read(item.items, depth + 1), ...from }];
        const chat = typeof item.chat === 'string' && item.chat.startsWith('local:') ? chatOf(item.chat.slice('local:'.length)) : null;
        return chat ? [{ chat, ...from }] : [];
      });
    return isRow(kept) ? { pinned: read(kept.pinned), items: read(kept.items) } : { pinned: [], items: [] };
  };
}
