import { Database } from 'bun:sqlite';
import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { stemRussian, stemText } from './stem.ts';
import type { ChatMessage } from './types.ts';

/** Search over the chats of a profile: those of Vibeness and those of the harnesses on disk. */

export interface ChatSource {
  /** Stays the same while the chat exists, e.g. `claude:<session id>`. */
  key: string;
  harness: string;
  title: string;
  cwd: string;
  updatedAt: number;
  running: boolean;
  /** The chat in Vibeness, if it is there. */
  threadId: string | null;
  /** Changes whenever the messages or the title do. */
  stamp: string;
  load(): ChatMessage[];
}

export interface ChatInfo {
  /** Short, for agents: `c12`. */
  id: string;
  key: string;
  harness: string;
  title: string;
  cwd: string;
  updatedAt: number;
  running: boolean;
  threadId: string | null;
  messages: number;
}

export interface ChatFilter {
  harness?: string;
  /** Part of the folder. */
  project?: string;
  after?: number;
  exceptThread?: string;
}

export interface SearchHit extends ChatInfo {
  excerpts: Array<{ message: number; role: Role; text: string }>;
}

type Role = 'title' | 'user' | 'assistant' | 'action';

/** What the user wrote and named says more about a chat than what the agent did in it. */
const ROLE_WEIGHT: Record<Role, number> = { title: 1.5, user: 1.2, assistant: 1, action: 0.7 };
/** The less exact a match, the less it counts. */
const TIERS = { word: 1, stem: 0.85, start: 0.5, part: 0.4 };
const DAY = 86_400_000;
const VERSION = 1;

const STOP_WORDS = new Set(
  'и в во на не что как а то по но из за для от до же ли бы это мы я ты он она они там тут где когда чтобы или с со у о об the a an of to in on for is are was and or how what where when we i you it that this with do did'.split(' '),
);

interface ChatRow {
  id: number;
  key: string;
  stamp: string;
  messages: number;
}

interface Match {
  doc: number;
  chat: number;
  message: number;
  role: Role;
  weight: number;
}

export class ChatIndex {
  private readonly db: Database;
  private sources = new Map<number, ChatSource & { messages: number }>();

  constructor(file: string) {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.db = this.open(file);
    // As private as the chats themselves.
    if (file !== ':memory:') chmodSync(file, 0o600);
  }

  /** The index can always be built again, so a broken or an old one is thrown away. */
  private open(file: string): Database {
    for (let attempt = 0; ; attempt++) {
      const db = new Database(file);
      try {
        const { user_version } = db.query('pragma user_version').get() as { user_version: number };
        if (user_version === VERSION) return db;
        if (user_version !== 0) throw new Error('Another version');
        db.run('pragma journal_mode = delete');
        db.run('pragma secure_delete = on');
        db.transaction(() => {
          db.run('create table chats (id integer primary key autoincrement, key text unique, stamp text, messages integer)');
          db.run('create table docs (id integer primary key, chat integer, message integer, role text)');
          db.run('create index docs_chat on docs (chat)');
          db.run("create virtual table words using fts5(text, stems, tokenize = 'porter unicode61')");
          db.run("create virtual table parts using fts5(text, tokenize = 'trigram', detail = none, content = '', contentless_delete = 1)");
          db.run(`pragma user_version = ${VERSION}`);
        })();
        return db;
      } catch (err) {
        db.close();
        if (attempt > 0) throw err;
        for (const suffix of ['', '-journal', '-wal', '-shm']) rmSync(file + suffix, { force: true });
      }
    }
  }

  close(): void {
    this.db.close();
  }

  /** Brings the index in line with the chats that exist now. Reads only those that changed. */
  update(sources: ChatSource[]): void {
    const known = new Map(
      (this.db.query('select id, key, stamp, messages from chats').all() as ChatRow[]).map((row) => [row.key, row]),
    );
    const next: typeof this.sources = new Map();
    this.db.transaction(() => {
      for (const source of sources) {
        let row = known.get(source.key);
        known.delete(source.key);
        if (row?.stamp !== source.stamp) {
          const messages = source.load();
          if (!row) {
            const { lastInsertRowid } = this.db.run('insert into chats (key, stamp, messages) values (?, ?, 0)', [source.key, '']);
            row = { id: Number(lastInsertRowid), key: source.key, stamp: '', messages: 0 };
          } else {
            this.clear(row.id);
          }
          this.add(row.id, source.title, messages);
          this.db.run('update chats set stamp = ?, messages = ? where id = ?', [source.stamp, messages.length, row.id]);
          row = { ...row, messages: messages.length };
        }
        if (row.messages > 0) next.set(row.id, { ...source, messages: row.messages });
      }
      for (const gone of known.values()) {
        this.clear(gone.id);
        this.db.run('delete from chats where id = ?', [gone.id]);
      }
    })();
    this.sources = next;
  }

  private clear(chat: number): void {
    this.db.run('delete from words where rowid in (select id from docs where chat = ?)', [chat]);
    this.db.run('delete from parts where rowid in (select id from docs where chat = ?)', [chat]);
    this.db.run('delete from docs where chat = ?', [chat]);
  }

  private add(chat: number, title: string, messages: ChatMessage[]): void {
    const doc = this.db.prepare('insert into docs (chat, message, role) values (?, ?, ?)');
    const words = this.db.prepare('insert into words (rowid, text, stems) values (?, ?, ?)');
    const parts = this.db.prepare('insert into parts (rowid, text) values (?, ?)');
    const put = (message: number, role: Role, raw: string) => {
      const text = raw.trim().replaceAll('ё', 'е').replaceAll('Ё', 'Е');
      if (!text) return;
      const id = Number(doc.run(chat, message, role).lastInsertRowid);
      words.run(id, text, stemText(text));
      parts.run(id, text);
    };
    put(0, 'title', title);
    messages.forEach((message, i) => {
      const actions = new Set<string>();
      for (const part of message.parts) {
        if (part.type === 'text') put(i + 1, message.role, part.text);
        // The output of tools is left out: long, and rarely what somebody remembers.
        else if (part.type === 'tool-call') actions.add(describeAction(part));
      }
      put(i + 1, 'action', [...actions].join('\n'));
    });
  }

  private info(id: number): ChatInfo {
    const { key, harness, title, cwd, updatedAt, running, threadId, messages } = this.sources.get(id)!;
    return { id: `c${id}`, key, harness, title, cwd, updatedAt, running, threadId, messages };
  }

  private passes(id: number, filter: ChatFilter): boolean {
    const chat = this.sources.get(id);
    if (!chat) return false;
    if (filter.exceptThread && chat.threadId === filter.exceptThread) return false;
    if (filter.harness && chat.harness !== filter.harness) return false;
    if (filter.project && !chat.cwd.toLowerCase().includes(filter.project.toLowerCase())) return false;
    return !filter.after || chat.updatedAt >= filter.after;
  }

  list(filter: ChatFilter = {}): ChatInfo[] {
    return [...this.sources.keys()]
      .filter((id) => this.passes(id, filter))
      .map((id) => this.info(id))
      .sort((a, b) => Number(b.running) - Number(a.running) || b.updatedAt - a.updatedAt);
  }

  read(id: string): { info: ChatInfo; messages: ChatMessage[] } | null {
    const number = Number(id.replace(/^c/, ''));
    const source = this.sources.get(number);
    return source ? { info: this.info(number), messages: source.load() } : null;
  }

  /** `near` is the folder of the chat that asks: its own project is more likely meant. */
  search(query: string, filter: ChatFilter = {}, options: { limit?: number; near?: string } = {}): SearchHit[] {
    const terms = parseQuery(query);
    if (terms.length === 0) return [];
    const found = terms.map((term) => this.match(term).filter((m) => this.passes(m.chat, filter)));

    // A term that is in every chat says little.
    const worth = found.map((matches) => Math.log(1 + this.sources.size / (1 + new Set(matches.map((m) => m.chat)).size)) + 0.1);
    const chats = new Map<number, { terms: Map<number, number>; docs: Map<number, { match: Match; score: number }> }>();
    found.forEach((matches, term) => {
      for (const match of matches) {
        let chat = chats.get(match.chat);
        if (!chat) chats.set(match.chat, (chat = { terms: new Map(), docs: new Map() }));
        const score = worth[term] * match.weight * ROLE_WEIGHT[match.role];
        chat.terms.set(term, Math.max(chat.terms.get(term) ?? 0, score));
        const doc = chat.docs.get(match.doc);
        chat.docs.set(match.doc, { match, score: (doc?.score ?? 0) + score });
      }
    });

    return [...chats]
      .map(([id, chat]) => {
        const { updatedAt, cwd } = this.sources.get(id)!;
        const everywhere = [...chat.terms.values()].reduce((a, b) => a + b, 0);
        const together = Math.max(...[...chat.docs.values()].map((d) => d.score));
        const age = Math.max(0, Date.now() - updatedAt) / DAY;
        const score =
          (everywhere + together) *
          (chat.terms.size / terms.length) *
          (0.75 + 0.25 * Math.exp(-age / 45)) *
          (options.near && cwd === options.near ? 1.15 : 1);
        return { id, chat, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, options.limit ?? 5)
      .map(({ id, chat }) => ({
        ...this.info(id),
        excerpts: [...chat.docs.values()]
          .filter((d) => d.match.role !== 'title')
          .sort((a, b) => b.score - a.score)
          // One excerpt per message: they are read by message anyway.
          .filter((d, i, all) => all.findIndex((o) => o.match.message === d.match.message) === i)
          .slice(0, 3)
          .map(({ match }) => ({
            message: match.message,
            role: match.role,
            text: excerpt(this.textOf(match.doc), terms),
          })),
      }));
  }

  private textOf(doc: number): string {
    return (this.db.query('select text from words where rowid = ?').get(doc) as { text: string }).text;
  }

  private match(term: string): Match[] {
    const best = new Map<number, Match>();
    const run = (table: 'words' | 'parts', expression: string, weight: number) => {
      const rows = this.db
        .query(
          `select d.id as doc, d.chat, d.message, d.role from ${table} join docs d on d.id = ${table}.rowid where ${table} match ? limit 4000`,
        )
        .all(expression) as Array<Omit<Match, 'weight'>>;
      for (const row of rows) if (!best.has(row.doc)) best.set(row.doc, { ...row, weight });
    };
    const quote = (text: string) => `"${text.replaceAll('"', '""')}"`;
    // From exact to loose; a document keeps its first, best match.
    run('words', `text : ${quote(term)}`, TIERS.word);
    const stem = term.split(/\s+/).map(stemRussian).join(' ');
    run('words', `stems : ${quote(stem)}`, TIERS.stem);
    if (stem.length >= 4) run('words', `stems : ${quote(stem)} *`, TIERS.start);
    // Inside names such as AcpSessionManager.
    if (term.length >= 4) this.substring(term, run, quote);
    return [...best.values()];
  }

  private substring(term: string, run: (t: 'parts', e: string, w: number) => void, quote: (t: string) => string): void {
    // Without positions the index only knows that all three-letter pieces are there. Good enough here.
    const letters = [...term.toLowerCase()];
    const pieces = letters.slice(0, -2).map((_, i) => quote(letters.slice(i, i + 3).join('')));
    run('parts', pieces.join(' AND '), TIERS.part);
  }
}

/** Words of a query without the ones that carry no meaning. Text in quotes stays together. */
export function parseQuery(query: string): string[] {
  const clean = query.replaceAll('ё', 'е').replaceAll('Ё', 'Е');
  const phrases = [...clean.matchAll(/["«“]([^"»”]+)["»”]/g)].map((m) => m[1].trim());
  const words = clean.replace(/["«“][^"»”]+["»”]/g, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}._/-]*/gu) ?? [];
  const all = [...new Set([...phrases, ...words.map((w) => w.replace(/[._/-]+$/, ''))])].filter((t) => /[\p{L}\p{N}]/u.test(t));
  const meaningful = all.filter((t) => !STOP_WORDS.has(t.toLowerCase()));
  return (meaningful.length > 0 ? meaningful : all).slice(0, 12);
}

const EXCERPT = 240;

/** The part of the text with most of the terms in it. */
export function excerpt(text: string, terms: string[]): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (flat.length <= EXCERPT) return flat;
  const lower = flat.toLowerCase();
  const needles = terms.map((t) => (/^[а-я]+$/i.test(t) ? stemRussian(t) : t.toLowerCase()));
  const places = needles.flatMap((needle) => {
    const at: number[] = [];
    for (let i = lower.indexOf(needle); i !== -1 && at.length < 50; i = lower.indexOf(needle, i + 1)) at.push(i);
    return at;
  });
  let best = { start: 0, count: -1 };
  for (const place of places.length ? places : [0]) {
    const start = Math.max(0, place - 60);
    const part = lower.slice(start, start + EXCERPT);
    const count = needles.filter((n) => part.includes(n)).length;
    if (count > best.count) best = { start, count };
  }
  // Not in the middle of a word.
  const start = best.start === 0 ? 0 : flat.indexOf(' ', best.start) + 1;
  const end = Math.min(flat.length, start + EXCERPT);
  return `${start > 0 ? '… ' : ''}${flat.slice(start, end).trim()}${end < flat.length ? ' …' : ''}`;
}

/** A tool call in one line: what was read, changed or run. */
export function describeAction(part: { toolName: string; title?: string; args: Record<string, unknown> }): string {
  const { args } = part;
  const subject = ['file_path', 'path', 'filePath', 'command', 'cmd', 'pattern', 'query', 'url', 'description']
    .map((name) => args?.[name])
    .find((v) => (typeof v === 'string' && v.trim()) || Array.isArray(v));
  const text = Array.isArray(subject) ? subject.join(' ') : ((subject as string | undefined) ?? part.title ?? '');
  const line = text.replace(/\s+/g, ' ').trim().slice(0, 300);
  return line && line !== part.toolName ? `${part.toolName}: ${line}` : part.toolName;
}
