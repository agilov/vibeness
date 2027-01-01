import { isUtf8 } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { cell, type Cell } from '../kernel/cell.ts';
import type { AgentCommand, AgentLine, Agents } from '../program/agents.ts';
import { check, journalOf, Turns, type BroughtChat } from './bring.ts';
import { answerAsk, cancel, fillIn, nextStep, readLine, type Judgement } from './acp.ts';
import { beginningOf, CHIP, EMPTY, ENDED_WITH_US, FORMAT, formatOf, isActive, NEWEST, replay, statusOf, summaryOf, type Chat, type ChatEvent, type ChatSummary, type Chip, type JournalLine, type Origin, type Rpc, wordsOf } from './chat.ts';

interface Live {
  chat: Chat;
  lines: JournalLine[];
  file: string;
  followers: Set<(line: JournalLine) => void>;
  unfollow: (() => void) | null;
  /** Why the journal cannot be read to its end. What could be read is shown, and the file stays as it is. */
  broken: string | null;
  /** Runs out when the agent is silent before it has a session. */
  patience: { step: string; timer: ReturnType<typeof setTimeout> } | null;
  /** The user has removed it. What still arrives is for nobody. */
  removed?: true;
  /** Its feature is being asked how the agent is started. Whoever takes this away has settled what becomes of the messages. */
  starting?: object;
}

export interface NewChat {
  profile: string;
  folder: string;
  /** Where its agent works, too. */
  folders?: string[];
  title: string;
  agent?: string;
  wants?: Record<string, string>;
  from?: Origin;
  /** Of its agent, see `logins.ts`. */
  loginId?: string;
  /** The agent of this chat has something to ask, and this is where another one answers. */
  guestOf?: string;
  /** The call that has asked for it. */
  call?: string;
}

/** A chip on its way in: a picture or a text comes with what is in it. */
export type NewChip = NewFile | Exclude<Chip, { kind: 'file' }>;
export interface NewFile {
  kind: 'file';
  name: string;
  type: string;
  /** Base64. */
  data: string;
}
/** What agents can look at, and a window can show without running anything. */
const PICTURES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MOST_BYTES = 10 * 1024 * 1024;
/** Beyond that, the agent better reads the file itself. */
const MOST_TEXT = 512 * 1024;
/** Such as a PDF. The agent gets the way to it. */
const MOST_OTHER = 15 * 1024 * 1024;

export interface ChatsOptions {
  folder: string;
  agents: Agents;
  /** Throws when there is no such agent, or when it cannot be limited as this chat needs it. */
  command(chat: Chat): Promise<{ command: AgentCommand; mode?: string }>;
  session(chat: Chat, run: string): { mcpServers: unknown[]; _meta?: object };
  /** What becomes of a tool that the agent asks for. */
  judge(chat: Chat, toolCall: Record<string, any>): Judgement;
  startWithinMs: number;
  /** An agent has said what can be chosen. */
  offered(chat: Chat): void;
  /** It is on its way to another core, and nothing may be written in it. */
  isLeaving(chat: string): boolean;
}

/** A chat at rest: what the list shows of it, as long as nobody has touched its journal. */
interface AtRest {
  size: number;
  mtime: number;
  summary: ChatSummary;
}
/** Of the list of chats at rest. Another number, and all journals are read once. */
const INDEX = 5;
/** So long the core may be busy with one thing. */
const SLICE_MS = 12;
/** So long after nobody looks at a chat, only its line in the list stays. */
const REST_AFTER_MS = 5 * 60_000;

/** So long the journal of a removed chat stays, for whoever has removed the wrong one. */
const REMOVED_FOR_MS = 30 * 24 * 60 * 60_000;

/** The end of a name, with its kind. Disks count bytes, and not letters. */
function lastBytes(name: string, most: number): string {
  const letters = [...name];
  while (Buffer.byteLength(letters.join('')) > most) letters.shift();
  return letters.join('');
}

/** The chats. Everything goes through `append`: first the journal, then the deed. */
export class Chats {
  private readonly live = new Map<string, Live>();
  private readonly resting = new Map<string, AtRest>();
  private readonly usedAt = new Map<string, number>();
  private timer: ReturnType<typeof setInterval> | undefined;
  readonly summaries: Cell<ChatSummary[]> = cell<ChatSummary[]>([]);

  constructor(private readonly options: ChatsOptions) {}

  /** Not before the core before is gone: until then it writes, and what we had read would be old. */
  open(): void {
    const { folder } = this.options;
    mkdirSync(folder, { recursive: true });
    const known = this.readIndex();
    for (const name of readdirSync(folder)) {
      // The core has ended while it was being written.
      if (name.endsWith('.jsonl.part')) rmSync(path.join(folder, name), { force: true });
      if (!name.endsWith('.jsonl')) continue;
      const file = path.join(folder, name);
      const id = path.basename(name, '.jsonl');
      const { size, mtimeMs } = statSync(file);
      if (known[id]?.size === size && known[id].mtime === mtimeMs) this.resting.set(id, known[id]);
      else this.load(file);
    }
    this.summarize();
    this.forgetRemoved();
    this.timer = setInterval(() => {
      this.rest();
      if (Date.now() - this.forgotAt > 24 * 60 * 60_000) this.forgetRemoved();
    }, REST_AFTER_MS / 5);
    this.timer.unref?.();
  }

  private get index(): string {
    return path.join(this.options.folder, 'index.json');
  }

  /** Nothing is lost without it. */
  private readIndex(): Record<string, AtRest> {
    try {
      const { v, chats } = JSON.parse(readFileSync(this.index, 'utf8'));
      return v === INDEX ? chats : {};
    } catch {
      return {};
    }
  }

  /** Only to be faster the next time, so whatever goes wrong here does not matter: an old list is noticed. */
  private writeIndex(): void {
    try {
      const atRest = [...this.live].flatMap(([id, live]) => (this.canRest(live) ? [[id, this.atRest(live)] as const] : []));
      writeFileSync(`${this.index}.tmp`, JSON.stringify({ v: INDEX, chats: Object.fromEntries([...this.resting, ...atRest]) }));
      renameSync(`${this.index}.tmp`, this.index);
    } catch {
      // Every journal that has changed since is read.
    }
  }

  private canRest = ({ chat, broken, followers }: Live) => broken === null && !chat.run && chat.waiting.length === 0 && followers.size === 0;

  private atRest({ chat, file }: Live): AtRest {
    const { size, mtimeMs } = statSync(file);
    return { size, mtime: mtimeMs, summary: summaryOf(chat) };
  }

  /** Lets go of chats that nobody has looked at for a while. They are read again when somebody does. */
  rest(after = REST_AFTER_MS): void {
    for (const [id, live] of this.live) {
      if (!this.canRest(live) || Date.now() - (this.usedAt.get(id) ?? 0) < after) continue;
      this.resting.set(id, this.atRest(live));
      this.live.delete(id);
      this.usedAt.delete(id);
    }
    this.writeIndex();
  }

  /** How many chats are in memory. */
  get awake(): number {
    return this.live.size;
  }

  private load(file: string): void {
    const id = path.basename(file, '.jsonl');
    const live: Live = { chat: { ...EMPTY, id, title: 'Damaged chat' }, lines: [], file, followers: new Set(), unfollow: null, broken: null, patience: null };
    try {
      const text = readFileSync(file, 'utf8');
      // A line without an end was cut off by a crash. What it told of has not been done yet.
      const whole = text.slice(0, text.lastIndexOf('\n') + 1);
      if (whole === '') return;
      whole.slice(0, -1).split('\n').forEach((line, i) => this.take(live, line, i + 1));
      if (whole.length < text.length) truncateSync(file, Buffer.byteLength(whole));
    } catch (error) {
      live.broken = messageOf(error);
    }
    this.live.set(id, live);
  }

  private take(live: Live, text: string, n: number): void {
    let line: JournalLine;
    try {
      line = JSON.parse(text) as JournalLine;
      if (line.n !== n || !Array.isArray(line.events)) throw new Error('not a line of a journal');
      if ((line.v ?? 0) <= NEWEST) live.chat = replay(live.chat, line);
      if (live.chat.id !== path.basename(live.file, '.jsonl')) throw new Error('of another chat');
    } catch (error) {
      throw new Error(`The journal is damaged in line ${n}: ${messageOf(error)}`);
    }
    if ((line.v ?? 0) > NEWEST) throw new Error('A newer Vibeness has written this chat');
    live.lines.push(line);
  }

  /** Takes over what the core before has left. */
  async resume(): Promise<void> {
    this.isReady = true;
    for (const live of this.live.values()) {
      // An agent of a chat that a newer core has written waits for that core.
      if (live.broken !== null) continue;
      try {
        await this.resumeOne(live);
      } catch (error) {
        live.broken = `It could not go on: ${messageOf(error)}`;
        this.summarize();
      }
    }
  }

  private async resumeOne(live: Live): Promise<void> {
    const { run } = live.chat;
    if (run && !(await this.options.agents.has(run.id)))
      this.append(live, [{ type: 'gone', reason: ENDED_WITH_US, again: true }]);
    else if (run) {
      // Whether the last messages have arrived is unknown; those that have are not written again.
      const from = live.lines.findLastIndex((l) => l.events.some((e) => e.type === 'start'));
      let nth = 0;
      for (const event of live.lines.slice(from).flatMap((l) => l.events))
        if (event.type === 'out') await this.options.agents.write(run.id, ++nth, this.filled(live, event.line));
      await this.follow(live);
      this.wait(live);
    }
    const going = this.drive(live);
    // A feature may take long to say how its agent is started, and nobody waits for that: the window comes first.
    if (live.starting) void going.catch((error) => console.error('An agent could not be started:', error));
    else await going;
  }

  /** The processes that work for a chat. */
  get runs(): string[] {
    return [...this.live.values()].flatMap((l) => l.chat.run?.id ?? []);
  }

  /** Lets go of the agents without stopping them. */
  release(): void {
    // From here on, the journals belong to the next core.
    this.isClosed = true;
    clearInterval(this.timer);
    clearTimeout(this.soon);
    this.writeIndex();
    for (const live of this.live.values()) {
      live.unfollow?.();
      live.unfollow = null;
      clearTimeout(live.patience?.timer);
    }
  }

  private find(id: string): Live {
    if (this.resting.has(id)) {
      this.load(path.join(this.options.folder, `${id}.jsonl`));
      this.resting.delete(id);
    }
    const live = this.live.get(id);
    if (!live) throw new Error('There is no such chat');
    this.usedAt.set(id, Date.now());
    return live;
  }

  private writable(id: string): Live {
    const live = this.find(id);
    if (live.broken !== null) throw new Error(`This chat cannot be read. ${live.broken}`);
    if (this.options.isLeaving(id)) throw new Error('This chat is being moved. Keep it here to go on with it');
    return live;
  }

  get(id: string): Chat {
    return this.find(id).chat;
  }

  has(id: string): boolean {
    return this.live.has(id) || this.resting.has(id);
  }

  /** The chat that an agent process works for. */
  byRun(run: string): Chat | null {
    return [...this.live.values()].find((l) => l.chat.run?.id === run)?.chat ?? null;
  }

  journal(id: string, after: number, on: (line: JournalLine) => void): () => void {
    const live = this.find(id);
    for (const line of live.lines) if (line.n > after) on(line);
    live.followers.add(on);
    return () => void live.followers.delete(on);
  }

  create({ profile, folder, folders = [], title, agent, wants = {}, from, loginId, guestOf, call }: NewChat): string {
    // The same call makes the same chat.
    const id = call ? `c-${call.slice(0, 32)}` : randomUUID();
    if (this.has(id)) return id;
    const live: Live = { chat: EMPTY, lines: [], file: path.join(this.options.folder, `${id}.jsonl`), followers: new Set(), unfollow: null, broken: null, patience: null };
    this.live.set(id, live);
    this.append(live, [{ type: 'created', id, folder, title, agent, profile, from, loginId, ...(guestOf && { aside: guestOf, guest: true }) }, ...(folders.length > 0 ? [{ type: 'folders' as const, folders }] : []), ...Object.entries(wants).map(([option, value]): ChatEvent => ({ type: 'want', option, value }))]);
    return id;
  }

  /**
   * Another chat that goes on from here, or from the end of this answer. At the end of the conversation the agent goes on in a copy of it,
   * and knows everything; anywhere before, it is told the end of what was said. `aside`: only a question beside this one.
   */
  async fork(id: string, { message, aside }: { message?: string; aside?: boolean } = {}, call: string = randomUUID()): Promise<string> {
    const { chat } = this.writable(id);
    const said = chat.messages.filter((m) => !chat.waiting.includes(m.id));
    const at = message === undefined ? said.length - 1 : said.findIndex((m) => m.id === message);
    if (at === -1 && message !== undefined) throw new Error('This message is not there any more');
    const turns = new Turns();
    for (const m of said.slice(0, at + 1)) {
      if (m.role === 'user') {
        turns.user(m.at, m.parts.map((p) => (p.type === 'text' ? p.text : '')).join(''), (m.chips ?? []).map((chip) => this.asNew(id, chip)));
        continue;
      }
      const turn = turns.answer(m.at);
      // Subagents stay with the chat that has started them.
      turn.parts.push(...m.parts.map((p) => (p.type === 'tool' ? { ...p, subagent: undefined } : p)));
      turn.plan = m.plan;
      turn.error = m.error;
      turn.doneAt = m.doneAt ?? m.at;
    }
    const isWhole = at === said.length - 1 && chat.session !== null;
    const { profile, folder, agent, login, loginId, from } = chat;
    const made = await this.bring({
      profile, folder, key: `fork ${call}`, title: aside ? `Beside ${chat.title}` : `${chat.title.replace(/ \(fork\)$/, '')} (fork)`, at: Date.now(),
      agent: agent ?? undefined, login: login ?? undefined, loginId: loginId ?? undefined, from: from ?? undefined, wants: chat.wants, turns: turns.all,
      ...(aside && { aside: id }), ...(isWhole && { session: chat.session!, copy: true }),
    });
    if (chat.folders.length > 0 && this.get(made).folders.length === 0) this.append(this.writable(made), [{ type: 'folders', folders: chat.folders }]);
    // Somebody is waiting for this one.
    this.settle();
    return made;
  }

  /** A file that was sent, as one that is sent anew. */
  private asNew(chat: string, chip: Chip): NewChip {
    if (chip.kind !== 'file') return chip;
    try {
      return { kind: 'file', name: chip.name, type: chip.type, data: readFileSync(this.fileAt(chat, chip.id)).toString('base64') };
    } catch {
      return { kind: 'note', name: chip.name, text: 'This file is not there any more' };
    }
  }

  /** Ends the agent, whose own memory goes further than the conversation does now. */
  private async anew(id: string, event: Extract<ChatEvent, { type: 'back' | 'forth' }>): Promise<void> {
    const live = this.writable(id);
    if (['working', 'asks'].includes(statusOf(live.chat))) throw new Error('The agent is at work. Stop it first');
    if (event.type === 'back' && !live.chat.messages.some((m) => m.id === event.to && m.role === 'user')) throw new Error('This message is not there any more');
    if (event.type === 'forth' && !live.chat.before) throw new Error('Something was said since, so this cannot be undone');
    if (live.starting) this.giveUp(live, 'It begins anew');
    const run = live.chat.run?.id;
    this.append(live, [...(run ? [{ type: 'gone' as const, reason: 'It begins anew' }] : []), event]);
    live.unfollow?.();
    live.unfollow = null;
    if (run) await this.options.agents.stop(run);
  }
  /** The conversation goes on from before this message. */
  back = (id: string, message: string): Promise<void> => this.anew(id, { type: 'back', to: message });
  forth = (id: string): Promise<void> => this.anew(id, { type: 'forth' });

  /** Where the agent works, too. It hears of that when its session is opened, so it begins its process again with the next message. */
  async work(id: string, folders: string[]): Promise<void> {
    const live = this.writable(id);
    if (['working', 'asks'].includes(statusOf(live.chat))) throw new Error('The agent is at work. Stop it first');
    if (live.starting) this.giveUp(live, 'It works in other folders now');
    const run = live.chat.run?.id;
    this.append(live, [...(run ? [{ type: 'gone' as const, reason: 'It works in other folders now' }] : []), { type: 'folders', folders }]);
    live.unfollow?.();
    live.unfollow = null;
    if (run) await this.options.agents.stop(run);
  }

  /** A question on the side becomes a chat of its own. */
  async own(id: string): Promise<void> {
    const live = this.writable(id);
    if (live.chat.aside === null) return;
    if (['working', 'asks'].includes(statusOf(live.chat))) throw new Error('The agent is at work. Stop it first');
    const first = live.chat.messages.findLast((m) => m.role === 'user');
    this.append(live, [{ type: 'own' }, ...(first ? [{ type: 'renamed' as const, title: beginningOf(wordsOf(first)) || live.chat.title }] : [])]);
    // The process it has may do less than one of a chat.
    await this.leave(id);
  }

  async archive(id: string, on: boolean): Promise<void> {
    const live = this.writable(id);
    if (on && ['working', 'asks'].includes(statusOf(live.chat))) throw new Error('The agent is at work. Stop it first');
    // First that: a message that comes while the agent ends brings it back.
    if (live.chat.isArchived !== on) this.append(live, [{ type: 'archived', on }]);
    if (on) await this.leave(id);
  }

  private readonly coming = new Map<string, Promise<string>>();

  /**
   * Writes the journal of a chat that was held elsewhere. It is there as a whole or not at all, and at rest like any chat nobody
   * looks at. A long one takes many small steps, and the others go on in between.
   */
  bring(chat: BroughtChat): Promise<string> {
    const id = `b-${createHash('sha256').update(`${chat.profile} ${chat.key}`).digest('hex').slice(0, 32)}`;
    let coming = this.coming.get(id);
    if (!coming) this.coming.set(id, (coming = this.write(id, chat).finally(() => this.coming.delete(id))));
    return coming;
  }

  private async write(id: string, chat: BroughtChat): Promise<string> {
    if (this.has(id)) return id;
    check(chat, path.isAbsolute);
    const file = path.join(this.options.folder, `${id}.jsonl`);
    if (existsSync(`${file}.removed`)) throw new Error('This chat was removed here');
    const part = `${file}.part`;
    // A file that cannot be shown here is no reason to do without the chat.
    const keep = (chip: NewChip): Chip => {
      if (chip.kind !== 'file') return chip;
      try {
        return this.keepFile(id, chip);
      } catch (error) {
        return { kind: 'note', name: String(chip.name).slice(0, 200), text: messageOf(error) };
      }
    };
    let written = EMPTY;
    let text = '';
    let since = performance.now();
    writeFileSync(part, '');
    for (const line of journalOf(chat, id, keep, FORMAT)) {
      // As it is read later, so what cannot be read is not written.
      written = replay(written, line);
      text += `${JSON.stringify(line)}\n`;
      if (performance.now() - since < SLICE_MS) continue;
      appendFileSync(part, text);
      text = '';
      await new Promise((r) => setImmediate(r));
      // From here on, the folder belongs to the next core.
      if (this.isClosed) throw new Error('Vibeness was changed in the meantime');
      since = performance.now();
    }
    appendFileSync(part, text);
    renameSync(part, file);
    const { size, mtimeMs } = statSync(file);
    this.resting.set(id, { size, mtime: mtimeMs, summary: summaryOf(written) });
    this.summarizeSoon();
    return id;
  }

  private soon: ReturnType<typeof setTimeout> | undefined;

  /** Hundreds may come at once, and the whole list goes to every window. */
  private summarizeSoon(): void {
    this.soon ??= setTimeout(() => this.settle(), 150);
  }

  /** Now all that have come are in the list. */
  settle(): void {
    if (this.soon === undefined || this.isClosed) return;
    clearTimeout(this.soon);
    this.soon = undefined;
    this.summarize();
  }

  send(id: string, text: string, context: Array<{ feature: string; text: string }> = [], chips: NewChip[] = [], call?: string): string {
    // It would not be written down, and whoever has sent it would never know.
    if (this.isClosed) throw new Error('Vibeness is changing its core. Send it again.');
    const live = this.writable(id);
    // Asked a second time, after a core that could not answer any more.
    const known = call && live.lines.flatMap((l) => l.events).find((e) => e.type === 'user' && e.call === call);
    if (known) return (known as { id: string }).id;
    const kept = chips.map((chip): Chip => (chip.kind === 'file' ? this.keepFile(id, chip) : chip));
    // As many places as chips: those without one come first.
    const places = text.split(CHIP).length - 1;
    const whole = places > kept.length ? text.replaceAll(CHIP, '') : CHIP.repeat(kept.length - places) + text;
    const message = randomUUID();
    this.append(live, [{ type: 'user', id: message, text: whole, context, ...(kept.length > 0 && places <= kept.length && { chips: kept }), ...(call && { call }) }]);
    void this.drive(live);
    return message;
  }

  private fileAt = (chat: string, id: string) => path.join(this.options.folder, 'files', chat, id);

  private namedAt = (chat: string, id: string, name: string) => `${this.fileAt(chat, id)}-${lastBytes(name.replace(/[^\p{L}\p{N}._-]+/gu, '-'), 160)}`;

  /** Beside the journal: in it, every picture would be read at every start. */
  private keepFile(chat: string, { name, type, data }: NewFile): Chip {
    const isPicture = PICTURES.includes(type);
    const isText = type === 'text/plain';
    const bytes = Buffer.from(String(data), 'base64');
    if (bytes.length === 0 || bytes.length > (isPicture ? MOST_BYTES : isText ? MOST_TEXT : MOST_OTHER)) throw new Error(`${name} is empty or larger than ${isPicture ? '10 MB' : isText ? '512 kB' : '15 MB'}`);
    if (isText && !isUtf8(bytes)) throw new Error(`${name} is not a text`);
    const id = createHash('sha256').update(bytes).digest('hex').slice(0, 32);
    const file = this.fileAt(chat, id);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    // What the agent cannot be handed, it reads by itself, and tells what it is by the end of its name.
    if (!isPicture && !isText) writeFileSync(this.namedAt(chat, id, String(name).slice(0, 200)), bytes);
    return { kind: 'file', id, name: String(name).slice(0, 200), type: isPicture || isText ? type : 'application/octet-stream' };
  }

  /** Only what was sent in this chat, as what it was sent. */
  file(chat: string, id: string): { type: string; bytes: Buffer } | null {
    const found = this.get(chat).messages.flatMap((m) => m.chips ?? []).find((c) => c.kind === 'file' && c.id === id);
    // The journal may come from elsewhere, and names a file that lies beside it, and no other.
    if (!/^[0-9a-f]{32}$/.test(id)) return null;
    const file = this.fileAt(chat, id);
    return found?.kind === 'file' && existsSync(file) ? { type: found.type, bytes: readFileSync(file) } : null;
  }

  private filled = (live: Live, line: string) => fillIn(line, (id) => readFileSync(this.fileAt(live.chat.id, id)), (id) => {
    const chip = live.chat.messages.flatMap((m) => m.chips ?? []).find((c) => c.kind === 'file' && c.id === id);
    return pathToFileURL(this.namedAt(live.chat.id, id, chip?.kind === 'file' ? chip.name : '')).href;
  });

  configure(id: string, option: string, value: string): void {
    const live = this.writable(id);
    this.append(live, [{ type: 'want', option, value }]);
    // Without a process it waits for the next one.
    if (live.chat.run) void this.drive(live);
  }

  /** Somebody else goes on. The new one is told the end of what was said, as after a session that was lost. */
  async changeAgent(id: string, agent: string, loginId?: string): Promise<void> {
    const live = this.writable(id);
    if (['working', 'asks'].includes(statusOf(live.chat))) throw new Error('The agent is at work. Stop it first');
    if (live.chat.agent === agent) return;
    if (live.starting) this.giveUp(live, 'Another agent goes on');
    const run = live.chat.run?.id;
    // All in one: a message that comes while the process ends must never start the one before, nor give it the limits of the next.
    this.append(live, [...(run ? [{ type: 'gone' as const, reason: 'Another agent goes on' }] : []), { type: 'agent', agent, loginId }]);
    live.unfollow?.();
    live.unfollow = null;
    if (run) await this.options.agents.stop(run);
  }

  /** Takes back a message that waits. False when the agent has it already. */
  takeBack(id: string, message: string): boolean {
    const live = this.writable(id);
    if (!live.chat.waiting.includes(message)) return false;
    this.append(live, [{ type: 'taken', user: message }]);
    return true;
  }

  /** The agent leaves what it does for this message. */
  sendNow(id: string, message: string): void {
    const live = this.writable(id);
    if (!live.chat.waiting.includes(message)) return;
    this.append(live, [{ type: 'first', user: message }]);
    if (live.chat.run?.working) this.stop(id);
  }

  rename(id: string, title: string): void {
    this.append(this.writable(id), [{ type: 'renamed', title }]);
  }

  answer(id: string, rpc: Rpc, option: string | null): void {
    const live = this.writable(id);
    if (!live.chat.asks.some((a) => a.rpc === rpc)) return;
    this.perform(live, [answerAsk(rpc, option)]);
  }

  stop(id: string): void {
    const live = this.writable(id);
    const { run } = live.chat;
    if (live.starting) return this.giveUp(live, 'Stopped');
    if (run && (!run.session || (!run.working && live.chat.waiting.length > 0))) return void this.end(live, 'Stopped');
    if (!run?.working) return;
    this.perform(live, [...live.chat.asks.map((a) => answerAsk(a.rpc, null)), cancel(live.chat)]);
  }

  /** Ends the process of an agent that has nothing to do, and waits until it is gone. */
  async leave(id: string): Promise<void> {
    const live = this.find(id);
    if (live.starting) this.giveUp(live, 'The agent was not needed any more');
    if (!live.chat.run) return;
    // Nothing is written to a journal that cannot be read.
    if (live.broken !== null) return this.options.agents.stop(live.chat.run.id);
    await this.end(live, 'The agent was not needed any more');
  }

  /** Room for one more agent of a page: the one that has been idle the longest ends, and its chat goes on when it is needed. */
  async makeRoom(id: string, most: number): Promise<boolean> {
    const others = [...this.live.values()].filter((l) => (l.chat.run || l.starting) && l.chat.from && l.chat.id !== id);
    if (others.length < most) return true;
    const [idle] = others.filter((l) => statusOf(l.chat) !== 'working' && l.chat.asks.length === 0 && !l.chat.subagents.some(isActive)).sort((a, b) => a.chat.at - b.chat.at);
    if (!idle) return false;
    await this.leave(idle.chat.id);
    return true;
  }

  /** Nobody needs the agent any more that is about to be started. In the journal at once: the core may change in the meantime. */
  private giveUp(live: Live, reason: string): void {
    delete live.starting;
    this.append(live, [{ type: 'start', run: randomUUID() }, { type: 'gone', reason }]);
  }

  /** The agent does not get as far as to be asked. */
  private end(live: Live, reason: string, fails?: true): Promise<void> {
    const { id } = live.chat.run!;
    this.append(live, [{ type: 'gone', reason, ...(fails && { fails }) }]);
    live.unfollow?.();
    live.unfollow = null;
    return this.options.agents.stop(id);
  }

  /** Every step of the start has its own time, and every sign of life begins it again. */
  private wait(live: Live, again = false): void {
    const { run } = live.chat;
    // Until it has a session, and while a choice is being told to it, everything waits.
    const step = run && (!run.session || run.setting) ? `${run.id} ${run.sent}` : null;
    if (!again && step === (live.patience?.step ?? null)) return;
    clearTimeout(live.patience?.timer);
    const ms = this.options.startWithinMs;
    live.patience = step === null ? null : { step, timer: setTimeout(() => void this.end(live, run!.session ? `The agent did not answer for ${ms / 1000} s` : `The agent did not start: it said nothing for ${ms / 1000} s`), ms) };
  }

  private forgotAt = 0;
  /** What was removed long ago goes from the disk, with what was sent along in it. */
  forgetRemoved(now = Date.now()): void {
    this.forgotAt = now;
    const { folder } = this.options;
    for (const name of readdirSync(folder)) {
      if (!name.endsWith('.jsonl.removed')) continue;
      const id = name.slice(0, -'.jsonl.removed'.length);
      try {
        // Another name changes only the time of the entry, and not that of what is in the file.
        const { mtimeMs, ctimeMs } = statSync(path.join(folder, name));
        if (now - Math.max(mtimeMs, ctimeMs) < REMOVED_FOR_MS) continue;
        // One of this name may have come back from another computer.
        if (!this.has(id)) rmSync(path.join(folder, 'files', id), { recursive: true, force: true });
        rmSync(path.join(folder, name), { force: true });
      } catch (error) {
        console.error(`The chat ${id}, which was removed, stays on the disk:`, error);
      }
    }
  }

  /** The journal stays on the disk under another name, for 30 days. */
  async remove(id: string): Promise<void> {
    const live = this.find(id);
    live.removed = true;
    live.unfollow?.();
    clearTimeout(live.patience?.timer);
    this.live.delete(id);
    if (existsSync(live.file)) renameSync(live.file, `${live.file}.removed`);
    // Nobody would find them any more.
    for (const { id: beside, aside } of this.summaries.get()) if (aside === id && this.has(beside)) await this.remove(beside);
    this.summarize();
    if (live.chat.run) await this.options.agents.stop(live.chat.run.id);
  }

  /** Another core has it now. What becomes of the journal is not our matter. */
  letGo(id: string): void {
    const live = this.live.get(id);
    if (live) {
      live.removed = true;
      live.unfollow?.();
      clearTimeout(live.patience?.timer);
    }
    this.live.delete(id);
    this.resting.delete(id);
    this.summarize();
  }

  /** Its journal has just come from another core. */
  welcome(id: string): void {
    this.load(path.join(this.options.folder, `${id}.jsonl`));
    this.summarize();
  }

  /** The owner does without the limits of a chat that a page has begun. The agent hears of it with its next process. */
  async trust(id: string): Promise<void> {
    const live = this.writable(id);
    if (!live.chat.from) return;
    if (live.chat.run?.working || live.chat.waiting.length > 0) throw new Error('The agent is at work. Wait until it is done, or stop it');
    await this.leave(id);
    this.append(live, [{ type: 'trusted' }]);
  }

  /** What a chat was that was removed, or null. */
  removed(id: string): Chat | null {
    const file = path.join(this.options.folder, `${id}.jsonl.removed`);
    if (!/^[\w-]+$/.test(id) || !existsSync(file)) return null;
    const text = readFileSync(file, 'utf8');
    try {
      return replay(EMPTY, JSON.parse(text.slice(0, text.indexOf('\n'))) as JournalLine);
    } catch {
      return null;
    }
  }

  /** Brings back a chat that was removed. Its agent has ended. */
  restore(id: string): void {
    const file = path.join(this.options.folder, `${id}.jsonl`);
    if (!/^[\w-]+$/.test(id) || this.has(id) || !existsSync(`${file}.removed`)) throw new Error('This chat cannot be brought back');
    renameSync(`${file}.removed`, file);
    this.load(file);
    const live = this.find(id);
    if (live.broken === null && live.chat.run) this.append(live, [{ type: 'gone', reason: 'The chat was removed' }]);
    else if (live.broken === null && live.chat.waiting.length > 0) this.giveUp(live, 'The chat was removed');
    this.summarize();
  }

  private append(live: Live, events: ChatEvent[], seq?: number): void {
    if (live.removed || this.isClosed) return;
    const format = live.lines.findLast((l) => l.v !== undefined)?.v;
    const line: JournalLine = { n: live.lines.length + 1, ...(format !== formatOf(events) && { v: formatOf(events) }), at: Date.now(), seq, events };
    appendFileSync(live.file, `${JSON.stringify(line)}\n`);
    const before = summaryOf(live.chat);
    live.lines.push(line);
    live.chat = replay(live.chat, line);
    if (events.some((e) => e.type === 'options' || e.type === 'commands')) this.options.offered(live.chat);
    this.wait(live);
    for (const follower of [...live.followers]) follower(line);
    if (JSON.stringify(before) !== JSON.stringify(summaryOf(live.chat))) this.summarize();
  }

  private summarize(): void {
    this.summaries.set([...[...this.resting.values()].map((r) => r.summary), ...[...this.live.values()].map((l) => summaryOf(l.chat, l.broken))].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)));
  }

  /** Writes down what is about to happen, then does it. */
  private perform(live: Live, events: ChatEvent[], seq?: number): void {
    let nth = live.chat.run?.sent ?? 0;
    this.append(live, events, seq);
    for (const event of events)
      if (event.type === 'out' && live.chat.run) void this.options.agents.write(live.chat.run.id, ++nth, this.filled(live, event.line));
  }

  /** Features may write in chats while they start. The agents of these are known only when all of them have. */
  private isReady = false;
  private isClosed = false;

  private async drive(live: Live): Promise<void> {
    while (this.isReady && !live.removed && !this.isClosed) {
      const event = nextStep(live.chat, randomUUID, (run) => this.options.session(live.chat, run));
      if (!event) return;
      if (event.type === 'gone') return this.end(live, event.reason, true);
      if (event.type !== 'start') {
        this.perform(live, [event]);
        continue;
      }
      // Whoever comes in the meantime finds that somebody is at it.
      if (live.starting) return;
      const starting = (live.starting = {});
      let found: Awaited<ReturnType<ChatsOptions['command']>> | null = null;
      let reason = '';
      try {
        found = await this.options.command(live.chat);
      } catch (error) {
        reason = messageOf(error);
      }
      // It was given up, and what was sent since has somebody else who is at it.
      if (live.starting !== starting) return;
      delete live.starting;
      // Asked again: the message may have been taken back, and the core may be another one by now.
      if (live.removed || this.isClosed || nextStep(live.chat, randomUUID, (run) => this.options.session(live.chat, run))?.type !== 'start') continue;
      if (!found) {
        this.perform(live, [event]);
        return this.end(live, reason);
      }
      this.perform(live, [{ ...event, mode: found.mode }]);
      await this.options.agents.start(event.run, found.command);
      await this.follow(live);
    }
  }

  private async follow(live: Live): Promise<void> {
    // It may have been stopped while it was being started.
    if (!live.chat.run) return;
    const { id: run, seq } = live.chat.run;
    live.unfollow?.();
    const unfollow = await this.options.agents.follow(run, seq, (line) => this.read(live, run, line));
    if (live.chat.run?.id === run) live.unfollow = unfollow;
    else unfollow();
  }

  private read(live: Live, run: string, { seq, line, gone }: AgentLine): void {
    if (live.chat.run?.id !== run || seq <= live.chat.run.seq) return;
    let events: ChatEvent[];
    try {
      events = gone !== undefined ? [{ type: 'gone', reason: gone }] : readLine(live.chat, line!, (call) => this.options.judge(live.chat, call));
    } catch (error) {
      // Whatever it is, the next line may be better. Another core would stumble over it, too.
      console.error(`A line of the agent was not understood: ${messageOf(error)}: ${line!.slice(0, 500)}`);
      events = [];
    }
    if (events.length > 0) this.perform(live, events, seq);
    this.wait(live, true);
    this.options.agents.seen(run, seq);
    if (events.some((e) => e.type === 'gone') && gone === undefined) void this.options.agents.stop(run);
    void this.drive(live);
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
