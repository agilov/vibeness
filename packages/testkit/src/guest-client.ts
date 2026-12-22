import {
  ChunkReassembler,
  decodePairingToken,
  deriveSharedAesKey,
  encryptTunnelMessage,
  generateIdentityKeyPair,
  normalizeRelayWsUrl,
  type GuestChatMessage,
  type GuestChatState,
  type RelayWireMessage,
  type SerializedKeyPair,
  type TunnelInnerMessage,
} from '@vibeness/protocol';

type Inner<T extends TunnelInnerMessage['t']> = Extract<TunnelInnerMessage, { t: T }>;

/**
 * A website that opened a guest link, seen from the network. Unlike a browser it can lie about its
 * origin and send any tunnel message, which is what the tests need.
 */
export class GuestClient {
  readonly inbox: TunnelInnerMessage[] = [];
  readonly messages = new Map<string, GuestChatMessage>();
  status: GuestChatState['status'] | null = null;
  private readonly ws: WebSocket;
  private readonly key: CryptoKey;
  private readonly keyPair: SerializedKeyPair;
  private readonly clientId: string;
  private counter = 0;

  private constructor(ws: WebSocket, key: CryptoKey, keyPair: SerializedKeyPair, clientId: string) {
    this.ws = ws;
    this.key = key;
    this.keyPair = keyPair;
    this.clientId = clientId;
    const reassembler = new ChunkReassembler();
    let queue = Promise.resolve();
    ws.addEventListener('message', (ev) => {
      const wire = JSON.parse(String(ev.data)) as RelayWireMessage;
      if (wire.op !== 'e2ee') return;
      queue = queue.then(async () => {
        const msg = await reassembler.decryptFrame(key, wire);
        if (msg) this.receive(msg);
      });
    });
  }

  /** Connects and authenticates; rejects with the reason Vibeness gives. */
  static async connect(
    link: string,
    opts: { origin: string; keyPair?: SerializedKeyPair; claimOrigin?: string },
  ): Promise<GuestClient> {
    const target = decodePairingToken(link);
    const keyPair = opts.keyPair ?? (await generateIdentityKeyPair());
    const clientId = `site_${crypto.randomUUID()}`;
    const key = await deriveSharedAesKey(
      keyPair.privateKeyJwk,
      target.hostPubKey!,
      target.nodeId,
    );
    const url = normalizeRelayWsUrl(
      target.relayUrl!,
      `/ws/client/${target.nodeId}?clientId=${clientId}`,
    );
    // Node and Bun accept headers here; browsers set Origin themselves.
    const ws = new WebSocket(url, { headers: { Origin: opts.origin } } as unknown as string[]);
    const client = new GuestClient(ws, key, keyPair, clientId);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', () => reject(new Error('No connection to the relay')), { once: true });
    });
    await client.sendRaw(
      {
        t: 'auth',
        clientId,
        clientName: 'Test site',
        clientPubKey: keyPair.publicKeyB64,
        pairSecret: target.secret,
      },
      opts.claimOrigin,
    );
    const answer = await client.waitFor(
      (m): m is Inner<'auth_ok'> | Inner<'auth_err'> => m.t === 'auth_ok' || m.t === 'auth_err',
    );
    if (answer.t === 'auth_err') {
      client.close();
      throw new Error(answer.message);
    }
    return client;
  }

  private receive(msg: TunnelInnerMessage): void {
    this.inbox.push(msg);
    if (msg.t !== 'guest_state') return;
    if (msg.state.full) this.messages.clear();
    for (const m of msg.state.messages) this.messages.set(m.id, m);
    this.status = msg.state.status;
  }

  /** Sends any tunnel message, allowed or not. */
  async sendRaw(msg: TunnelInnerMessage, claimOrigin?: string): Promise<void> {
    const { clientId, keyPair } = this;
    const frames = await encryptTunnelMessage(this.key, msg, 'client', clientId, keyPair.publicKeyB64);
    for (const frame of frames) {
      this.ws.send(JSON.stringify(claimOrigin ? { ...frame, origin: claimOrigin } : frame));
    }
  }

  async waitFor<T extends TunnelInnerMessage>(
    match: (m: TunnelInnerMessage) => m is T,
    timeoutMs = 8000,
  ): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const found = this.inbox.find(match);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`No answer from Vibeness; got ${JSON.stringify(this.inbox).slice(0, 500)}`);
  }

  async request(op: 'send' | 'stop' | 'reset', text?: string): Promise<{ ok: boolean; error?: string }> {
    const reqId = `g${++this.counter}`;
    await this.sendRaw({ t: 'guest_req', reqId, op, text });
    const { ok, error } = await this.waitFor(
      (m): m is Inner<'guest_res'> => m.t === 'guest_res' && m.reqId === reqId,
    );
    return { ok, error };
  }

  /** Sends a message and returns the finished answer to it. */
  async ask(text: string): Promise<string> {
    const before = new Set(this.messages.keys());
    const { ok, error } = await this.request('send', text);
    if (!ok) throw new Error(error);
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const answer = [...this.messages.values()].find((m) => m.role === 'assistant' && !before.has(m.id));
      if (answer && answer.status !== 'running' && this.status === 'idle') return this.lastReply;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`No finished answer; the chat is ${this.status}`);
  }

  /** Text of the last answer. */
  get lastReply(): string {
    const last = [...this.messages.values()].filter((m) => m.role === 'assistant').pop();
    return last?.parts.map((p) => (p.type === 'text' ? p.text : '')).join('') ?? '';
  }

  close(): void {
    this.ws.close();
  }
}
