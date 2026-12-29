import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Changes } from './types.ts';

const NAME = /^[\w-]{1,100}$/;
const MOST_ANSWERS = 100;
const MOST_BYTES = 500 << 20;

/**
 * What answers have changed, each in a folder of its own with the bytes that are needed to take it back. Nothing of it is in the
 * repository of the user, so it stays whatever becomes of that, and goes with one deletion.
 */
export class Store {
  constructor(private readonly folder: string) {}

  private at(chat: string, answer = ''): string {
    if (!NAME.test(chat) || (answer && !NAME.test(answer))) throw new Error('There are no such changes');
    return path.join(this.folder, chat, answer);
  }
  private names = (at: string) => (existsSync(at) ? readdirSync(at).filter((name) => NAME.test(name)) : []);

  read(chat: string, answer: string): Changes | null {
    try {
      return JSON.parse(readFileSync(path.join(this.at(chat, answer), 'changes.json'), 'utf8')) as Changes;
    } catch {
      return null;
    }
  }
  all(chat: string): Record<string, Changes> {
    return Object.fromEntries(this.names(this.at(chat)).flatMap((answer) => {
      const changes = this.read(chat, answer);
      return changes ? [[answer, changes]] : [];
    }));
  }
  bytes = (chat: string, answer: string, blob: string): Buffer => readFileSync(this.blob(chat, answer, blob));
  blob = (chat: string, answer: string, blob: string): string => path.join(this.at(chat, answer), `${blob}.blob`);
  keep(chat: string, answer: string, blob: string, bytes: Buffer): void {
    mkdirSync(this.at(chat, answer), { recursive: true, mode: 0o700 });
    writeFileSync(this.blob(chat, answer, blob), bytes, { mode: 0o600 });
  }
  /** Last: without it, the rest is nothing. */
  write(chat: string, answer: string, changes: Changes): void {
    const file = path.join(this.at(chat, answer), 'changes.json');
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.tmp`, JSON.stringify(changes), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  }

  chats = () => this.names(this.folder);
  forget = (chat: string) => rmSync(this.at(chat), { recursive: true, force: true });

  /** The oldest go. Returns the chats that have lost something. */
  tidy(mostBytes = MOST_BYTES, mostAnswers = MOST_ANSWERS): string[] {
    const answers = this.chats()
      .flatMap((chat) => this.names(this.at(chat)).map((answer) => {
        const at = this.at(chat, answer);
        const stats = readdirSync(at).map((name) => statSync(path.join(at, name)));
        return { chat, at, bytes: stats.reduce((n, s) => n + s.size, 0), time: Math.max(0, ...stats.map((s) => s.mtimeMs)) };
      }))
      .sort((a, b) => b.time - a.time);
    const lost = new Set<string>();
    const count = new Map<string, number>();
    let sum = 0;
    for (const { chat, at, bytes } of answers) {
      count.set(chat, (count.get(chat) ?? 0) + 1);
      sum += bytes;
      if (sum <= mostBytes && count.get(chat)! <= mostAnswers) continue;
      rmSync(at, { recursive: true, force: true });
      lost.add(chat);
    }
    return [...lost];
  }
}
