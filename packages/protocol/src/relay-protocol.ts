/**
 * Vibeness E2EE Relay Protocol (v1)
 *
 * Zero-dependency WebCrypto implementation (works identically in Bun, browsers,
 * Tauri WebView on macOS/iOS/Android, and Cloudflare Workers).
 *
 * Security model:
 * - Each `vibenessd` host has a long-lived ECDH P-256 identity keypair.
 * - Each client (desktop/mobile) has a long-lived ECDH P-256 identity keypair.
 * - Pairing transfers `{ nodeId, relayUrl?, directUrl?, hostPubKey, pairSecret, name }`
 *   encoded as `vb1:<base64url(json)>` (copyable string + terminal QR code).
 * - Session key derivation:
 *     sharedBits = ECDH(localPrivKey, peerPubKey)
 *     aesKey = HKDF-SHA256(sharedBits, salt = sessionId, info = "vibeness-e2ee-v1")
 * - Every message between client and daemon is encrypted with AES-256-GCM
 *   using a random 96-bit IV. The Cloudflare Relay Durable Object ONLY sees
 *   opaque routing envelopes `{ op: 'forward', ... }` with base64 ciphertext.
 * - Large payloads (> 180 KiB) are transparently split into chunks so we never
 *   hit Cloudflare Durable Objects' 1 MiB WebSocket frame limit.
 */

export const PAIRING_PREFIX = 'vb1:';
export const MAX_CHUNK_RAW_BYTES = 180 * 1024; // ~240 KiB after base64, well below 1 MiB DO limit

export type HostTransportMode = 'local' | 'direct' | 'relay';

export interface PairingTokenPayload {
  v: 1;
  mode: 'relay' | 'direct';
  nodeId: string;
  name: string;
  /** Relay WebSocket base URL, e.g. wss://relay.vibeness.dev */
  relayUrl?: string;
  /** Direct HTTP(S) base URL, e.g. https://vibeness.example.com */
  directUrl?: string;
  /** Base64url-encoded raw/SPKI P-256 public key of the host (for E2EE relay) */
  hostPubKey?: string;
  /** One-time or rotating pairing secret (for relay) or bearer token (for direct) */
  secret: string;
  /** Optional platform hint */
  platform?: string;
  /** Set in links for websites: they give a chat with the agent, not control of the host. */
  access?: 'guest';
}

export interface SerializedKeyPair {
  publicKeyB64: string; // SPKI base64url
  privateKeyJwk: JsonWebKey;
}

// ---------------------------------------------------------------------------
// Wire envelopes seen by the Relay (plaintext routing metadata ONLY)
// ---------------------------------------------------------------------------

export type RelayWireMessage =
  | {
      op: 'register_daemon';
      nodeId: string;
      daemonSecret: string;
      hostPubKey: string;
      meta?: { name?: string; version?: string; platform?: string };
    }
  | {
      op: 'daemon_registered';
      nodeId: string;
      ok: true;
    }
  | {
      op: 'register_client';
      nodeId: string;
      clientId: string;
      clientPubKey: string;
    }
  | {
      op: 'client_registered';
      nodeId: string;
      clientId: string;
      daemonOnline: boolean;
      hostPubKey?: string;
    }
  | {
      op: 'daemon_status';
      nodeId: string;
      online: boolean;
    }
  | {
      op: 'client_disconnected';
      clientId: string;
    }
  | {
      /** Encrypted E2EE frame routed between client <-> daemon */
      op: 'e2ee';
      from: 'client' | 'daemon';
      clientId: string;
      /** Sender's P-256 SPKI public key (base64url), included on initial auth/reconnect */
      senderPubKey?: string;
      /** Website of the client. Set by the relay from the browser's `Origin`, never by the client. */
      origin?: string;
      /** Random 12-byte IV, base64url */
      iv: string;
      /** AES-256-GCM ciphertext, base64 */
      ct: string;
      /** Optional chunk envelope for large messages */
      msgId?: string;
      chunkIdx?: number;
      chunkTotal?: number;
    }
  | {
      op: 'ping';
      ts: number;
    }
  | {
      op: 'pong';
      ts: number;
    }
  | {
      op: 'error';
      code: string;
      message: string;
    };

// ---------------------------------------------------------------------------
// Decrypted inner RPC frames (ONLY ever visible to Client and vibenessd)
// ---------------------------------------------------------------------------

/** Everything a website with a guest link can ask for. */
export type GuestRequestOp = 'send' | 'stop' | 'reset';

export interface GuestChatMessage {
  id: string;
  role: 'user' | 'assistant';
  status: 'running' | 'complete' | 'error';
  parts: Array<
    | { type: 'text'; text: string }
    | { type: 'tool'; kind: string; status: 'running' | 'complete' | 'error' }
  >;
}

export interface GuestChatState {
  /** `messages` is the whole chat; otherwise only new and changed messages, matched by id. */
  full: boolean;
  /** `waiting_approval`: the user has to answer in Vibeness, the website cannot. */
  status: 'idle' | 'running' | 'waiting_approval' | 'error';
  messages: GuestChatMessage[];
}

export type TunnelInnerMessage =
  | {
      t: 'auth';
      clientId: string;
      clientName: string;
      clientPubKey: string;
      pairSecret?: string;
    }
  | {
      t: 'auth_ok';
      nodeId: string;
      hostName: string;
      version: string;
      platform: string;
      paired: boolean;
      /** `guest` clients may only use the `guest_*` messages. */
      access?: 'full' | 'guest';
    }
  | {
      t: 'guest_req';
      reqId: string;
      op: GuestRequestOp;
      /** The message, for `send` */
      text?: string;
    }
  | {
      t: 'guest_res';
      reqId: string;
      ok: boolean;
      error?: string;
    }
  | {
      t: 'guest_state';
      state: GuestChatState;
    }
  | {
      t: 'auth_err';
      message: string;
    }
  | {
      t: 'http_req';
      reqId: string;
      method: string;
      /** Route path including query string, e.g. `/__vibeness/api/threads` */
      path: string;
      headers?: Record<string, string>;
      body?: string; // UTF-8 string or base64 when bodyEncoding === 'base64'
      bodyEncoding?: 'utf8' | 'base64';
    }
  | {
      t: 'http_res';
      reqId: string;
      status: number;
      headers?: Record<string, string>;
      body: string;
      bodyEncoding?: 'utf8' | 'base64';
    }
  | {
      t: 'sse_open';
      streamId: string;
      path: string;
    }
  | {
      t: 'sse_event';
      streamId: string;
      event?: string;
      data: string;
    }
  | {
      t: 'sse_close';
      streamId: string;
      reason?: string;
    }
  | {
      t: 'ping';
      ts: number;
    }
  | {
      t: 'pong';
      ts: number;
    };

// ---------------------------------------------------------------------------
// Base64 / Base64url helpers (browser + Bun compatible)
// ---------------------------------------------------------------------------

/** Structural view of Node/Bun's `Buffer`, so this package needs no Node typings. */
interface BufferLike {
  from(data: Uint8Array): { toString(encoding: 'base64'): string };
  from(data: string, encoding: 'base64'): Uint8Array;
}
const NativeBuffer = (globalThis as { Buffer?: BufferLike }).Buffer;

export function bytesToBase64(bytes: Uint8Array): string {
  if (NativeBuffer) {
    return NativeBuffer.from(bytes).toString('base64');
  }
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  if (NativeBuffer) {
    return new Uint8Array(NativeBuffer.from(b64, 'base64'));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64url.length % 4)) % 4);
  return base64ToBytes(padded);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  return ab;
}

// ---------------------------------------------------------------------------
// Pairing token encode / decode
// ---------------------------------------------------------------------------

export function encodePairingToken(payload: PairingTokenPayload): string {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  return `${PAIRING_PREFIX}${bytesToBase64Url(bytes)}`;
}

export function decodePairingToken(token: string): PairingTokenPayload {
  const trimmed = token.trim();
  if (!trimmed.startsWith(PAIRING_PREFIX)) {
    throw new Error('Invalid pairing token (must start with vb1:)');
  }
  const raw = trimmed.slice(PAIRING_PREFIX.length);
  const bytes = base64UrlToBytes(raw);
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<PairingTokenPayload>;
  if (parsed.v !== 1 || !parsed.nodeId || !parsed.secret || (parsed.mode !== 'relay' && parsed.mode !== 'direct')) {
    throw new Error('Malformed pairing token payload');
  }
  if (parsed.mode === 'relay' && (!parsed.relayUrl || !parsed.hostPubKey)) {
    throw new Error('Relay pairing token missing relayUrl or hostPubKey');
  }
  if (parsed.mode === 'direct' && !parsed.directUrl) {
    throw new Error('Direct pairing token missing directUrl');
  }
  return {
    v: 1,
    mode: parsed.mode,
    nodeId: parsed.nodeId,
    name: parsed.name || parsed.nodeId,
    relayUrl: parsed.relayUrl,
    directUrl: parsed.directUrl,
    hostPubKey: parsed.hostPubKey,
    secret: parsed.secret,
    platform: parsed.platform,
    ...(parsed.access === 'guest' ? { access: 'guest' as const } : {}),
  };
}

// ---------------------------------------------------------------------------
// WebCrypto E2EE primitives (ECDH P-256 + HKDF-SHA256 + AES-256-GCM)
// ---------------------------------------------------------------------------

export async function generateIdentityKeyPair(): Promise<SerializedKeyPair> {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey));
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return {
    publicKeyB64: bytesToBase64Url(spki),
    privateKeyJwk,
  };
}

export async function deriveSharedAesKey(
  localPrivateKeyJwk: JsonWebKey,
  peerPublicKeyB64: string,
  contextSalt: string,
): Promise<CryptoKey> {
  const privKey = await crypto.subtle.importKey(
    'jwk',
    localPrivateKeyJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );
  const peerPubBytes = base64UrlToBytes(peerPublicKeyB64);
  const pubKey = await crypto.subtle.importKey(
    'spki',
    toArrayBuffer(peerPubBytes),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

  const sharedBits = await crypto.subtle.deriveBits({ name: 'ECDH', public: pubKey }, privKey, 256);
  const hkdfKey = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);

  const salt = new TextEncoder().encode(contextSalt);
  const info = new TextEncoder().encode('vibeness-e2ee-v1');
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptTunnelMessage(
  aesKey: CryptoKey,
  msg: TunnelInnerMessage,
  from: 'client' | 'daemon',
  clientId: string,
  senderPubKey?: string,
): Promise<RelayWireMessage[]> {
  const raw = new TextEncoder().encode(JSON.stringify(msg));

  if (raw.byteLength <= MAX_CHUNK_RAW_BYTES) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, raw),
    );
    return [
      {
        op: 'e2ee',
        from,
        clientId,
        ...(senderPubKey ? { senderPubKey } : {}),
        iv: bytesToBase64Url(iv),
        ct: bytesToBase64(ct),
      },
    ];
  }

  // Split large payloads into encrypted chunks so each WS frame stays < 256 KiB
  const total = Math.ceil(raw.byteLength / MAX_CHUNK_RAW_BYTES);
  const msgId = `m_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const frames: RelayWireMessage[] = [];
  for (let i = 0; i < total; i++) {
    const slice = raw.subarray(i * MAX_CHUNK_RAW_BYTES, (i + 1) * MAX_CHUNK_RAW_BYTES);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(
      await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, slice),
    );
    frames.push({
      op: 'e2ee',
      from,
      clientId,
      ...(senderPubKey && i === 0 ? { senderPubKey } : {}),
      iv: bytesToBase64Url(iv),
      ct: bytesToBase64(ct),
      msgId,
      chunkIdx: i,
      chunkTotal: total,
    });
  }
  return frames;
}

export class ChunkReassembler {
  private readonly pending = new Map<
    string,
    { total: number; parts: Array<Uint8Array | null>; received: number; createdAt: number }
  >();

  async decryptFrame(
    aesKey: CryptoKey,
    frame: Extract<RelayWireMessage, { op: 'e2ee' }>,
  ): Promise<TunnelInnerMessage | null> {
    const iv = base64UrlToBytes(frame.iv);
    const ct = base64ToBytes(frame.ct);
    const plain = new Uint8Array(
      await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: toArrayBuffer(iv) },
        aesKey,
        toArrayBuffer(ct),
      ),
    );

    if (!frame.msgId || !frame.chunkTotal || frame.chunkTotal <= 1) {
      return JSON.parse(new TextDecoder().decode(plain)) as TunnelInnerMessage;
    }

    this.pruneStale();
    let entry = this.pending.get(frame.msgId);
    if (!entry) {
      entry = {
        total: frame.chunkTotal,
        parts: new Array<Uint8Array | null>(frame.chunkTotal).fill(null),
        received: 0,
        createdAt: Date.now(),
      };
      this.pending.set(frame.msgId, entry);
    }
    const idx = frame.chunkIdx ?? 0;
    if (idx < 0 || idx >= entry.total) return null;
    if (!entry.parts[idx]) {
      entry.parts[idx] = plain;
      entry.received += 1;
    }
    if (entry.received < entry.total) return null;

    this.pending.delete(frame.msgId);
    let totalLen = 0;
    for (const p of entry.parts) totalLen += p ? p.byteLength : 0;
    const joined = new Uint8Array(totalLen);
    let offset = 0;
    for (const p of entry.parts) {
      if (!p) continue;
      joined.set(p, offset);
      offset += p.byteLength;
    }
    return JSON.parse(new TextDecoder().decode(joined)) as TunnelInnerMessage;
  }

  private pruneStale(): void {
    const now = Date.now();
    for (const [k, v] of this.pending.entries()) {
      if (now - v.createdAt > 60_000) this.pending.delete(k);
    }
  }
}

export function normalizeRelayWsUrl(relayUrl: string, pathSuffix: string): string {
  const trimmed = relayUrl.trim().replace(/\/+$/, '');
  const wsBase = trimmed
    .replace(/^https:\/\//i, 'wss://')
    .replace(/^http:\/\//i, 'ws://');
  return `${wsBase}${pathSuffix}`;
}
