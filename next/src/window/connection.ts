import { EMPTY, replay, type Chat, type JournalLine } from '../base/chat.ts';
import type { Client } from '../base/clients.ts';
import { cell, derived, type Cell, type Readable } from '../kernel/cell.ts';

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
  private readonly states = new Map<string, Cell<any>>();
  private readonly chats = new Map<string, Readable<Chat>>();

  /** `outdated`: the core has come with another window than this one. */
  constructor(readonly base: string, readonly token: string, outdated: () => void) {
    // Reconnects by itself, also while the core is being changed.
    const events = new EventSource(this.address('/events'));
    events.onmessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.type === 'hello') {
        // Before its features arrive: they may count on what this window does not have.
        if (message.window !== document.documentElement.dataset.window) {
          events.close();
          return outdated();
        }
        this.version.set(message.version);
        this.safe.set(message.safe);
        this.client.set(message.client);
        if (message.profile) this.profile.set(message.profile);
      } else if (message.type === 'state') this.state(message.name).set(message.value);
      else if (message.type === 'gone') this.state(message.name).set(undefined);
      else if (message.type === 'ready') this.connected.set(true);
    };
    events.onerror = () => {
      this.connected.set(false);
      // A lost connection is tried again; only an answer that is not a stream closes it for good.
      if (events.readyState === EventSource.CLOSED) void this.askWhy();
    };
  }

  /** The stream does not tell its status. */
  private async askWhy(): Promise<void> {
    const response = await fetch(this.address('/events')).catch(() => null);
    this.refused.set(response?.status === 403);
    void response?.body?.cancel();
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
  own<T>(name: string): Readable<T | undefined> {
    return derived(() => this.state<T>(`${name}@${this.profile.get()}`).get() ?? this.state<T>(name).get());
  }

  async call<R>(action: string, args: unknown = {}): Promise<R> {
    const response = await fetch(`${this.base}/call`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-token': this.token },
      body: JSON.stringify({ action, args, profile: this.profile.get() }),
    });
    const { result, error } = await response.json();
    if (!response.ok) throw new Error(error);
    return result;
  }

  /** Followed only while somebody looks at it. */
  chat(id: string): Readable<Chat> {
    let found = this.chats.get(id);
    if (found) return found;
    const chat = cell<Chat>(EMPTY);
    let last = 0;
    let lookers = 0;
    let source: EventSource | null = null;
    // Many lines may arrive at once; the window draws once.
    let pending: JournalLine[] = [];
    const take = () => {
      if (pending.length === 0) return;
      const lines = pending;
      pending = [];
      chat.set(lines.reduce(replay, chat.get()));
    };
    found = {
      ...chat,
      subscribe: (listener) => {
        const stop = chat.subscribe(listener);
        if (++lookers === 1) {
          source = new EventSource(this.address(`/journal?chat=${id}&after=${last}`));
          source.onmessage = ({ data }) => {
            const line = JSON.parse(data) as JournalLine;
            if (line.n <= last) return;
            last = line.n;
            if (pending.push(line) === 1) setTimeout(take, 16);
          };
        }
        return () => {
          stop();
          if (--lookers > 0) return;
          source?.close();
          take();
        };
      },
    };
    this.chats.set(id, found);
    return found;
  }
}
