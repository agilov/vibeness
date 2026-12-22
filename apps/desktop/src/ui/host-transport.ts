/**
 * Client-side Multi-Host Transport Layer
 *
 * Unifies three transports behind a single fetch + SSE interface:
 *  1. `local`  — direct HTTP/SSE to the bundled local vibeness-server (127.0.0.1)
 *  2. `direct` — direct HTTPS/SSE to a remote vibenessd (e.g. Tailscale / cloudflared / SSH tunnel)
 *  3. `relay`  — zero-knowledge E2EE WebSocket tunnel through Vibeness Relay (Cloudflare DO)
 */

import type { ClientE2eeIdentity, RemoteHostConfig } from '../server/hosts';
import { API_BASE } from '../server/types';
import {
  ChunkReassembler,
  base64ToBytes,
  deriveSharedAesKey,
  encryptTunnelMessage,
  normalizeRelayWsUrl,
  type RelayWireMessage,
  type TunnelInnerMessage,
} from '@vibeness/protocol';

export type HostConnectionState = 'online' | 'connecting' | 'offline' | 'error';

export interface HostRuntimeStatus {
  hostId: string;
  state: HostConnectionState;
  latencyMs?: number;
  error?: string;
  daemonOnline?: boolean;
  version?: string;
  platform?: string;
  lastCheckedAt: number;
}

export interface SseSubscription {
  close: () => void;
}

export interface SseHandlers {
  onMessage: (data: string, event?: string) => void;
  onOpen?: () => void;
  onError?: (err?: unknown) => void;
}

// Routes that always belong to the local Vibeness controller (profiles, host registry, self-update)
const LOCAL_ONLY_ROUTE_PREFIXES = ['/profiles', '/hosts', '/guests', '/self-update'];

export function isLocalOnlyRoute(route: string): boolean {
  const clean = route.split('?')[0];
  return LOCAL_ONLY_ROUTE_PREFIXES.some((p) => clean === p || clean.startsWith(`${p}/`));
}

// ---------------------------------------------------------------------------
// E2EE Relay Tunnel Client (1 per remote relay host)
// ---------------------------------------------------------------------------

class RelayHostTunnel {
  private readonly host: RemoteHostConfig;
  private readonly clientIdentity: ClientE2eeIdentity;
  private readonly onStatusChange: (status: HostRuntimeStatus) => void;

  private ws: WebSocket | null = null;
  private aesKey: CryptoKey | null = null;
  private reassembler = new ChunkReassembler();
  private authenticated = false;
  private authFailed = false;
  private daemonOnline = false;
  private disposed = false;
  private reconnectDelayMs = 1000;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private connectPromise: Promise<void> | null = null;
  private authResolvers: Array<{ resolve: () => void; reject: (err: Error) => void }> = [];

  private readonly pendingReqs = new Map<
    string,
    {
      resolve: (res: Response) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  private readonly sseStreams = new Map<string, { path: string; handlers: SseHandlers }>();

  private status: HostRuntimeStatus;

  constructor(
    host: RemoteHostConfig,
    clientIdentity: ClientE2eeIdentity,
    onStatusChange: (status: HostRuntimeStatus) => void,
  ) {
    this.host = host;
    this.clientIdentity = clientIdentity;
    this.onStatusChange = onStatusChange;
    this.status = {
      hostId: host.id,
      state: 'offline',
      lastCheckedAt: Date.now(),
    };
  }

  getStatus(): HostRuntimeStatus {
    return this.status;
  }

  private emitStatus(patch: Partial<HostRuntimeStatus>): void {
    this.status = {
      ...this.status,
      ...patch,
      hostId: this.host.id,
      lastCheckedAt: Date.now(),
    };
    this.onStatusChange(this.status);
  }

  ensureConnected(): Promise<void> {
    if (this.disposed) return Promise.reject(new Error('Host tunnel disposed'));
    if (this.authenticated && this.ws?.readyState === WebSocket.OPEN) {
      return Promise.resolve();
    }
    if (this.connectPromise) return this.connectPromise;

    this.connectPromise = new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error(`Timed out connecting to ${this.host.name} via relay`));
      }, 12_000);

      this.authResolvers.push({
        resolve: () => {
          clearTimeout(timeout);
          resolve();
        },
        reject: (err) => {
          clearTimeout(timeout);
          reject(err);
        },
      });

      if (!this.ws || this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING) {
        void this.openSocket();
      }
    }).finally(() => {
      this.connectPromise = null;
    });

    return this.connectPromise;
  }

  reconnect(): void {
    if (this.disposed) return;
    this.authFailed = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.ws) {
      try {
        this.ws.close(1000, 'Manual reconnect');
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.authenticated = false;
    void this.openSocket();
  }

  dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    for (const req of this.pendingReqs.values()) {
      clearTimeout(req.timer);
      req.reject(new Error('Host disconnected'));
    }
    this.pendingReqs.clear();
    this.sseStreams.clear();
    if (this.ws) {
      try {
        this.ws.close(1000, 'Disposed');
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  private async openSocket(): Promise<void> {
    if (this.disposed) return;
    if (!this.host.relayUrl || !this.host.hostPubKey) {
      this.emitStatus({ state: 'error', error: 'Missing relayUrl or hostPubKey' });
      this.rejectAuthWaiters(new Error('Missing relayUrl or hostPubKey'));
      return;
    }

    this.emitStatus({ state: 'connecting', error: undefined });

    try {
      if (!this.aesKey) {
        this.aesKey = await deriveSharedAesKey(
          this.clientIdentity.keyPair.privateKeyJwk,
          this.host.hostPubKey,
          this.host.nodeId,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'E2EE key derivation failed';
      this.emitStatus({ state: 'error', error: msg });
      this.rejectAuthWaiters(new Error(msg));
      return;
    }

    let wsUrl = normalizeRelayWsUrl(
      this.host.relayUrl,
      `/ws/client/${encodeURIComponent(this.host.nodeId)}?clientId=${encodeURIComponent(this.clientIdentity.clientId)}`,
    );
    if (this.host.relayToken) {
      wsUrl += `&relayToken=${encodeURIComponent(this.host.relayToken)}`;
    }

    const ws = new WebSocket(wsUrl);
    this.ws = ws;
    this.reassembler = new ChunkReassembler();

    ws.addEventListener('open', () => {
      this.reconnectDelayMs = 1000;
      const reg: RelayWireMessage = {
        op: 'register_client',
        nodeId: this.host.nodeId,
        clientId: this.clientIdentity.clientId,
        clientPubKey: this.clientIdentity.keyPair.publicKeyB64,
      };
      this.sendRaw(reg);
      this.startHeartbeat();
    });

    ws.addEventListener('message', (ev) => {
      const text = typeof ev.data === 'string' ? ev.data : new TextDecoder().decode(ev.data as ArrayBuffer);
      void this.handleWireMessage(text);
    });

    ws.addEventListener('close', () => {
      const wasAuth = this.authenticated;
      this.authenticated = false;
      this.daemonOnline = false;
      this.stopHeartbeat();
      if (!this.disposed) {
        this.emitStatus({ state: 'offline', daemonOnline: false });
        if (!wasAuth) {
          this.rejectAuthWaiters(new Error('Relay connection closed before auth'));
        }
        for (const [reqId, pending] of this.pendingReqs.entries()) {
          clearTimeout(pending.timer);
          pending.reject(new Error('Relay disconnected'));
          this.pendingReqs.delete(reqId);
        }
        this.scheduleReconnect();
      }
    });

    ws.addEventListener('error', () => {
      // close event handles cleanup & reconnect
    });
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.authFailed) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const delay = this.reconnectDelayMs;
    this.reconnectDelayMs = Math.min(30_000, Math.round(this.reconnectDelayMs * 1.7));
    this.reconnectTimer = setTimeout(() => {
      void this.openSocket();
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.pingTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        // Plain "ping" is handled by Cloudflare edge auto-response without waking the DO ($0 idle)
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

  private resolveAuthWaiters(): void {
    const list = this.authResolvers.splice(0);
    for (const w of list) w.resolve();
  }

  private rejectAuthWaiters(err: Error): void {
    const list = this.authResolvers.splice(0);
    for (const w of list) w.reject(err);
  }

  private sendRaw(msg: RelayWireMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(msg));
    } catch {
      // ignore
    }
  }

  private async sendEncrypted(msg: TunnelInnerMessage, includePubKey = false): Promise<void> {
    if (!this.aesKey) throw new Error('E2EE key not ready');
    const frames = await encryptTunnelMessage(
      this.aesKey,
      msg,
      'client',
      this.clientIdentity.clientId,
      includePubKey ? this.clientIdentity.keyPair.publicKeyB64 : undefined,
    );
    for (const f of frames) {
      this.sendRaw(f);
    }
  }

  private async sendAuth(): Promise<void> {
    await this.sendEncrypted(
      {
        t: 'auth',
        clientId: this.clientIdentity.clientId,
        clientName: this.clientIdentity.clientName,
        clientPubKey: this.clientIdentity.keyPair.publicKeyB64,
        pairSecret: this.host.pairSecret,
      },
      true,
    );
  }

  private async handleWireMessage(rawText: string): Promise<void> {
    if (rawText === 'pong') return;
    let wire: RelayWireMessage;
    try {
      wire = JSON.parse(rawText) as RelayWireMessage;
    } catch {
      return;
    }

    if (wire.op === 'client_registered') {
      this.daemonOnline = wire.daemonOnline;
      if (wire.daemonOnline) {
        await this.sendAuth();
      } else {
        this.emitStatus({
          state: 'offline',
          daemonOnline: false,
          error: 'Host daemon is offline',
        });
        this.rejectAuthWaiters(new Error(`${this.host.name} daemon is offline`));
      }
      return;
    }

    if (wire.op === 'daemon_status') {
      this.daemonOnline = wire.online;
      if (wire.online && !this.authenticated) {
        await this.sendAuth();
      } else if (!wire.online) {
        this.authenticated = false;
        this.emitStatus({ state: 'offline', daemonOnline: false, error: 'Host daemon went offline' });
      }
      return;
    }

    if (wire.op === 'error') {
      this.emitStatus({ state: 'error', error: wire.message });
      this.rejectAuthWaiters(new Error(wire.message));
      return;
    }

    if (wire.op !== 'e2ee' || !this.aesKey) return;

    let inner: TunnelInnerMessage | null = null;
    try {
      inner = await this.reassembler.decryptFrame(this.aesKey, wire);
    } catch {
      return;
    }
    if (!inner) return;

    if (inner.t === 'auth_ok') {
      this.authenticated = true;
      this.daemonOnline = true;
      this.emitStatus({
        state: 'online',
        daemonOnline: true,
        version: inner.version,
        platform: inner.platform,
        error: undefined,
      });
      this.resolveAuthWaiters();

      // Measure initial RTT once on connect (subsequent updates happen on 25s heartbeat)
      void this.sendEncrypted({ t: 'ping', ts: Date.now() }).catch(() => {});

      // Re-open any active SSE subscriptions transparently
      for (const [streamId, sub] of this.sseStreams.entries()) {
        void this.sendEncrypted({ t: 'sse_open', streamId, path: sub.path });
        sub.handlers.onOpen?.();
      }
      return;
    }

    if (inner.t === 'auth_err') {
      this.authenticated = false;
      this.authFailed = true;
      this.emitStatus({ state: 'error', error: inner.message });
      this.rejectAuthWaiters(new Error(inner.message));
      return;
    }

    if (inner.t === 'pong') {
      const rtt = Math.max(1, Date.now() - inner.ts);
      this.emitStatus({ latencyMs: rtt });
      return;
    }

    if (inner.t === 'http_res') {
      const pending = this.pendingReqs.get(inner.reqId);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pendingReqs.delete(inner.reqId);
      const headers = new Headers(inner.headers || {});
      const bodyInit: BodyInit =
        inner.bodyEncoding === 'base64'
          ? (base64ToBytes(inner.body).buffer as ArrayBuffer)
          : inner.body;
      pending.resolve(new Response(bodyInit, { status: inner.status, headers }));
      return;
    }

    if (inner.t === 'sse_event') {
      const sub = this.sseStreams.get(inner.streamId);
      if (sub) {
        sub.handlers.onMessage(inner.data, inner.event);
      }
      return;
    }

    if (inner.t === 'sse_close') {
      const sub = this.sseStreams.get(inner.streamId);
      if (sub) {
        sub.handlers.onError?.(inner.reason);
      }
      return;
    }
  }

  async fetch(fullPath: string, init?: RequestInit): Promise<Response> {
    await this.ensureConnected();

    const reqId = `r_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const method = (init?.method || 'GET').toUpperCase();
    const headers: Record<string, string> = {};
    if (init?.headers) {
      new Headers(init.headers).forEach((v, k) => {
        headers[k] = v;
      });
    }

    let body: string | undefined;
    if (typeof init?.body === 'string') {
      body = init.body;
    } else if (init?.body instanceof URLSearchParams) {
      body = init.body.toString();
    }

    return new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingReqs.delete(reqId);
        reject(new Error(`Request timeout (${method} ${fullPath})`));
      }, 45_000);

      this.pendingReqs.set(reqId, {
        resolve,
        reject,
        timer,
      });

      void this.sendEncrypted({
        t: 'http_req',
        reqId,
        method,
        path: fullPath,
        headers,
        body,
      }).catch((err) => {
        clearTimeout(timer);
        this.pendingReqs.delete(reqId);
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    });
  }

  subscribeSse(fullPath: string, handlers: SseHandlers): SseSubscription {
    const streamId = `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    this.sseStreams.set(streamId, { path: fullPath, handlers });

    void this.ensureConnected()
      .then(async () => {
        if (!this.sseStreams.has(streamId)) return;
        await this.sendEncrypted({ t: 'sse_open', streamId, path: fullPath });
        handlers.onOpen?.();
      })
      .catch((err) => {
        handlers.onError?.(err);
      });

    return {
      close: () => {
        if (!this.sseStreams.has(streamId)) return;
        this.sseStreams.delete(streamId);
        if (this.authenticated) {
          void this.sendEncrypted({ t: 'sse_close', streamId }).catch(() => {});
        }
      },
    };
  }
}

// ---------------------------------------------------------------------------
// Global Host Transport Manager (singleton used by api.ts & UI)
// ---------------------------------------------------------------------------

type StatusListener = (statuses: Record<string, HostRuntimeStatus>) => void;

class HostTransportManager {
  private localServerBase = '';
  private localSessionToken = '';
  private activeHostId = 'local';
  private clientIdentity: ClientE2eeIdentity | null = null;
  private readonly hosts = new Map<string, RemoteHostConfig>();
  private readonly relayTunnels = new Map<string, RelayHostTunnel>();
  private readonly statuses = new Map<string, HostRuntimeStatus>();
  private readonly listeners = new Set<StatusListener>();

  setLocalConfig(base: string, token: string): void {
    this.localServerBase = base;
    this.localSessionToken = token;
    this.statuses.set('local', {
      hostId: 'local',
      state: 'online',
      latencyMs: 1,
      lastCheckedAt: Date.now(),
    });
  }

  getActiveHostId(): string {
    return this.activeHostId;
  }

  setActiveHostId(hostId: string): void {
    if (hostId !== 'local' && !this.hosts.has(hostId)) {
      this.activeHostId = 'local';
      return;
    }
    this.activeHostId = hostId;
  }

  getHost(hostId: string): RemoteHostConfig | null {
    return this.hosts.get(hostId) ?? null;
  }

  listConfiguredRemoteHosts(): RemoteHostConfig[] {
    return Array.from(this.hosts.values());
  }

  configureHosts(hosts: RemoteHostConfig[], clientIdentity: ClientE2eeIdentity | null): void {
    this.clientIdentity = clientIdentity;
    const nextIds = new Set(hosts.map((h) => h.id));

    // Dispose removed tunnels
    for (const [id, tunnel] of this.relayTunnels.entries()) {
      if (!nextIds.has(id)) {
        tunnel.dispose();
        this.relayTunnels.delete(id);
        this.statuses.delete(id);
      }
    }

    this.hosts.clear();
    for (const h of hosts) {
      this.hosts.set(h.id, h);
      if (h.transport === 'relay' && clientIdentity && !this.relayTunnels.has(h.id)) {
        const tunnel = new RelayHostTunnel(h, clientIdentity, (st) => {
          this.statuses.set(h.id, st);
          this.notifyStatusListeners();
        });
        this.relayTunnels.set(h.id, tunnel);
        // Kick off background connection so status badge updates promptly
        void tunnel.ensureConnected().catch(() => {});
      } else if (h.transport === 'direct' && !this.statuses.has(h.id)) {
        this.statuses.set(h.id, {
          hostId: h.id,
          state: 'connecting',
          lastCheckedAt: Date.now(),
        });
        void this.probeHost(h.id);
      }
    }

    if (this.activeHostId !== 'local' && !this.hosts.has(this.activeHostId)) {
      this.activeHostId = 'local';
    }
    this.notifyStatusListeners();
  }

  subscribeStatus(listener: StatusListener): () => void {
    this.listeners.add(listener);
    listener(this.getStatusMap());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getStatusMap(): Record<string, HostRuntimeStatus> {
    const out: Record<string, HostRuntimeStatus> = {};
    for (const [k, v] of this.statuses.entries()) out[k] = v;
    return out;
  }

  private notifyStatusListeners(): void {
    const snap = this.getStatusMap();
    for (const l of this.listeners) l(snap);
  }

  async probeHost(hostId: string): Promise<HostRuntimeStatus> {
    if (hostId === 'local') {
      const st: HostRuntimeStatus = {
        hostId: 'local',
        state: 'online',
        latencyMs: 1,
        lastCheckedAt: Date.now(),
      };
      this.statuses.set('local', st);
      this.notifyStatusListeners();
      return st;
    }

    const host = this.hosts.get(hostId);
    if (!host) {
      return { hostId, state: 'offline', error: 'Unknown host', lastCheckedAt: Date.now() };
    }

    if (host.transport === 'relay') {
      const tunnel = this.relayTunnels.get(hostId);
      if (!tunnel) {
        return { hostId, state: 'error', error: 'Relay tunnel not initialized', lastCheckedAt: Date.now() };
      }
      try {
        const t0 = performance.now();
        const res = await tunnel.fetch(`${API_BASE}/host/info`);
        const rtt = Math.max(1, Math.round(performance.now() - t0));
        if (res.ok) {
          const info = (await res.json()) as { version?: string; platform?: string };
          const st: HostRuntimeStatus = {
            hostId,
            state: 'online',
            daemonOnline: true,
            latencyMs: rtt,
            version: info.version,
            platform: info.platform,
            lastCheckedAt: Date.now(),
          };
          this.statuses.set(hostId, st);
          this.notifyStatusListeners();
          return st;
        }
        const st: HostRuntimeStatus = {
          hostId,
          state: 'error',
          error: `HTTP ${res.status}`,
          lastCheckedAt: Date.now(),
        };
        this.statuses.set(hostId, st);
        this.notifyStatusListeners();
        return st;
      } catch (err) {
        const st: HostRuntimeStatus = {
          hostId,
          state: 'offline',
          error: err instanceof Error ? err.message : 'Unreachable',
          lastCheckedAt: Date.now(),
        };
        this.statuses.set(hostId, st);
        this.notifyStatusListeners();
        return st;
      }
    }

    // Direct transport probe
    try {
      const t0 = performance.now();
      const res = await this.fetch(hostId, '/host/info');
      const rtt = Math.max(1, Math.round(performance.now() - t0));
      if (res.ok) {
        const info = (await res.json()) as { version?: string; platform?: string };
        const st: HostRuntimeStatus = {
          hostId,
          state: 'online',
          latencyMs: rtt,
          version: info.version,
          platform: info.platform,
          lastCheckedAt: Date.now(),
        };
        this.statuses.set(hostId, st);
        this.notifyStatusListeners();
        return st;
      }
      const st: HostRuntimeStatus = {
        hostId,
        state: 'error',
        error: `HTTP ${res.status}`,
        lastCheckedAt: Date.now(),
      };
      this.statuses.set(hostId, st);
      this.notifyStatusListeners();
      return st;
    } catch (err) {
      const st: HostRuntimeStatus = {
        hostId,
        state: 'offline',
        error: err instanceof Error ? err.message : 'Unreachable',
        lastCheckedAt: Date.now(),
      };
      this.statuses.set(hostId, st);
      this.notifyStatusListeners();
      return st;
    }
  }

  reconnectHost(hostId: string): void {
    const tunnel = this.relayTunnels.get(hostId);
    if (tunnel) {
      tunnel.reconnect();
    } else {
      void this.probeHost(hostId);
    }
  }

  fetch(hostId: string, route: string, init?: RequestInit): Promise<Response> {
    if (hostId === 'local' || isLocalOnlyRoute(route)) {
      const headers = new Headers(init?.headers);
      if (this.localSessionToken) {
        headers.set('x-vibeness-token', this.localSessionToken);
      }
      return fetch(`${this.localServerBase}${API_BASE}${route}`, { ...init, headers });
    }

    const host = this.hosts.get(hostId);
    if (!host) {
      return Promise.reject(new Error(`Unknown host: ${hostId}`));
    }

    if (host.transport === 'direct') {
      const headers = new Headers(init?.headers);
      if (host.directToken) {
        headers.set('x-vibeness-token', host.directToken);
      }
      const base = (host.directUrl || '').replace(/\/+$/, '');
      return fetch(`${base}${API_BASE}${route}`, { ...init, headers });
    }

    const tunnel = this.relayTunnels.get(hostId);
    if (!tunnel) {
      return Promise.reject(new Error(`Relay tunnel not initialized for ${host.name}`));
    }
    return tunnel.fetch(`${API_BASE}${route}`, init);
  }

  subscribeSse(hostId: string, route: string, handlers: SseHandlers): SseSubscription {
    if (hostId === 'local' || isLocalOnlyRoute(route)) {
      const sep = route.includes('?') ? '&' : '?';
      const base = `${this.localServerBase}${API_BASE}${route}`;
      const url = this.localSessionToken
        ? `${base}${sep}token=${encodeURIComponent(this.localSessionToken)}`
        : base;
      const es = new EventSource(url);
      es.onopen = () => handlers.onOpen?.();
      es.onmessage = (ev) => handlers.onMessage(ev.data);
      es.onerror = (ev) => handlers.onError?.(ev);
      return { close: () => es.close() };
    }

    const host = this.hosts.get(hostId);
    if (!host) {
      handlers.onError?.(new Error(`Unknown host: ${hostId}`));
      return { close: () => {} };
    }

    if (host.transport === 'direct') {
      const sep = route.includes('?') ? '&' : '?';
      const base = `${(host.directUrl || '').replace(/\/+$/, '')}${API_BASE}${route}`;
      const url = host.directToken
        ? `${base}${sep}token=${encodeURIComponent(host.directToken)}`
        : base;
      const es = new EventSource(url);
      es.onopen = () => handlers.onOpen?.();
      es.onmessage = (ev) => handlers.onMessage(ev.data);
      es.onerror = (ev) => handlers.onError?.(ev);
      return { close: () => es.close() };
    }

    const tunnel = this.relayTunnels.get(hostId);
    if (!tunnel) {
      handlers.onError?.(new Error(`Relay tunnel not initialized for ${host.name}`));
      return { close: () => {} };
    }
    return tunnel.subscribeSse(`${API_BASE}${route}`, handlers);
  }
}

export const hostTransport = new HostTransportManager();
