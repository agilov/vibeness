/**
 * Browser side of `npx vibeness`: a chat with the agent on the user's computer.
 *
 *   const chat = VibenessChat.connect(link, { onChange: (state) => render(state) });
 *   chat.send('Set the tempo to 128');
 */
import {
  ChunkReassembler,
  decodePairingToken,
  deriveSharedAesKey,
  encryptTunnelMessage,
  generateIdentityKeyPair,
  normalizeRelayWsUrl,
  type RelayWireMessage,
  type SerializedKeyPair,
  type TunnelInnerMessage,
} from '@vibeness/protocol';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  status: 'running' | 'complete' | 'error';
  parts: Array<
    | { type: 'text'; text: string }
    | { type: 'tool'; kind: string; status: 'running' | 'complete' | 'error' }
  >;
}

export interface ChatState {
  /**
   * - `connecting`: first connection, or getting it back
   * - `online`: messages can be sent
   * - `offline`: the command on the user's computer is not reachable; the chat keeps trying
   * - `ended`: access is over, a new link is needed; `error` says why
   */
  connection: 'connecting' | 'online' | 'offline' | 'ended';
  /** What the agent does. With `waiting_approval` the user has to answer in the Vibeness app. */
  status: 'idle' | 'running' | 'waiting_approval' | 'error';
  messages: ChatMessage[];
  error: string | null;
}

export interface ChatOptions {
  /** Called with a new object after every change. */
  onChange?: (state: ChatState) => void;
  /** Where the access is kept between page loads: a `localStorage` key, or `null` for nowhere. */
  storageKey?: string | null;
}

interface Access {
  link: string;
  keyPair: SerializedKeyPair;
}

const DEFAULT_KEY = 'vibeness-chat';
const REQUEST_TIMEOUT_MS = 15_000;

function load(storageKey: string | null): Access | null {
  if (!storageKey) return null;
  try {
    const access = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Access | null;
    return access?.link && access.keyPair ? access : null;
  } catch {
    return null;
  }
}

export class VibenessChat {
  #state: ChatState = { connection: 'connecting', status: 'idle', messages: [], error: null };
  #onChange?: (state: ChatState) => void;
  #storageKey: string | null;
  #access: Promise<Access>;
  #ws: WebSocket | null = null;
  #key: CryptoKey | null = null;
  // A tab of its own for the relay; the user's computer recognizes the site by its key.
  #clientId = `site_${crypto.randomUUID()}`;
  #closed = false;
  #retryMs = 1000;
  #retryTimer?: ReturnType<typeof setTimeout>;
  #pingTimer?: ReturnType<typeof setInterval>;
  #counter = 0;
  #requests = new Map<string, (answer: { ok: boolean; error?: string }) => void>();

  private constructor(access: Promise<Access>, options: ChatOptions) {
    this.#onChange = options.onChange;
    this.#storageKey = options.storageKey === undefined ? DEFAULT_KEY : options.storageKey;
    this.#access = access;
    void this.#open();
  }

  /** Opens a link that `npx vibeness` sent to the website. A link works once. */
  static connect(link: string, options: ChatOptions = {}): VibenessChat {
    decodePairingToken(link); // throws on anything that is not a link
    const storageKey = options.storageKey === undefined ? DEFAULT_KEY : options.storageKey;
    const access = generateIdentityKeyPair().then((keyPair) => {
      if (storageKey) localStorage.setItem(storageKey, JSON.stringify({ link, keyPair }));
      return { link, keyPair };
    });
    return new VibenessChat(access, options);
  }

  /** Continues the chat of an earlier page load, or returns `null` when there is none. */
  static resume(options: ChatOptions = {}): VibenessChat | null {
    const access = load(options.storageKey === undefined ? DEFAULT_KEY : options.storageKey);
    return access && new VibenessChat(Promise.resolve(access), options);
  }

  get state(): ChatState {
    return this.#state;
  }

  /** Resolves when the agent has the message; the answer arrives through `onChange`. */
  send(text: string): Promise<void> {
    return this.#request('send', text);
  }

  /** Stops the current answer. */
  stop(): Promise<void> {
    return this.#request('stop');
  }

  /** Starts an empty chat with the same access. */
  reset(): Promise<void> {
    return this.#request('reset');
  }

  /** Disconnects this page. `forget` also drops the access, so `resume` finds nothing. */
  close(options: { forget?: boolean } = {}): void {
    this.#closed = true;
    clearTimeout(this.#retryTimer);
    clearInterval(this.#pingTimer);
    this.#ws?.close();
    this.#failRequests();
    if (options.forget && this.#storageKey) localStorage.removeItem(this.#storageKey);
  }

  #update(patch: Partial<ChatState>): void {
    this.#state = { ...this.#state, ...patch };
    this.#onChange?.(this.#state);
  }

  #failRequests(): void {
    for (const answer of this.#requests.values()) answer({ ok: false, error: 'The connection was lost' });
    this.#requests.clear();
  }

  async #open(): Promise<void> {
    const { link, keyPair } = await this.#access;
    if (this.#closed) return;
    const target = decodePairingToken(link);
    const key = await deriveSharedAesKey(keyPair.privateKeyJwk, target.hostPubKey!, target.nodeId);
    if (this.#closed) return;
    this.#key = key;

    const path = `/ws/client/${encodeURIComponent(target.nodeId)}?clientId=${this.#clientId}`;
    const ws = new WebSocket(normalizeRelayWsUrl(target.relayUrl!, path));
    this.#ws = ws;
    const reassembler = new ChunkReassembler();
    const authenticate = () =>
      this.#transmit(
        {
          t: 'auth',
          clientId: this.#clientId,
          clientName: location.host,
          clientPubKey: keyPair.publicKeyB64,
          pairSecret: target.secret,
        },
        keyPair.publicKeyB64,
      );

    const receive = async (text: string) => {
      const wire = JSON.parse(text) as RelayWireMessage;
      if (wire.op === 'client_registered' || wire.op === 'daemon_status') {
        const online = wire.op === 'client_registered' ? wire.daemonOnline : wire.online;
        if (online) await authenticate();
        else this.#update({ connection: 'offline' });
      } else if (wire.op === 'e2ee') {
        const message = await reassembler.decryptFrame(key, wire);
        if (message) this.#receive(message);
      }
    };
    // One after another: decryption is asynchronous and must not reorder the answer.
    let queue = Promise.resolve();
    ws.addEventListener('message', (event) => {
      const text = String(event.data);
      if (text !== 'pong') queue = queue.then(() => receive(text)).catch(() => {});
    });
    ws.addEventListener('open', () => {
      this.#retryMs = 1000;
      ws.send(
        JSON.stringify({
          op: 'register_client',
          nodeId: target.nodeId,
          clientId: this.#clientId,
          clientPubKey: keyPair.publicKeyB64,
        } satisfies RelayWireMessage),
      );
      clearInterval(this.#pingTimer);
      this.#pingTimer = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('ping'), 50_000);
    });
    ws.addEventListener('close', () => {
      clearInterval(this.#pingTimer);
      this.#failRequests();
      if (this.#closed || this.#state.connection === 'ended') return;
      this.#update({ connection: 'connecting' });
      this.#retryTimer = setTimeout(() => void this.#open(), this.#retryMs);
      this.#retryMs = Math.min(30_000, this.#retryMs * 1.7);
    });
  }

  #receive(message: TunnelInnerMessage): void {
    if (message.t === 'auth_ok') {
      this.#update({ connection: 'online', error: null });
    } else if (message.t === 'auth_err') {
      if (this.#storageKey) localStorage.removeItem(this.#storageKey);
      this.#update({ connection: 'ended', status: 'idle', error: message.message });
      this.#failRequests();
      this.#ws?.close();
    } else if (message.t === 'guest_res') {
      this.#requests.get(message.reqId)?.(message);
      this.#requests.delete(message.reqId);
    } else if (message.t === 'guest_state') {
      const { full, status, messages } = message.state;
      const merged = new Map(full ? [] : this.#state.messages.map((m) => [m.id, m]));
      for (const m of messages) merged.set(m.id, m);
      this.#update({ status, messages: [...merged.values()] });
    }
  }

  async #transmit(message: TunnelInnerMessage, publicKey?: string): Promise<void> {
    if (!this.#key || this.#ws?.readyState !== WebSocket.OPEN) return;
    const frames = await encryptTunnelMessage(this.#key, message, 'client', this.#clientId, publicKey);
    for (const frame of frames) this.#ws.send(JSON.stringify(frame));
  }

  async #request(op: 'send' | 'stop' | 'reset', text?: string): Promise<void> {
    if (this.#state.connection !== 'online') throw new Error('The agent is not connected');
    const reqId = String(++this.#counter);
    const answer = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      const timer = setTimeout(() => {
        this.#requests.delete(reqId);
        resolve({ ok: false, error: 'The agent does not answer' });
      }, REQUEST_TIMEOUT_MS);
      this.#requests.set(reqId, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
      void this.#transmit({ t: 'guest_req', reqId, op, text });
    });
    if (!answer.ok) throw new Error(answer.error);
  }
}
