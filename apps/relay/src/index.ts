/**
 * Vibeness Relay — Zero-Knowledge E2EE WebSocket Relay
 *
 * Runs on Cloudflare Workers + Durable Objects with WebSocket Hibernation API:
 * - 1 Durable Object (HostRoom) per `nodeId`
 * - Idle hosts incur $0 duration charges while keeping their WSS socket open
 * - Relay NEVER sees plaintext prompts, code, terminal I/O, or harness keys
 * - Only forwards opaque AES-256-GCM frames between daemon <-> paired clients
 */

export interface Env {
  HOST_ROOM: DurableObjectNamespace;
  RELAY_AUTH_MODE?: string;
  RELAY_ACCESS_TOKEN?: string;
  MAX_CLIENTS_PER_HOST?: string;
  MAX_FRAME_BYTES?: string;
}

interface SocketAttachment {
  role: 'daemon' | 'client';
  nodeId: string;
  clientId?: string;
  pubKey?: string;
  /** `Origin` of the upgrade request. Browsers do not let a page change it. */
  origin?: string;
  connectedAt: number;
}

interface StoredDaemonMeta {
  nodeId: string;
  daemonSecretHash: string;
  hostPubKey: string;
  name?: string;
  version?: string;
  platform?: string;
  updatedAt: number;
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function corsHeaders(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Relay-Token',
  };
}

function safeSend(ws: WebSocket, payload: unknown): boolean {
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export class HostRoom implements DurableObject {
  private readonly ctx: DurableObjectState;
  private readonly env: Env;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
    // Zero-wakeup keepalive: Cloudflare edge replies "pong" to "ping" without waking the DO
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  private getMaxClients(): number {
    return Math.max(1, Number(this.env.MAX_CLIENTS_PER_HOST || 12));
  }

  private getMaxFrameBytes(): number {
    return Math.max(65536, Number(this.env.MAX_FRAME_BYTES || 524288));
  }

  private getSocketsByRole(role: 'daemon' | 'client'): WebSocket[] {
    return this.ctx.getWebSockets(role);
  }

  private getDaemonSocket(): WebSocket | null {
    const daemons = this.getSocketsByRole('daemon');
    return daemons.length > 0 ? daemons[daemons.length - 1] : null;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/status') {
      const daemon = this.getDaemonSocket();
      const clients = this.getSocketsByRole('client');
      const meta = (await this.ctx.storage.get<StoredDaemonMeta>('daemon_meta')) || null;
      return Response.json(
        {
          ok: true,
          daemonOnline: Boolean(daemon),
          clientCount: clients.length,
          hostName: meta?.name ?? null,
          version: meta?.version ?? null,
          platform: meta?.platform ?? null,
        },
        { headers: corsHeaders() },
      );
    }

    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426, headers: corsHeaders() });
    }

    const role = url.searchParams.get('role') === 'daemon' ? 'daemon' : 'client';
    const nodeId = url.searchParams.get('nodeId') || '';
    const clientId = url.searchParams.get('clientId') || undefined;

    if (!nodeId) {
      return new Response('Missing nodeId', { status: 400, headers: corsHeaders() });
    }

    if (role === 'client') {
      const existing = this.getSocketsByRole('client');
      if (existing.length >= this.getMaxClients()) {
        return new Response('Too many clients connected to this host', {
          status: 429,
          headers: corsHeaders(),
        });
      }
    }

    const pair = new WebSocketPair();
    const [clientSide, serverSide] = Object.values(pair);

    const attachment: SocketAttachment = {
      role,
      nodeId,
      clientId,
      origin: request.headers.get('Origin') ?? undefined,
      connectedAt: Date.now(),
    };

    // Accept via WebSocket Hibernation API with role tag (+ clientId tag when client)
    const tags = role === 'client' && clientId ? [role, `client:${clientId}`] : [role];
    this.ctx.acceptWebSocket(serverSide, tags);
    serverSide.serializeAttachment(attachment);

    return new Response(null, { status: 101, webSocket: clientSide });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const text = typeof message === 'string' ? message : new TextDecoder().decode(message);
    if (text.length > this.getMaxFrameBytes()) {
      safeSend(ws, { op: 'error', code: 'FRAME_TOO_LARGE', message: 'Frame exceeds relay limit' });
      return;
    }

    let data: Record<string, unknown>;
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      safeSend(ws, { op: 'error', code: 'BAD_JSON', message: 'Invalid JSON frame' });
      return;
    }

    const op = typeof data.op === 'string' ? data.op : '';
    const att = (ws.deserializeAttachment() as SocketAttachment | null) || null;
    if (!att) {
      ws.close(1008, 'Missing socket attachment');
      return;
    }

    if (op === 'ping') {
      safeSend(ws, { op: 'pong', ts: typeof data.ts === 'number' ? data.ts : Date.now() });
      return;
    }

    // 1. Daemon registration
    if (op === 'register_daemon') {
      if (att.role !== 'daemon') {
        safeSend(ws, { op: 'error', code: 'FORBIDDEN', message: 'Not a daemon socket' });
        return;
      }
      const nodeId = String(data.nodeId || att.nodeId);
      const daemonSecret = String(data.daemonSecret || '');
      const hostPubKey = String(data.hostPubKey || '');
      if (!nodeId || !daemonSecret || !hostPubKey) {
        safeSend(ws, { op: 'error', code: 'INVALID_REGISTER', message: 'Missing daemon credentials' });
        return;
      }

      const secretHash = await sha256Hex(daemonSecret);
      const existingMeta = await this.ctx.storage.get<StoredDaemonMeta>('daemon_meta');
      if (existingMeta && existingMeta.daemonSecretHash !== secretHash) {
        safeSend(ws, {
          op: 'error',
          code: 'NODE_SECRET_MISMATCH',
          message: 'Another daemon already owns this nodeId',
        });
        ws.close(1008, 'Secret mismatch');
        return;
      }

      const meta = (data.meta && typeof data.meta === 'object' ? data.meta : {}) as {
        name?: string;
        version?: string;
        platform?: string;
      };
      await this.ctx.storage.put<StoredDaemonMeta>('daemon_meta', {
        nodeId,
        daemonSecretHash: secretHash,
        hostPubKey,
        name: meta.name,
        version: meta.version,
        platform: meta.platform,
        updatedAt: Date.now(),
      });

      // Kick any stale daemon sockets so only the newest daemon connection stays active
      for (const other of this.getSocketsByRole('daemon')) {
        if (other !== ws) {
          try {
            other.close(1000, 'Replaced by newer daemon connection');
          } catch {
            // ignore
          }
        }
      }

      att.pubKey = hostPubKey;
      ws.serializeAttachment(att);
      safeSend(ws, { op: 'daemon_registered', nodeId, ok: true });

      // Notify connected clients that daemon is online
      for (const clientWs of this.getSocketsByRole('client')) {
        safeSend(clientWs, { op: 'daemon_status', nodeId, online: true });
      }
      return;
    }

    // 2. Client registration
    if (op === 'register_client') {
      if (att.role !== 'client') {
        safeSend(ws, { op: 'error', code: 'FORBIDDEN', message: 'Not a client socket' });
        return;
      }
      const clientId = String(data.clientId || att.clientId || '');
      const clientPubKey = String(data.clientPubKey || '');
      if (!clientId || !clientPubKey) {
        safeSend(ws, { op: 'error', code: 'INVALID_REGISTER', message: 'Missing clientId or clientPubKey' });
        return;
      }
      att.clientId = clientId;
      att.pubKey = clientPubKey;
      ws.serializeAttachment(att);

      const daemon = this.getDaemonSocket();
      const meta = await this.ctx.storage.get<StoredDaemonMeta>('daemon_meta');
      safeSend(ws, {
        op: 'client_registered',
        nodeId: att.nodeId,
        clientId,
        daemonOnline: Boolean(daemon),
        hostPubKey: meta?.hostPubKey,
      });
      return;
    }

    // 3. Zero-knowledge E2EE forwarding
    if (op === 'e2ee') {
      if (att.role === 'client') {
        const daemon = this.getDaemonSocket();
        if (!daemon) {
          safeSend(ws, { op: 'daemon_status', nodeId: att.nodeId, online: false });
          return;
        }
        // Stamp the authoritative clientId and website; an undefined origin drops a claimed one
        const forwarded = { ...data, from: 'client', clientId: att.clientId, origin: att.origin };
        safeSend(daemon, forwarded);
        return;
      }

      if (att.role === 'daemon') {
        const targetClientId = typeof data.clientId === 'string' ? data.clientId : '';
        if (!targetClientId) return;
        const targets = this.ctx.getWebSockets(`client:${targetClientId}`);
        for (const targetWs of targets) {
          safeSend(targetWs, { ...data, from: 'daemon', clientId: targetClientId });
        }
        return;
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const att = (ws.deserializeAttachment() as SocketAttachment | null) || null;
    if (!att) return;

    if (att.role === 'daemon') {
      const remaining = this.getSocketsByRole('daemon').filter((s) => s !== ws);
      if (remaining.length === 0) {
        for (const clientWs of this.getSocketsByRole('client')) {
          safeSend(clientWs, { op: 'daemon_status', nodeId: att.nodeId, online: false });
        }
      }
    } else if (att.role === 'client' && att.clientId) {
      const daemon = this.getDaemonSocket();
      if (daemon) {
        safeSend(daemon, { op: 'client_disconnected', clientId: att.clientId });
      }
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    const url = new URL(request.url);

    if (url.pathname === '/' || url.pathname === '/health') {
      return Response.json(
        {
          ok: true,
          service: 'vibeness-relay',
          version: '0.1.0',
          e2ee: 'ecdh-p256-aes-256-gcm',
        },
        { headers: corsHeaders() },
      );
    }

    // Optional access token check for private self-hosted deployments
    if (env.RELAY_AUTH_MODE === 'token' && env.RELAY_ACCESS_TOKEN) {
      const token =
        request.headers.get('x-relay-token') ||
        url.searchParams.get('relayToken') ||
        '';
      if (token !== env.RELAY_ACCESS_TOKEN) {
        return new Response('Unauthorized relay access', { status: 401, headers: corsHeaders() });
      }
    }

    // Routes:
    //   GET /ws/daemon/:nodeId
    //   GET /ws/client/:nodeId?clientId=...
    //   GET /status/:nodeId
    const daemonMatch = url.pathname.match(/^\/ws\/daemon\/([a-zA-Z0-9_-]{4,64})$/);
    if (daemonMatch) {
      const nodeId = daemonMatch[1];
      const id = env.HOST_ROOM.idFromName(nodeId);
      const stub = env.HOST_ROOM.get(id);
      const forwardUrl = new URL(request.url);
      forwardUrl.pathname = '/ws';
      forwardUrl.searchParams.set('role', 'daemon');
      forwardUrl.searchParams.set('nodeId', nodeId);
      return stub.fetch(new Request(forwardUrl.toString(), request));
    }

    const clientMatch = url.pathname.match(/^\/ws\/client\/([a-zA-Z0-9_-]{4,64})$/);
    if (clientMatch) {
      const nodeId = clientMatch[1];
      const clientId = url.searchParams.get('clientId') || crypto.randomUUID();
      const id = env.HOST_ROOM.idFromName(nodeId);
      const stub = env.HOST_ROOM.get(id);
      const forwardUrl = new URL(request.url);
      forwardUrl.pathname = '/ws';
      forwardUrl.searchParams.set('role', 'client');
      forwardUrl.searchParams.set('nodeId', nodeId);
      forwardUrl.searchParams.set('clientId', clientId);
      return stub.fetch(new Request(forwardUrl.toString(), request));
    }

    const statusMatch = url.pathname.match(/^\/status\/([a-zA-Z0-9_-]{4,64})$/);
    if (statusMatch) {
      const nodeId = statusMatch[1];
      const id = env.HOST_ROOM.idFromName(nodeId);
      const stub = env.HOST_ROOM.get(id);
      return stub.fetch(new Request('https://internal/status'));
    }

    return new Response('Not found', { status: 404, headers: corsHeaders() });
  },
};
