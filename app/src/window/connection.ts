import { EMPTY, replay, type Chat, type ChatSummary, type JournalLine } from '../base/chat.ts';
import type { Client } from '../base/clients.ts';
import { cell, derived, through, type Cell, type Readable } from '../kernel/cell.ts';

/** The window's side of a core: state that comes in, actions that go out. */
export class Connection {
  readonly connected = cell(false);
  /** The core does not know the token. */
  readonly refused = cell(false);
  readonly client = cell<Client>({ kind: 'owner' });
  readonly version = cell('');
  /** Of this window; goes along with every call. */
  readonly profile = cell('default');
  readonly safe = cell(false);
  /** The host that the window is at, or null for this computer. */
  here: Readable<string | null> = cell(null);
  private readonly states = new Map<string, Cell<any>>();
  private readonly chats = new Map<string, Readable<Chat>>();
  /** Everything this window follows comes through one connection, under this name. */
  private readonly window = `${Date.now()}-${Math.random()}`;
  private readonly parts = new Map<number, { name: string; args(): unknown; host: string | null; on(data: any): void; asked: Promise<unknown> }>();
  private count = 0;

  /** `outdated`: the core has come with another window than this one. */
  constructor(readonly base: string, readonly token: string, private readonly outdated: () => void) {
    this.listen();
  }

  /** Reconnects by itself, also while the core is being changed. */
  private listen(): void {
    const events = new EventSource(this.address(`/events?window=${this.window}`));
    events.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.type === 'hello') {
        // Before its features arrive: they may count on what this window does not have.
        if (message.window !== document.documentElement.dataset.window) {
          events.close();
          return this.outdated();
        }
        this.version.set(message.version);
        this.safe.set(message.safe);
        this.client.set(message.client);
        if (message.profile) this.profile.set(message.profile);
      } else if (message.type === 'state') this.state(message.name).set(message.value);
      else if (message.type === 'gone') this.state(message.name).set(undefined);
      else if (message.type === 'part') this.parts.get(message.part)?.on(message.data);
      // Its host is another one, or the same one again.
      else if (message.type === 'again') this.parts.has(message.part) && this.ask(message.part);
      else if (message.type === 'ready') {
        this.connected.set(true);
        // This core has not heard of them.
        for (const part of this.parts.keys()) this.ask(part);
      }
    };
    events.onerror = () => {
      this.connected.set(false);
      // A lost connection is tried again by the browser; an answer that is not a stream closes it for good. A dev server that begins anew gives
      // one before it is ready.
      if (events.readyState === EventSource.CLOSED) void this.askWhy().then((isRefused) => isRefused || setTimeout(() => this.listen(), 500));
    };
  }

  /** The stream does not tell its status. */
  private async askWhy(): Promise<boolean> {
    const response = await fetch(this.address('/events')).catch(() => null);
    this.refused.set(response?.status === 403);
    void response?.body?.cancel();
    return this.refused.get();
  }

  address(path: string): string {
    return `${this.base}${path}${path.includes('?') ? '&' : '?'}token=${this.token}`;
  }

  state<T>(name: string): Cell<T | undefined> {
    let found = this.states.get(name);
    if (!found) this.states.set(name, (found = cell(undefined)));
    return found;
  }

  /** In the profile of the window, or the same for all of them. */
  own<T>(name: string, host: () => string | null = () => null): Readable<T | undefined> {
    return derived(() => {
      const at = host() === null ? name : `${host()}/${name}`;
      return this.state<T>(`${at}@${this.profile.get()}`).get() ?? this.state<T>(at).get();
    });
  }

  private calls = 0;

  /** `host`: where, if not on this computer. A chat says it by itself. */
  async call<R>(action: string, args: unknown = {}, host: string | null = null): Promise<R> {
    const request: RequestInit = {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-token': this.token, 'x-call': `${this.window} ${++this.calls}` },
      body: JSON.stringify({ action, args, profile: this.profile.get(), ...(host !== null && { host }) }),
    };
    let response: Response;
    for (let end = Infinity; ; ) {
      try {
        response = await fetch(`${this.base}/call`, request);
        break;
      } catch (error) {
        // The core is being changed, perhaps. With its number, the call is done once however often it is asked.
        end = Math.min(end, Date.now() + 8_000);
        if (Date.now() >= end) throw error;
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    const { result, error } = await response.json();
    if (!response.ok) throw new Error(error);
    return result;
  }

  /** From now on and after every new connection, until the end that is returned. */
  follow<T>(name: string, args: () => unknown, on: (data: T) => void, host: string | null = null): () => void {
    const part = ++this.count;
    this.parts.set(part, { name, args, host, on, asked: Promise.resolve() });
    if (this.connected.get()) this.ask(part);
    return () => {
      const known = this.parts.get(part);
      if (!known) return;
      this.parts.delete(part);
      // Calls can overtake each other, and an end before its beginning would end nothing.
      void known.asked.then(() => this.connected.get() && this.call('base.unfollow', { window: this.window, part })).catch(() => {});
    };
  }

  /**
   * Right after its start, a core may not have the feature yet that tells of it. So it is asked a few times more, and then again with the next
   * connection.
   */
  private ask(part: number, times = 0): void {
    const known = this.parts.get(part)!;
    const asked = this.call('base.follow', { window: this.window, part, name: known.name, args: known.args(), host: known.host }).catch(() => {
      if (times < 8) setTimeout(() => this.parts.get(part)?.asked === asked && this.connected.get() && this.ask(part, times + 1), 250 * (times + 1));
    });
    known.asked = asked;
  }

  /** Followed only while somebody looks at it. */
  chat(id: string): Readable<Chat> {
    let found = this.chats.get(id);
    if (found) return found;
    // Until its journal arrives, it is this chat all the same: what is written in the meantime is for it.
    const known = this.state<ChatSummary[]>('base.chats').get()?.find((c) => c.id === id);
    const chat = cell<Chat>({ ...EMPTY, id, ...(known && { title: known.title, folder: known.folder, profile: known.profile, from: known.from, agent: known.agent }) });
    let last = 0;
    let lookers = 0;
    let end: (() => void) | null = null;
    // Many lines may arrive at once; the window draws once.
    let pending: JournalLine[] = [];
    const take = () => {
      if (pending.length === 0) return;
      const lines = pending;
      pending = [];
      chat.set(lines.reduce(replay, chat.get()));
    };
    found = through(chat, (listener) => {
      const stop = chat.subscribe(listener);
      if (++lookers === 1) {
        end = this.follow<JournalLine>('chats.journal', () => ({ chat: id, after: last }), (line) => {
          if (line.n <= last) return;
          last = line.n;
          if (pending.push(line) === 1) setTimeout(take, 16);
        });
      }
      return () => {
        stop();
        if (--lookers > 0) return;
        end?.();
        take();
      };
    });
    this.chats.set(id, found);
    this.forgetGone();
    return found;
  }

  private listed = new Set<string>();
  private isWatching = false;
  /** One that was moved away may come back under its name with another beginning, so it is read anew. */
  private forgetGone(): void {
    if (this.isWatching) return;
    this.isWatching = true;
    const list = this.state<ChatSummary[]>('base.chats');
    const look = () => {
      const all = list.get();
      if (!all) return;
      const now = new Set(all.map((c) => c.id));
      for (const id of this.listed) if (!now.has(id)) this.chats.delete(id);
      this.listed = now;
    };
    look();
    list.subscribe(look);
  }
}
