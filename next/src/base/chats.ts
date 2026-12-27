import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, truncateSync } from 'node:fs';
import path from 'node:path';
import { cell, type Cell } from '../kernel/cell.ts';
import type { AgentCommand, AgentLine, Agents } from '../program/agents.ts';
import { answerAsk, cancel, nextStep, readLine } from './acp.ts';
import { EMPTY, replay, statusOf, summaryOf, type Chat, type ChatEvent, type ChatSummary, type JournalLine, type Rpc } from './chat.ts';

interface Live {
  chat: Chat;
  lines: JournalLine[];
  file: string;
  followers: Set<(line: JournalLine) => void>;
  unfollow: (() => void) | null;
}

export interface ChatsOptions {
  folder: string;
  agents: Agents;
  command(chat: Chat): AgentCommand;
  mcp(run: string): unknown[];
}

/** The chats. Everything goes through `append`: first the journal, then the deed. */
export class Chats {
  private readonly live = new Map<string, Live>();
  readonly summaries: Cell<ChatSummary[]> = cell<ChatSummary[]>([]);

  constructor(private readonly options: ChatsOptions) {}

  /** Not before the core before is gone: until then it writes, and what we had read would be old. */
  open(): void {
    const { folder } = this.options;
    mkdirSync(folder, { recursive: true });
    for (const name of readdirSync(folder)) if (name.endsWith('.jsonl')) this.load(path.join(folder, name));
    this.summarize();
  }

  private load(file: string): void {
    const text = readFileSync(file, 'utf8');
    // A line without an end was cut off by a crash. What it told of has not been done yet.
    const whole = text.slice(0, text.lastIndexOf('\n') + 1);
    if (whole.length < text.length) truncateSync(file, Buffer.byteLength(whole));
    const lines = whole.split('\n').filter(Boolean).map((l) => JSON.parse(l) as JournalLine);
    const chat = lines.reduce(replay, EMPTY);
    if (chat.id) this.live.set(chat.id, { chat, lines, file, followers: new Set(), unfollow: null });
  }

  /** Takes over what the core before has left. */
  async resume(): Promise<void> {
    for (const live of this.live.values()) {
      const { run } = live.chat;
      if (!run) {
        await this.drive(live);
        continue;
      }
      if (!(await this.options.agents.has(run.id))) {
        this.append(live, [{ type: 'gone', reason: 'The agent was stopped together with Vibeness' }]);
        await this.drive(live);
        continue;
      }
      // Whether the last messages have arrived is unknown; those that have are not written again.
      const from = live.lines.findLastIndex((l) => l.events.some((e) => e.type === 'start'));
      let nth = 0;
      for (const event of live.lines.slice(from).flatMap((l) => l.events))
        if (event.type === 'out') await this.options.agents.write(run.id, ++nth, event.line);
      await this.follow(live);
      await this.drive(live);
    }
  }

  /** Lets go of the agents without stopping them. */
  release(): void {
    for (const live of this.live.values()) {
      live.unfollow?.();
      live.unfollow = null;
    }
  }

  private find(id: string): Live {
    const live = this.live.get(id);
    if (!live) throw new Error('There is no such chat');
    return live;
  }

  get(id: string): Chat {
    return this.find(id).chat;
  }

  has(id: string): boolean {
    return this.live.has(id);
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

  create({ folder, title }: { folder: string; title: string }): string {
    const id = randomUUID();
    const live: Live = { chat: EMPTY, lines: [], file: path.join(this.options.folder, `${id}.jsonl`), followers: new Set(), unfollow: null };
    this.live.set(id, live);
    this.append(live, [{ type: 'created', id, folder, title }]);
    return id;
  }

  send(id: string, text: string, context: Array<{ feature: string; text: string }> = []): void {
    const live = this.find(id);
    this.append(live, [{ type: 'user', id: randomUUID(), text, context }]);
    void this.drive(live);
  }

  rename(id: string, title: string): void {
    this.append(this.find(id), [{ type: 'renamed', title }]);
  }

  answer(id: string, rpc: Rpc, option: string | null): void {
    const live = this.find(id);
    if (!live.chat.asks.some((a) => a.rpc === rpc)) return;
    this.perform(live, [answerAsk(rpc, option)]);
  }

  stop(id: string): void {
    const live = this.find(id);
    if (!live.chat.run?.working) return;
    this.perform(live, [...live.chat.asks.map((a) => answerAsk(a.rpc, null)), cancel(live.chat)]);
  }

  /** The journal stays on the disk under another name. */
  async remove(id: string): Promise<void> {
    const live = this.find(id);
    live.unfollow?.();
    this.live.delete(id);
    if (live.chat.run) await this.options.agents.stop(live.chat.run.id);
    if (existsSync(live.file)) renameSync(live.file, `${live.file}.removed`);
    this.summarize();
  }

  private append(live: Live, events: ChatEvent[], seq?: number): void {
    const line: JournalLine = { n: live.lines.length + 1, at: Date.now(), seq, events };
    appendFileSync(live.file, `${JSON.stringify(line)}\n`);
    const before = summaryOf(live.chat);
    live.lines.push(line);
    live.chat = replay(live.chat, line);
    for (const follower of [...live.followers]) follower(line);
    if (JSON.stringify(before) !== JSON.stringify(summaryOf(live.chat))) this.summarize();
  }

  private summarize(): void {
    this.summaries.set([...this.live.values()].map((l) => summaryOf(l.chat)).sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)));
  }

  /** Writes down what is about to happen, then does it. */
  private perform(live: Live, events: ChatEvent[], seq?: number): void {
    let nth = live.chat.run?.sent ?? 0;
    this.append(live, events, seq);
    for (const event of events)
      if (event.type === 'out' && live.chat.run) void this.options.agents.write(live.chat.run.id, ++nth, event.line);
  }

  private async drive(live: Live): Promise<void> {
    for (;;) {
      const event = nextStep(live.chat, randomUUID, this.options.mcp);
      if (!event) return;
      this.perform(live, [event]);
      if (event.type === 'start') {
        await this.options.agents.start(event.run, this.options.command(live.chat));
        await this.follow(live);
      }
    }
  }

  private async follow(live: Live): Promise<void> {
    const { id: run, seq } = live.chat.run!;
    live.unfollow?.();
    live.unfollow = await this.options.agents.follow(run, seq, (line) => this.read(live, run, line));
  }

  private read(live: Live, run: string, { seq, line, gone }: AgentLine): void {
    if (live.chat.run?.id !== run || seq <= live.chat.run.seq) return;
    const events: ChatEvent[] = gone !== undefined ? [{ type: 'gone', reason: gone }] : readLine(live.chat, line!);
    if (events.length > 0) this.perform(live, events, seq);
    this.options.agents.seen(run, seq);
    if (events.some((e) => e.type === 'gone') && gone === undefined) void this.options.agents.stop(run);
    void this.drive(live);
  }

  status(id: string) {
    return statusOf(this.get(id));
  }
}
