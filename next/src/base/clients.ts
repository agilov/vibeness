import { lstatSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { FIRST } from './profiles.ts';

/**
 * Who is connected. The window of the owner may do everything, the panel on a page sees the chats of its
 * project.
 */
export type Client =
  /** With `device`, the desktop of the owner on another computer. It has no window here, and only what it needs there. */
  | { kind: 'owner'; device?: string }
  /**
   * In one profile; without a word, the first. Every script on the page can do what the panel can, so it `answers` the
   * agent only if the owner says so. Otherwise that is done at `askAt`, where no script of the page gets.
   */
  | { kind: 'project'; folder: string; profile?: string; answers?: boolean; askAt?: string };

export const OWNER: Client = { kind: 'owner' };

/** Where a path really leads: without `..` and links. What does not exist yet is taken as it is written. Null for a dead link. */
function realPath(folder: string): string | null {
  if (!path.isAbsolute(folder)) return null;
  const at = path.resolve(folder);
  try {
    return realpathSync.native(at);
  } catch {
    if (lstatSync(at, { throwIfNoEntry: false }) || at === path.dirname(at)) return null;
    const parent = realPath(path.dirname(at));
    return parent && path.join(parent, path.basename(at));
  }
}

/** Looks at the disk every time: a folder can become a link later. */
export function seesFolder(client: Client, folder: string): boolean {
  if (client.kind === 'owner') return true;
  const [own, asked] = [realPath(client.folder), realPath(folder)];
  return own !== null && asked !== null && (asked === own || asked.startsWith(own.endsWith(path.sep) ? own : own + path.sep));
}

/** An agent whose folder is missing would start somewhere else. */
export const startsIn = (client: Client, folder: string): boolean =>
  client.kind === 'owner' || (seesFolder(client, folder) && (statSync(folder, { throwIfNoEntry: false })?.isDirectory() ?? false));

/**
 * A page only reads the chats of the owner: their agents may do what the owner has allowed for themself. Unless the owner has said
 * that the page may do whatever they can.
 */
export const mayWrite = (client: Client, chat: { from: object | null }): boolean => client.kind === 'owner' || client.answers === true || chat.from !== null;

export function seesChat(client: Client, chat: { id: string; folder: string; profile: string }): boolean {
  return client.kind === 'owner' || ((client.profile ?? FIRST) === chat.profile && seesFolder(client, chat.folder));
}
