/**
 * HostsStore — Per-profile registry of remote Vibeness hosts (direct or E2EE relay)
 * plus persistent client E2EE identity for pairing with `vibenessd` daemons.
 */

import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  decodePairingToken,
  generateIdentityKeyPair,
  type HostTransportMode,
  type SerializedKeyPair,
} from '@vibeness/protocol';
import { getVibenessHome } from './profiles.ts';

export interface RemoteHostConfig {
  id: string;
  /** Daemon's nodeId (for relay routing / deduplication) */
  nodeId: string;
  name: string;
  transport: Exclude<HostTransportMode, 'local'>;
  /** Profile IDs that have access to this host (strict multi-tenant isolation) */
  profileIds: string[];
  /** Direct HTTP(S) base URL when transport === 'direct' */
  directUrl?: string;
  /** Direct bearer/session token when transport === 'direct' */
  directToken?: string;
  /** Relay WebSocket/HTTPS URL when transport === 'relay' */
  relayUrl?: string;
  /** Optional relay access token for private self-hosted relays */
  relayToken?: string;
  /** Host's P-256 SPKI public key (base64url) for E2EE */
  hostPubKey?: string;
  /** Pairing secret used on initial E2EE handshake */
  pairSecret?: string;
  /** Optional platform hint (e.g. linux/x64) */
  platform?: string;
  /** Optional accent color for host badge */
  color?: string;
  createdAt: number;
}

export interface ClientE2eeIdentity {
  clientId: string;
  clientName: string;
  keyPair: SerializedKeyPair;
}

interface HostsStoreData {
  clientIdentity: ClientE2eeIdentity;
  hosts: RemoteHostConfig[];
}

const HOST_BADGE_COLORS = ['#38bdf8', '#34d399', '#f59e0b', '#f472b6', '#a78bfa', '#fb7185'];

export class HostsStore {
  private readonly filePath: string;
  private data: HostsStoreData | null = null;

  constructor(homeDir = getVibenessHome()) {
    this.filePath = path.join(homeDir, 'hosts.json');
  }

  private async ensureLoaded(): Promise<HostsStoreData> {
    if (this.data) return this.data;

    if (existsSync(this.filePath)) {
      try {
        const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<HostsStoreData>;
        if (parsed.clientIdentity?.clientId && parsed.clientIdentity?.keyPair) {
          this.data = {
            clientIdentity: parsed.clientIdentity,
            hosts: Array.isArray(parsed.hosts) ? parsed.hosts : [],
          };
          return this.data;
        }
      } catch {
        // fall through and initialize
      }
    }

    const keyPair = await generateIdentityKeyPair();
    this.data = {
      clientIdentity: {
        clientId: `cli_${randomBytes(8).toString('hex')}`,
        clientName: os.hostname() || 'Vibeness Desktop',
        keyPair,
      },
      hosts: [],
    };
    this.save();
    return this.data;
  }

  private save(): void {
    if (!this.data) return;
    const dir = path.dirname(this.filePath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
  }

  async getClientIdentity(): Promise<ClientE2eeIdentity> {
    const d = await this.ensureLoaded();
    return d.clientIdentity;
  }

  async listHosts(profileId?: string): Promise<RemoteHostConfig[]> {
    const d = await this.ensureLoaded();
    if (!profileId) return [...d.hosts];
    return d.hosts.filter((h) => h.profileIds.includes(profileId));
  }

  async addFromPairingToken(
    pairingToken: string,
    profileId: string,
    opts?: { name?: string; relayToken?: string },
  ): Promise<RemoteHostConfig> {
    const d = await this.ensureLoaded();
    const parsed = decodePairingToken(pairingToken);
    if (parsed.access === 'guest') {
      throw new Error('This link is for a website. Ask for a pairing token to add a host.');
    }

    const existing = d.hosts.find((h) => h.nodeId === parsed.nodeId);
    if (existing) {
      if (!existing.profileIds.includes(profileId)) {
        existing.profileIds.push(profileId);
      }
      if (opts?.name?.trim()) existing.name = opts.name.trim();
      existing.transport = parsed.mode;
      if (parsed.mode === 'relay') {
        existing.relayUrl = parsed.relayUrl;
        existing.hostPubKey = parsed.hostPubKey;
        existing.pairSecret = parsed.secret;
        if (opts?.relayToken !== undefined) existing.relayToken = opts.relayToken || undefined;
      } else {
        existing.directUrl = parsed.directUrl;
        existing.directToken = parsed.secret;
      }
      if (parsed.platform) existing.platform = parsed.platform;
      this.save();
      return existing;
    }

    const host: RemoteHostConfig = {
      id: `host_${randomBytes(6).toString('hex')}`,
      nodeId: parsed.nodeId,
      name: opts?.name?.trim() || parsed.name || parsed.nodeId,
      transport: parsed.mode,
      profileIds: [profileId],
      ...(parsed.mode === 'relay'
        ? {
            relayUrl: parsed.relayUrl,
            hostPubKey: parsed.hostPubKey,
            pairSecret: parsed.secret,
            relayToken: opts?.relayToken || undefined,
          }
        : {
            directUrl: parsed.directUrl,
            directToken: parsed.secret,
          }),
      platform: parsed.platform,
      color: HOST_BADGE_COLORS[d.hosts.length % HOST_BADGE_COLORS.length],
      createdAt: Date.now(),
    };
    d.hosts.push(host);
    this.save();
    return host;
  }

  async addDirectHost(input: {
    name: string;
    directUrl: string;
    directToken: string;
    profileId: string;
    nodeId?: string;
    platform?: string;
  }): Promise<RemoteHostConfig> {
    const d = await this.ensureLoaded();
    const cleanUrl = input.directUrl.trim().replace(/\/+$/, '');
    if (!cleanUrl) throw new Error('Direct URL is required');
    const host: RemoteHostConfig = {
      id: `host_${randomBytes(6).toString('hex')}`,
      nodeId: input.nodeId || `direct_${randomBytes(6).toString('hex')}`,
      name: input.name.trim() || new URL(cleanUrl).hostname,
      transport: 'direct',
      profileIds: [input.profileId],
      directUrl: cleanUrl,
      directToken: input.directToken.trim(),
      platform: input.platform,
      color: HOST_BADGE_COLORS[d.hosts.length % HOST_BADGE_COLORS.length],
      createdAt: Date.now(),
    };
    d.hosts.push(host);
    this.save();
    return host;
  }

  async updateHost(
    id: string,
    patch: {
      name?: string;
      profileIds?: string[];
      directUrl?: string;
      directToken?: string;
      relayUrl?: string;
      relayToken?: string;
      color?: string;
    },
  ): Promise<RemoteHostConfig | null> {
    const d = await this.ensureLoaded();
    const host = d.hosts.find((h) => h.id === id);
    if (!host) return null;
    if (typeof patch.name === 'string' && patch.name.trim()) host.name = patch.name.trim();
    if (Array.isArray(patch.profileIds) && patch.profileIds.length > 0) {
      host.profileIds = Array.from(new Set(patch.profileIds));
    }
    if (typeof patch.directUrl === 'string') host.directUrl = patch.directUrl.trim().replace(/\/+$/, '');
    if (typeof patch.directToken === 'string') host.directToken = patch.directToken.trim();
    if (typeof patch.relayUrl === 'string') host.relayUrl = patch.relayUrl.trim().replace(/\/+$/, '');
    if (typeof patch.relayToken === 'string') host.relayToken = patch.relayToken.trim() || undefined;
    if (typeof patch.color === 'string') host.color = patch.color;
    this.save();
    return host;
  }

  async deleteHost(id: string): Promise<boolean> {
    const d = await this.ensureLoaded();
    const idx = d.hosts.findIndex((h) => h.id === id);
    if (idx === -1) return false;
    d.hosts.splice(idx, 1);
    this.save();
    return true;
  }
}
