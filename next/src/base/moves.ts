import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cell, type Cell } from '../kernel/cell.ts';
import type { Chat, JournalLine, Origin } from './chat.ts';
import type { Chats } from './chats.ts';

/** An offer lies in a folder that all cores of the user on this computer know. Whoever renames it has the chat. */
interface Offer {
  v: 1;
  chat: string;
  title: string;
  folder: string;
  agent: string | null;
  /** Where the agent keeps the login and the session, if its login is a folder. */
  login: string | null;
  /** For a message only. */
  profile: string;
  /** The chats of the one that offers it. */
  from: string;
}

export interface MovesOptions {
  /** Known to all cores of this user. Null: there is nobody to move a chat to. */
  folder: string | null;
  /** Of this core: which chats it offers, and under which link. */
  file: string;
  chats: Chats;
  chatsFolder: string;
  /** Why this chat has to stay, if it has to. */
  mustStay(chat: Chat): Promise<string | null>;
  loginOf(chat: Chat): string | null;
  nameOf(profile: string): string;
}

/** What the new owner makes of a chat, or why it cannot have it. */
export type Settle = (offer: { title: string; folder: string; agent: string | null; login: string | null; profile: string; from: Origin | null }) => {
  profile: string;
  from: Origin | null;
  login?: string;
};

const LINK = /^vibeness:\/\/move\/([\w-]{22})$/;
const NAME = /^[\w-]{1,100}$/;
const LOOK_EVERY_MS = 1_000;
/** So long a link says that it was used. */
const KEEP_MS = 90 * 24 * 60 * 60_000;
const GONE = 'This chat was moved already. Get a new link where it is now';

/**
 * A chat has one owner: one desktop, or the DevTools of one project. To move it, the owner offers it, and the user pastes the link
 * where it should go. From the offer on nothing is written in the chat, so the other one can copy its journal at rest, and only then
 * takes the offer. Nobody has to be running but the one that takes it: the old owner finds out later.
 */
export class Moves {
  /** The chats that are offered here. */
  readonly offered: Cell<Record<string, string>> = cell<Record<string, string>>({});
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly options: MovesOptions) {}

  private offerOf = (token: string) => path.join(this.options.folder!, `${token}.offer`);
  private takenOf = (token: string) => path.join(this.options.folder!, `${token}.taken`);
  private readonly journalOf = (folder: string, chat: string) => path.join(folder, `${chat}.jsonl`);

  /** Before the chats are read: what has come as a whole belongs to them, and what has gone does not. */
  open(): void {
    const { folder, file, chatsFolder } = this.options;
    if (!folder) return;
    try {
      this.offered.set(JSON.parse(readFileSync(file, 'utf8')));
    } catch {
      // There is none yet. A chat whose offer is forgotten is one that stays, unless somebody has it.
    }
    for (const name of existsSync(chatsFolder) ? readdirSync(chatsFolder) : []) {
      const [, chat, token] = /^([\w-]+)\.jsonl\.([\w-]{22})\.coming$/.exec(name) ?? [];
      if (!chat) continue;
      const at = path.join(chatsFolder, name);
      if (existsSync(this.takenOf(token!)) && !existsSync(this.journalOf(chatsFolder, chat))) renameSync(at, this.journalOf(chatsFolder, chat));
      else rmSync(at, { force: true });
    }
    for (const [chat, token] of Object.entries(this.offered.get())) if (existsSync(this.takenOf(token))) this.putAside(chat);
    this.prune();
    this.timer = setInterval(() => this.look(), LOOK_EVERY_MS);
    this.timer.unref?.();
  }

  close(): void {
    clearInterval(this.timer);
  }

  isOffered = (chat: string): boolean => chat in this.offered.get();

  private save(offered: Record<string, string>): void {
    writeFileSync(`${this.options.file}.tmp`, JSON.stringify(offered), { mode: 0o600 });
    renameSync(`${this.options.file}.tmp`, this.options.file);
    this.offered.set(offered);
  }
  private forget(chat: string): void {
    const { [chat]: _, ...rest } = this.offered.get();
    this.save(rest);
  }

  /** Under another name it is no chat any more, and nothing is lost. */
  private putAside(chat: string): void {
    const journal = this.journalOf(this.options.chatsFolder, chat);
    if (existsSync(journal)) renameSync(journal, `${journal}.moved`);
    this.forget(chat);
  }

  /** Somebody may have one of ours by now. */
  private look(): void {
    for (const [chat, token] of Object.entries(this.offered.get())) {
      if (!existsSync(this.takenOf(token))) continue;
      this.options.chats.letGo(chat);
      this.putAside(chat);
    }
  }

  private prune(): void {
    if (!existsSync(this.options.folder!)) return;
    for (const name of readdirSync(this.options.folder!)) {
      const file = path.join(this.options.folder!, name);
      if (name.endsWith('.taken') && Date.now() - (statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > KEEP_MS) rmSync(file, { force: true });
    }
  }

  /** Returns the link. The same one as long as it is offered. */
  async offer(id: string): Promise<string> {
    const { folder, chats, chatsFolder } = this.options;
    if (!folder) throw new Error('Chats cannot be moved from here');
    const known = this.offered.get()[id];
    if (known) return `vibeness://move/${known}`;
    const isBusy = () => {
      const { run, waiting, asks } = chats.get(id);
      return Boolean(run?.working || waiting.length > 0 || asks.length > 0);
    };
    if (isBusy()) throw new Error('The agent is at work. Wait until it is done, or stop it');
    const reason = await this.options.mustStay(chats.get(id));
    if (reason) throw new Error(reason);
    // Two agents in one session would not know of each other.
    await chats.leave(id);
    if (isBusy()) throw new Error('The agent is at work. Wait until it is done, or stop it');
    const again = this.offered.get()[id];
    if (again) return `vibeness://move/${again}`;
    const chat = chats.get(id);
    const token = randomBytes(16).toString('base64url');
    const offer: Offer = { v: 1, chat: id, title: chat.title, folder: chat.folder, agent: chat.agent, login: this.options.loginOf(chat), profile: this.options.nameOf(chat.profile), from: chatsFolder };
    // First it stands still, then others hear of it.
    this.save({ ...this.offered.get(), [id]: token });
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    writeFileSync(`${this.offerOf(token)}.tmp`, JSON.stringify(offer), { mode: 0o600 });
    renameSync(`${this.offerOf(token)}.tmp`, this.offerOf(token));
    return `vibeness://move/${token}`;
  }

  /** It stays here after all, unless somebody was faster. */
  keep(id: string): void {
    const token = this.offered.get()[id];
    if (!token) return;
    const back = `${this.offerOf(token)}.kept`;
    try {
      renameSync(this.offerOf(token), back);
    } catch {
      this.look();
      if (this.isOffered(id)) this.forget(id);
      else throw new Error('Somebody has taken this chat already');
      return;
    }
    rmSync(back, { force: true });
    this.forget(id);
  }

  /** Returns the chat, which is here now and has the name it had. */
  take(link: string, settle: Settle): string {
    const { folder, chats, chatsFolder } = this.options;
    const token = LINK.exec(link.trim())?.[1];
    if (!token) throw new Error('This is not a link to a chat');
    if (!folder) throw new Error('Chats cannot be moved to here');
    const mine = Object.entries(this.offered.get()).find(([, one]) => one === token)?.[0];
    if (mine) {
      this.keep(mine);
      return mine;
    }
    let offer: Offer;
    try {
      offer = JSON.parse(readFileSync(this.offerOf(token), 'utf8')) as Offer;
    } catch {
      throw new Error(existsSync(this.takenOf(token)) ? GONE : 'This chat is not offered any more, or it is on another computer');
    }
    const { chat, from } = offer;
    if (offer.v !== 1 || !NAME.test(chat) || !path.isAbsolute(from)) throw new Error('This chat was offered by another version of Vibeness');
    if (chats.has(chat)) throw new Error('This chat is here already');
    const lines = readFileSync(this.journalOf(from, chat), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as JournalLine);
    const [created] = lines[0]?.events ?? [];
    if (created?.type !== 'created' || created.id !== chat) throw new Error('This chat cannot be read');
    Object.assign(created, { login: undefined }, settle({ ...offer, from: created.from ?? null }));
    // What was sent to agents that are gone holds keys that open nothing any more.
    for (const { events } of lines) for (const event of events) if (event.type === 'out') event.line = '';

    const journal = this.journalOf(chatsFolder, chat);
    const coming = `${journal}.${token}.coming`;
    writeFileSync(coming, lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
    const files = path.join(from, 'files', chat);
    if (existsSync(files)) cpSync(files, path.join(chatsFolder, 'files', chat), { recursive: true });
    try {
      renameSync(this.offerOf(token), this.takenOf(token));
    } catch {
      rmSync(coming, { force: true });
      throw new Error(existsSync(this.takenOf(token)) ? GONE : 'This chat is not offered any more');
    }
    // From here on it is ours, also if we end now: see `open`.
    renameSync(coming, journal);
    chats.welcome(chat);
    return chat;
  }
}
