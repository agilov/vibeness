import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { vibenessHomeDir } from './moves.ts';

/**
 * Web DevTools keeps its chats in the project, and their sessions lie among all others of the harness. Here it
 * says which ones are its own, so that Vibeness does not offer them as chats from the terminal.
 */
export class DevtoolsChats {
  private readonly home: string;
  private readonly dir: string;
  private seen: { mtimeMs: number; lists: Array<{ store: string; sessions: string[] }> } | null = null;

  constructor(home = vibenessHomeDir()) {
    this.home = home;
    this.dir = path.join(home, 'devtools-chats');
  }

  /** `store`: the file with the chats. `sessions`: `<provider>:<session id>`. */
  save(store: string, sessions: string[]): void {
    // Without Vibeness on this computer nobody would read it.
    if (!existsSync(this.home)) return;
    const file = path.join(this.dir, `${createHash('sha256').update(store).digest('hex').slice(0, 16)}.json`);
    const text = JSON.stringify({ store, sessions });
    try {
      if (existsSync(file) && readFileSync(file, 'utf8') === text) return;
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      writeFileSync(`${file}.tmp`, text, { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    } catch {
      // Only a hint: without it the chats are offered for import.
    }
  }

  has(providerId: string, sessionId: string): boolean {
    const { mtimeMs } = statSync(this.dir, { throwIfNoEntry: false }) ?? {};
    if (mtimeMs === undefined) return false;
    if (this.seen?.mtimeMs !== mtimeMs) {
      const lists = readdirSync(this.dir).filter((name) => name.endsWith('.json')).flatMap((name) => {
        try {
          const { store, sessions } = JSON.parse(readFileSync(path.join(this.dir, name), 'utf8'));
          return typeof store === 'string' && Array.isArray(sessions) ? [{ store, sessions }] : [];
        } catch {
          return [];
        }
      });
      this.seen = { mtimeMs, lists };
    }
    // The project may have been deleted, and its chats with it.
    return this.seen.lists.some(({ store, sessions }) => sessions.includes(`${providerId}:${sessionId}`) && existsSync(store));
  }
}
