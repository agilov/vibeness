/**
 * vibenessd — Host Identity, Pairing, and Outbound E2EE Relay Daemon Client
 *
 * Allows any machine (dedicated server, corporate VPS behind NAT, container, or
 * laptop) running `vibeness-server` to expose its full HTTP + SSE API over an
 * outbound end-to-end encrypted WebSocket connection to a Vibeness Relay
 * (Cloudflare Workers + Durable Objects) or directly over HTTPS.
 */

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ChunkReassembler,
  deriveSharedAesKey,
  encodePairingToken,
  encryptTunnelMessage,
  generateIdentityKeyPair,
  normalizeRelayWsUrl,
  type PairingTokenPayload,
  type RelayWireMessage,
  type SerializedKeyPair,
  type TunnelInnerMessage,
} from '@vibeness/protocol';
import type { GuestChats, GuestConnection } from './guests.ts';
import { getVibenessHome } from './profiles.ts';
import { TOKEN_HEADER } from './security.ts';

export const VIBENESS_VERSION = '0.1.0';

export interface AuthorizedClientRecord {
  clientId: string;
  name: string;
  pubKey: string;
  pairedAt: number;
  lastSeenAt: number;
}

export interface DaemonIdentity {
  nodeId: string;
  name: string;
  daemonSecret: string;
  directToken: string;
  pairSecret: string;
  keyPair: SerializedKeyPair;
  relayUrl?: string;
  directUrl?: string;
  authorizedClients: Record<string, AuthorizedClientRecord>;
  createdAt: number;
}

function getDaemonDir(homeDir = getVibenessHome()): string {
  return path.join(homeDir, 'daemon');
}

function getIdentityPath(homeDir = getVibenessHome()): string {
  return path.join(getDaemonDir(homeDir), 'identity.json');
}

function safeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export async function loadOrCreateDaemonIdentity(homeDir = getVibenessHome()): Promise<DaemonIdentity> {
  const dir = getDaemonDir(homeDir);
  const filePath = getIdentityPath(homeDir);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });

  if (existsSync(filePath)) {
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as Partial<DaemonIdentity>;
      if (parsed.nodeId && parsed.daemonSecret && parsed.directToken && parsed.pairSecret && parsed.keyPair) {
        const updated: DaemonIdentity = {
          nodeId: parsed.nodeId,
          name: process.env.VIBENESS_HOST_NAME || parsed.name || os.hostname(),
          daemonSecret: parsed.daemonSecret,
          directToken: parsed.directToken,
          pairSecret: parsed.pairSecret,
          keyPair: parsed.keyPair,
          relayUrl: process.env.VIBENESS_RELAY_URL || parsed.relayUrl,
          directUrl: process.env.VIBENESS_DIRECT_URL || parsed.directUrl,
          authorizedClients: parsed.authorizedClients || {},
          createdAt: parsed.createdAt || Date.now(),
        };
        return updated;
      }
    } catch {
      // fall through and regenerate
    }
  }

  const keyPair = await generateIdentityKeyPair();
  const identity: DaemonIdentity = {
    nodeId: `node_${randomBytes(8).toString('hex')}`,
    name: process.env.VIBENESS_HOST_NAME || os.hostname(),
    daemonSecret: randomBytes(24).toString('hex'),
    directToken: randomBytes(24).toString('hex'),
    pairSecret: randomBytes(18).toString('base64url'),
    keyPair,
    relayUrl: process.env.VIBENESS_RELAY_URL || undefined,
    directUrl: process.env.VIBENESS_DIRECT_URL || undefined,
    authorizedClients: {},
    createdAt: Date.now(),
  };
  saveDaemonIdentity(identity, homeDir);
  return identity;
}

export function saveDaemonIdentity(identity: DaemonIdentity, homeDir = getVibenessHome()): void {
  const dir = getDaemonDir(homeDir);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(getIdentityPath(homeDir), JSON.stringify(identity, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export function createPairingTokenForIdentity(
  identity: DaemonIdentity,
  opts?: { mode?: 'relay' | 'direct'; relayUrl?: string; directUrl?: string; name?: string },
): string {
  const relayUrl = opts?.relayUrl || identity.relayUrl;
  const directUrl = opts?.directUrl || identity.directUrl;
  const mode: 'relay' | 'direct' =
    opts?.mode || (relayUrl ? 'relay' : 'direct');

  if (mode === 'relay') {
    if (!relayUrl) {
      throw new Error('Relay URL is required to generate a relay pairing token (pass --relay wss://...)');
    }
    const payload: PairingTokenPayload = {
      v: 1,
      mode: 'relay',
      nodeId: identity.nodeId,
      name: opts?.name || identity.name,
      relayUrl,
      hostPubKey: identity.keyPair.publicKeyB64,
      secret: identity.pairSecret,
      platform: `${process.platform}/${process.arch}`,
    };
    return encodePairingToken(payload);
  }

  if (!directUrl) {
    throw new Error('Direct URL is required to generate a direct pairing token (pass --direct https://...)');
  }
  const payload: PairingTokenPayload = {
    v: 1,
    mode: 'direct',
    nodeId: identity.nodeId,
    name: opts?.name || identity.name,
    directUrl,
    secret: identity.directToken,
    platform: `${process.platform}/${process.arch}`,
  };
  return encodePairingToken(payload);
}

/** A link for a website. It names neither this computer nor its platform. */
export function createGuestLink(identity: DaemonIdentity, relayUrl: string, secret: string): string {
  return encodePairingToken({
    v: 1,
    mode: 'relay',
    access: 'guest',
    nodeId: identity.nodeId,
    name: 'Vibeness',
    relayUrl,
    hostPubKey: identity.keyPair.publicKeyB64,
    secret,
  });
}

// ---------------------------------------------------------------------------
// Outbound E2EE Relay Daemon Client
// ---------------------------------------------------------------------------

interface ActiveClientSession {
  clientId: string;
  pubKey: string;
  aesKey: CryptoKey;
  authenticated: boolean;
  /** Set instead of `authenticated` for websites. */
  guest?: { grantId: string; connection: GuestConnection };
  /** Website of the client as seen by the relay. */
  origin?: string;
  reassembler: ChunkReassembler;
  sseStreams: Map<string, AbortController>;
}

export class RelayDaemonClient {
  private readonly identity: DaemonIdentity;
  private readonly localPort: number;
  private readonly localToken: string;
  private readonly relayUrl: string;
  private readonly relayAccessToken?: string;
  private readonly homeDir: string;
  private readonly guests?: GuestChats;
  private readonly log: (...args: unknown[]) => void;
  private offRevoke?: () => void;

  private ws: WebSocket | null = null;
  private connected = false;
  private stopped = false;
  private reconnectDelayMs = 1000;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private readonly clients = new Map<string, ActiveClientSession>();

  constructor(opts: {
    identity: DaemonIdentity;
    localPort: number;
    localToken: string;
    relayUrl: string;
    relayAccessToken?: string;
    homeDir?: string;
    guests?: GuestChats;
    log?: (...args: unknown[]) => void;
  }) {
    this.identity = opts.identity;
    this.localPort = opts.localPort;
    this.localToken = opts.localToken;
    this.relayUrl = opts.relayUrl;
    this.relayAccessToken = opts.relayAccessToken || process.env.VIBENESS_RELAY_TOKEN;
    this.homeDir = opts.homeDir || getVibenessHome();
    this.guests = opts.guests;
    this.log = opts.log ?? console.log;
  }

  isConnected(): boolean {
    return this.connected;
  }

  getRelayUrl(): string {
    return this.relayUrl;
  }

  start(): void {
    this.stopped = false;
    this.offRevoke = this.guests?.onRevoke((grantId) => this.dropGuest(grantId));
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.connected = false;
    this.offRevoke?.();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.cleanupAllClients();
    if (this.ws) {
      try {
        this.ws.close(1000, 'Daemon shutting down');
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  private connect(): void {
    if (this.stopped) return;
    let wsUrl = normalizeRelayWsUrl(this.relayUrl, `/ws/daemon/${encodeURIComponent(this.identity.nodeId)}`);
    if (this.relayAccessToken) {
      wsUrl += `?relayToken=${encodeURIComponent(this.relayAccessToken)}`;
    }

    try {
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.addEventListener('open', () => {
        this.reconnectDelayMs = 1000;
        const reg: RelayWireMessage = {
          op: 'register_daemon',
          nodeId: this.identity.nodeId,
          daemonSecret: this.identity.daemonSecret,
          hostPubKey: this.identity.keyPair.publicKeyB64,
          meta: {
            name: this.identity.name,
            version: VIBENESS_VERSION,
            platform: `${process.platform}/${process.arch}`,
          },
        };
        this.sendRaw(reg);
        this.startHeartbeat();
      });

      ws.addEventListener('message', (ev) => {
        const text = typeof ev.data === 'string' ? ev.data : new TextDecoder().decode(ev.data as ArrayBuffer);
        void this.handleWireMessage(text);
      });

      ws.addEventListener('close', (ev) => {
        this.connected = false;
        this.stopHeartbeat();
        this.cleanupAllClients();
        if (!this.stopped) {
          this.log(`[vibenessd] relay disconnected (code=${ev.code}), reconnecting in ${this.reconnectDelayMs}ms`);
          this.scheduleReconnect();
        }
      });

      ws.addEventListener('error', () => {
        // close event will trigger reconnect
      });
    } catch (err) {
      this.log('[vibenessd] relay connect error:', err);
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(15_000, Math.round(this.reconnectDelayMs * 1.7));
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        // Plain "ping" is answered by Cloudflare edge auto-response without waking the DO ($0 idle)
        try {
          this.ws.send('ping');
        } catch {
          // ignore
        }
      }
    }, 55_000);
  }

  private stopHeartbeat(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private sendRaw(msg: RelayWireMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(msg));
    } catch {
      // ignore
    }
  }

  private async sendEncrypted(session: ActiveClientSession, msg: TunnelInnerMessage): Promise<void> {
    const frames = await encryptTunnelMessage(session.aesKey, msg, 'daemon', session.clientId);
    for (const f of frames) {
      this.sendRaw(f);
    }
  }

  private dropGuest(grantId: string): void {
    for (const session of [...this.clients.values()]) {
      if (session.guest?.grantId !== grantId) continue;
      this.cleanupClient(session.clientId);
      void this.sendEncrypted(session, { t: 'auth_err', message: 'Access was ended in Vibeness' });
    }
  }

  private cleanupClient(clientId: string): void {
    const session = this.clients.get(clientId);
    if (!session) return;
    for (const ac of session.sseStreams.values()) {
      ac.abort();
    }
    session.sseStreams.clear();
    session.guest?.connection.close();
    this.clients.delete(clientId);
  }

  private cleanupAllClients(): void {
    for (const clientId of Array.from(this.clients.keys())) {
      this.cleanupClient(clientId);
    }
  }

  private async handleWireMessage(rawText: string): Promise<void> {
    if (rawText === 'pong') return;
    let wire: RelayWireMessage;
    try {
      wire = JSON.parse(rawText) as RelayWireMessage;
    } catch {
      return;
    }

    if (wire.op === 'daemon_registered') {
      this.connected = true;
      this.log(`[vibenessd] connected to E2EE relay (${this.relayUrl}) as ${this.identity.name} (${this.identity.nodeId})`);
      return;
    }

    if (wire.op === 'pong') return;

    if (wire.op === 'client_disconnected') {
      this.cleanupClient(wire.clientId);
      return;
    }

    if (wire.op === 'error') {
      this.log(`[vibenessd] relay error (${wire.code}): ${wire.message}`);
      if (wire.code === 'NODE_SECRET_MISMATCH') {
        this.stopped = true;
      }
      return;
    }

    if (wire.op !== 'e2ee') return;

    const clientId = wire.clientId;
    let session = this.clients.get(clientId);

    if (!session) {
      const pubKey = wire.senderPubKey || this.identity.authorizedClients[clientId]?.pubKey;
      if (!pubKey) return;
      try {
        const aesKey = await deriveSharedAesKey(
          this.identity.keyPair.privateKeyJwk,
          pubKey,
          this.identity.nodeId,
        );
        session = {
          clientId,
          pubKey,
          aesKey,
          authenticated: Boolean(
            this.identity.authorizedClients[clientId] &&
              this.identity.authorizedClients[clientId].pubKey === pubKey,
          ),
          reassembler: new ChunkReassembler(),
          sseStreams: new Map(),
        };
        this.clients.set(clientId, session);
      } catch (err) {
        this.log('[vibenessd] failed to derive E2EE key:', err);
        return;
      }
    }

    // Once in, a website stays the same one for the whole connection.
    if (session.guest && wire.origin !== session.origin) return;
    session.origin = wire.origin;

    let inner: TunnelInnerMessage | null = null;
    try {
      inner = await session.reassembler.decryptFrame(session.aesKey, wire);
    } catch (err) {
      this.log('[vibenessd] failed to decrypt frame from client:', clientId, err);
      return;
    }
    if (!inner) return; // waiting for more chunks

    await this.handleInnerMessage(session, inner);
  }

  private async handleInnerMessage(session: ActiveClientSession, msg: TunnelInnerMessage): Promise<void> {
    if (msg.t === 'ping') {
      await this.sendEncrypted(session, { t: 'pong', ts: msg.ts });
      return;
    }

    if (msg.t === 'auth') {
      const existing = this.identity.authorizedClients[session.clientId];
      const knownKeyMatch = Boolean(existing && existing.pubKey === session.pubKey);
      const validPairSecret = Boolean(msg.pairSecret && safeEqualStr(msg.pairSecret, this.identity.pairSecret));

      if (!knownKeyMatch && !validPairSecret) {
        await this.authenticateGuest(session, msg.pairSecret);
        return;
      }

      session.authenticated = true;
      const now = Date.now();
      this.identity.authorizedClients[session.clientId] = {
        clientId: session.clientId,
        name: msg.clientName || 'Vibeness Client',
        pubKey: session.pubKey,
        pairedAt: existing?.pairedAt || now,
        lastSeenAt: now,
      };
      saveDaemonIdentity(this.identity, this.homeDir);

      await this.sendEncrypted(session, {
        t: 'auth_ok',
        nodeId: this.identity.nodeId,
        hostName: this.identity.name,
        version: VIBENESS_VERSION,
        platform: `${process.platform}/${process.arch}`,
        paired: true,
      });
      return;
    }

    if (session.guest) {
      // Whatever else a website sends is answered with a refusal, never with the HTTP API.
      const reply =
        msg.t === 'guest_req'
          ? session.guest.connection.handle(msg.op, msg.text)
          : { ok: false, error: 'Not available to websites' };
      const reqId = 'reqId' in msg ? String(msg.reqId) : '';
      await this.sendEncrypted(session, { t: 'guest_res', reqId, ...reply });
      return;
    }

    if (!session.authenticated) {
      await this.sendEncrypted(session, {
        t: 'auth_err',
        message: 'Client not authenticated',
      });
      return;
    }

    if (msg.t === 'http_req') {
      void this.proxyHttpRequest(session, msg);
      return;
    }

    if (msg.t === 'sse_open') {
      void this.proxySseStream(session, msg.streamId, msg.path);
      return;
    }

    if (msg.t === 'sse_close') {
      const ac = session.sseStreams.get(msg.streamId);
      if (ac) {
        ac.abort();
        session.sseStreams.delete(msg.streamId);
      }
      return;
    }
  }

  private async authenticateGuest(session: ActiveClientSession, secret?: string): Promise<void> {
    const grant = this.guests?.store.authenticate({
      pubKey: session.pubKey,
      origin: session.origin,
      secret,
    }) ?? { error: 'Invalid pairing secret or unauthorized client key' };
    if ('error' in grant) {
      await this.sendEncrypted(session, { t: 'auth_err', message: grant.error });
      return;
    }
    session.guest?.connection.close();
    await this.sendEncrypted(session, {
      t: 'auth_ok',
      nodeId: this.identity.nodeId,
      hostName: 'Vibeness',
      version: VIBENESS_VERSION,
      platform: '',
      paired: true,
      access: 'guest',
    });
    // Pushes are encrypted one after another, so the site gets them in order.
    let queue = Promise.resolve();
    session.guest = {
      grantId: grant.id,
      connection: this.guests!.connect(grant.id, (state) => {
        queue = queue.then(() => this.sendEncrypted(session, { t: 'guest_state', state })).catch(() => {});
      }),
    };
  }

  private async proxyHttpRequest(
    session: ActiveClientSession,
    req: Extract<TunnelInnerMessage, { t: 'http_req' }>,
  ): Promise<void> {
    try {
      const url = `http://127.0.0.1:${this.localPort}${req.path.startsWith('/') ? req.path : `/${req.path}`}`;
      const headers = new Headers(req.headers || {});
      headers.set(TOKEN_HEADER, this.localToken);
      headers.delete('host');
      headers.delete('origin');

      let body: BodyInit | undefined;
      if (req.body !== undefined && req.method !== 'GET' && req.method !== 'HEAD') {
        body = req.bodyEncoding === 'base64' ? Buffer.from(req.body, 'base64') : req.body;
      }

      const res = await fetch(url, {
        method: req.method,
        headers,
        body,
      });

      const resHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        if (k !== 'transfer-encoding' && k !== 'connection') {
          resHeaders[k] = v;
        }
      });

      const contentType = res.headers.get('content-type') || '';
      const isText =
        contentType.includes('json') ||
        contentType.includes('text/') ||
        contentType.includes('javascript') ||
        contentType.includes('svg') ||
        !contentType;

      let resBody: string;
      let bodyEncoding: 'utf8' | 'base64' = 'utf8';
      if (isText) {
        resBody = await res.text();
      } else {
        const buf = Buffer.from(await res.arrayBuffer());
        resBody = buf.toString('base64');
        bodyEncoding = 'base64';
      }

      await this.sendEncrypted(session, {
        t: 'http_res',
        reqId: req.reqId,
        status: res.status,
        headers: resHeaders,
        body: resBody,
        bodyEncoding,
      });
    } catch (err) {
      await this.sendEncrypted(session, {
        t: 'http_res',
        reqId: req.reqId,
        status: 502,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ok: false,
          error: err instanceof Error ? err.message : 'Local proxy error',
        }),
      });
    }
  }

  private async proxySseStream(
    session: ActiveClientSession,
    streamId: string,
    ssePath: string,
  ): Promise<void> {
    // Close any previous stream with same id
    session.sseStreams.get(streamId)?.abort();
    const ac = new AbortController();
    session.sseStreams.set(streamId, ac);

    try {
      const sep = ssePath.includes('?') ? '&' : '?';
      const url = `http://127.0.0.1:${this.localPort}${ssePath.startsWith('/') ? ssePath : `/${ssePath}`}${sep}token=${encodeURIComponent(this.localToken)}`;
      const res = await fetch(url, {
        headers: {
          Accept: 'text/event-stream',
          [TOKEN_HEADER]: this.localToken,
        },
        signal: ac.signal,
      });

      if (!res.ok || !res.body) {
        await this.sendEncrypted(session, {
          t: 'sse_close',
          streamId,
          reason: `HTTP ${res.status}`,
        });
        session.sseStreams.delete(streamId);
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let currentEvent: string | undefined;
      let dataLines: string[] = [];

      const flushEvent = async () => {
        if (dataLines.length === 0) return;
        const data = dataLines.join('\n');
        const ev = currentEvent;
        currentEvent = undefined;
        dataLines = [];
        await this.sendEncrypted(session, {
          t: 'sse_event',
          streamId,
          ...(ev ? { event: ev } : {}),
          data,
        });
      };

      while (!ac.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIdx: number;
        while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, newlineIdx).replace(/\r$/, '');
          buffer = buffer.slice(newlineIdx + 1);
          if (line === '') {
            await flushEvent();
          } else if (line.startsWith(':')) {
            // comment / keepalive
          } else if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            dataLines.push(line.slice(5).replace(/^ /, ''));
          }
        }
      }
    } catch {
      // aborted or disconnected
    } finally {
      if (session.sseStreams.get(streamId) === ac) {
        session.sseStreams.delete(streamId);
      }
      if (!ac.signal.aborted) {
        await this.sendEncrypted(session, { t: 'sse_close', streamId });
      }
    }
  }
}
