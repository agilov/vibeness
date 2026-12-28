import { Database, SQLiteError } from 'bun:sqlite';
import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { stemRussian, stemText } from './stem.ts';

/** Search in what was said in the chats of all profiles. The same as in the desktop of today. */

/** A message as far as it is searched and shown to agents. */
export interface Said {
  role: 'user' | 'assistant';
  parts: Array<{ type: 'text'; text: string } | { type: 'action'; line: string; output?: string; failed: boolean }>;
}

export interface ChatSource {
  /** The chat. */
  key: string;
  profile: string;
  agent: string;
  title: string;
  folder: string;
  at: number;
  running: boolean;
  /** Changes whenever the messages or the title do. */
  stamp: string;
  load(): Said[] | Promise<Said[]>;
}

/** `id` is short, for agents: `c12`. */
export type ChatInfo = Omit<ChatSource, 'load' | 'stamp'> & { id: string; messages: number };

export interface ChatFilter {
  profile: string;
  agent?: string;
  /** Part of the folder. */
  project?: string;
  after?: number;
  except?: string;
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

interface Piece {
  message: number;
  role: Role;
  text: string;
}

function* textsOf(title: string, messages: Said[]): Generator<Piece> {
  const piece = (message: number, role: Role, raw: string): Piece[] => {
    const text = raw.trim().replaceAll('ё', 'е').replaceAll('Ё', 'Е');
    return text ? [{ message, role, text }] : [];
  };
  yield* piece(0, 'title', title);
  for (const [i, { role, parts }] of messages.entries()) {
    const actions = new Set<string>();
    for (const part of parts) {
      if (part.type === 'text') yield* piece(i + 1, role, part.text);
      // The output of tools is left out: long, and rarely what somebody remembers.
      else actions.add(part.line);
    }
    yield* piece(i + 1, 'action', [...actions].join('\n'));
  }
}

/** So long the core may be busy with one step. */
const SLICE_MS = 12;
const remove = (file: string) => ['', '-journal', '-wal', '-shm'].forEach((suffix) => rmSync(file + suffix, { force: true }));
export const isDamage = (error: unknown): boolean => error instanceof SQLiteError && /malformed|not a database|corrupt/i.test(`${error.message} ${error.code}`);

export class ChatIndex {
  private db: Database;
  private sources = new Map<number, ChatSource & { messages: number }>();

  constructor(private readonly file: string) {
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
        remove(file);
      }
    }
  }

  /** Damage further in shows only when it is read. */
  startOver(): void {
    if (this.isClosed) return;
    this.db.close();
    remove(this.file);
    this.sources = new Map();
    this.db = this.open(this.file);
    chmodSync(this.file, 0o600);
  }

  private isClosed = false;

  close(): void {
    this.isClosed = true;
    this.db.close();
  }

  /**
   * Brings the index in line with the chats that exist now. Reads only those that changed, one after the other, so that
   * the core has time for others in between.
   */
  async update(sources: ChatSource[]): Promise<void> {
    const known = new Map((this.db.query('select id, key, stamp, messages from chats').all() as ChatRow[]).map((row) => [row.key, row]));
    const next: typeof this.sources = new Map();
    const rest = (row: ChatRow, source: ChatSource) => row.messages > 0 && next.set(row.id, { ...source, messages: row.messages });
    for (const source of sources) {
      const row = known.get(source.key);
      known.delete(source.key);
      if (row?.stamp === source.stamp) {
        rest(row, source);
        continue;
      }
      await new Promise((r) => setTimeout(r, 0));
      if (this.isClosed) return;
      try {
        const taken = await this.take(source, row);
        if (!taken) return;
        rest(taken, source);
      } catch (error) {
        if (isDamage(error)) throw error;
        // One that cannot be read is not found; the others are.
        console.error(`${source.key} is not in the search: ${error}`);
      }
    }
    for (const gone of known.values())
      this.db.transaction(() => {
        this.clear(gone.id);
        this.db.run('delete from chats where id = ?', [gone.id]);
      })();
    this.sources = next;
  }

  /** A long one in many small steps. Until the last, it has no stamp and would be read again. Null when it was closed in between. */
  private async take(source: ChatSource, before: ChatRow | undefined): Promise<ChatRow | null> {
    const messages = await source.load();
    if (this.isClosed) return null;
    const id = this.db.transaction(() => {
      const own = before?.id ?? Number(this.db.run('insert into chats (key, stamp, messages) values (?, ?, 0)', [source.key, '']).lastInsertRowid);
      this.db.run("update chats set stamp = '' where id = ?", [own]);
      this.clear(own);
      return own;
    })();
    const texts = textsOf(source.title, messages);
    for (let isDone = false; !isDone; ) {
      this.db.transaction(() => {
        for (const end = performance.now() + SLICE_MS; !isDone && performance.now() < end; ) {
          const next = texts.next();
          isDone = next.done === true;
          if (!next.done) this.put(id, next.value);
        }
        if (isDone) this.db.run('update chats set stamp = ?, messages = ? where id = ?', [source.stamp, messages.length, id]);
      })();
      if (!isDone) await new Promise((r) => setTimeout(r, 0));
      if (this.isClosed) return null;
    }
    return { id, key: source.key, stamp: source.stamp, messages: messages.length };
  }

  private clear(chat: number): void {
    this.db.run('delete from words where rowid in (select id from docs where chat = ?)', [chat]);
    this.db.run('delete from parts where rowid in (select id from docs where chat = ?)', [chat]);
    this.db.run('delete from docs where chat = ?', [chat]);
  }

  private put(chat: number, { message, role, text }: Piece): void {
    const id = Number(this.db.query('insert into docs (chat, message, role) values (?, ?, ?)').run(chat, message, role).lastInsertRowid);
    this.db.query('insert into words (rowid, text, stems) values (?, ?, ?)').run(id, text, stemText(text));
    this.db.query('insert into parts (rowid, text) values (?, ?)').run(id, text);
  }

  private info(id: number): ChatInfo {
    const { key, profile, agent, title, folder, at, running, messages } = this.sources.get(id)!;
    return { id: `c${id}`, key, profile, agent, title, folder, at, running, messages };
  }

  private passes(id: number, filter: ChatFilter): boolean {
    const chat = this.sources.get(id);
    if (chat?.profile !== filter.profile || chat.key === filter.except) return false;
    if (filter.agent && chat.agent !== filter.agent) return false;
    if (filter.project && !chat.folder.toLowerCase().includes(filter.project.toLowerCase())) return false;
    return !filter.after || chat.at >= filter.after;
  }

  list(filter: ChatFilter): ChatInfo[] {
    return [...this.sources.keys()]
      .filter((id) => this.passes(id, filter))
      .map((id) => this.info(id))
      .sort((a, b) => Number(b.running) - Number(a.running) || b.at - a.at);
  }

  async read(id: string, filter: ChatFilter): Promise<{ info: ChatInfo; messages: Said[] } | null> {
    const number = Number(id.replace(/^c/, ''));
    const source = this.sources.get(number);
    return source && this.passes(number, filter) ? { info: this.info(number), messages: await source.load() } : null;
  }

  /** `near` is the folder of the chat that asks: its own project is more likely meant. */
  search(query: string, filter: ChatFilter, options: { limit?: number; near?: string } = {}): SearchHit[] {
    const terms = parseQuery(query);
    if (terms.length === 0) return [];
    const mine = JSON.stringify([...this.sources.keys()].filter((id) => this.passes(id, filter)));
    const found = terms.map((term) => this.match(term, mine));

    // A term that is in every chat says little.
    const worth = found.map((matches) => Math.log(1 + this.sources.size / (1 + new Set(matches.map((m) => m.chat)).size)) + 0.1);
    const chats = new Map<number, { terms: Map<number, number>; docs: Map<number, { match: Match; score: number }> }>();
    found.forEach((matches, term) => {
      for (const match of matches) {
        let chat = chats.get(match.chat);
        if (!chat) chats.set(match.chat, (chat = { terms: new Map(), docs: new Map() }));
        const score = worth[term]! * match.weight * ROLE_WEIGHT[match.role];
        chat.terms.set(term, Math.max(chat.terms.get(term) ?? 0, score));
        const doc = chat.docs.get(match.doc);
        chat.docs.set(match.doc, { match, score: (doc?.score ?? 0) + score });
      }
    });

    return [...chats]
      .map(([id, chat]) => {
        const { at, folder } = this.sources.get(id)!;
        const everywhere = [...chat.terms.values()].reduce((a, b) => a + b, 0);
        const together = Math.max(...[...chat.docs.values()].map((d) => d.score));
        const age = Math.max(0, Date.now() - at) / DAY;
        const score =
          (everywhere + together) *
          (chat.terms.size / terms.length) *
          (0.75 + 0.25 * Math.exp(-age / 45)) *
          (options.near && folder === options.near ? 1.15 : 1);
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

  /** `chats`: those it may be in, as a JSON list. The newest come first, for words that are everywhere. */
  private match(term: string, chats: string): Match[] {
    const best = new Map<number, Match>();
    const run = (table: 'words' | 'parts', expression: string, weight: number) => {
      const rows = this.db
        .query(
          `select d.id as doc, d.chat, d.message, d.role from ${table} join docs d on d.id = ${table}.rowid where ${table} match ? and d.chat in (select value from json_each(?)) order by d.id desc limit 4000`,
        )
        .all(expression, chats) as Array<Omit<Match, 'weight'>>;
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
  const phrases = [...clean.matchAll(/["«“]([^"»”]+)["»”]/g)].map((m) => m[1]!.trim());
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
