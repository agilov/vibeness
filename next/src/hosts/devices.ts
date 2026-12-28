import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { encodePairingToken } from '../../../packages/protocol/src/relay-protocol.ts';
import type { CoreApi } from '../sdk/core.ts';
import { newRelayIdentity, openRelay, type Relay, type RelayClient, type RelayIdentity, type RelayMessage } from '../sdk/relay.ts';
import { checkUrl } from './dial.ts';
import { takeDirect, type Socket } from './direct.ts';
import { ReleaseInbox } from './receive.ts';
import { asRelayMessage, isNonce, newNonce, Session, type Hello, type ReleaseCall, type StableMessage } from './stable.ts';

export interface ServeOptions {
  /** What the desktop shows until its user gives it another name. */
  name: string;
  /** Under which address from outside this computer is reached, if not through the relay alone. */
  direct?: string;
  relay?: string;
}

/** A computer that may do here whatever its user could do in a terminal. */
export interface Device {
  id: string;
  name: string;
  /** Its public key. */
  key: string;
  pairedAt: number;
  seenAt: number;
}

interface Kept {
  identity: RelayIdentity;
  /** Every relay knows another name and secret, or one could take our place at the other. The key is the same. */
  relays: Record<string, Pick<RelayIdentity, 'node' | 'secret'>>;
  devices: Device[];
  /** Links that nobody has used yet, without their secrets. */
  links: Array<{ hash: string; until: number }>;
}

/** What a device that was let in talks to. */
export interface Host {
  version: string;
  talk: number;
  releases: CoreApi['releases'];
  open(device: Device, say: (value: unknown) => void): { hear(value: any): void; close(): void };
}

interface Guest {
  hello: { nonce: string; name: string; link: string | null };
  nonce: string;
  session: Session;
  inbox: ReleaseInbox;
  /** It has answered our nonce, so it is not somebody who repeats what they have heard. */
  device: Device | null;
  talk: { hear(value: any): void; close(): void } | null;
  late: ReturnType<typeof setTimeout>;
}

const LINK_FOR_MS = 10 * 60_000;
const HELLO_WITHIN_MS = 15_000;
const MOST_GUESTS = 32;
const MOST_DEVICES = 100;
const hashOf = (secret: string) => createHash('sha256').update(secret).digest('hex');
const isSame = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const NOT_ALLOWED = 'This device may not connect. Pair it with a new link from the server';

/** Who may come in from outside, on a server. */
export class Devices {
  private kept!: Kept;
  private relay: Relay | null = null;
  private readonly guests = new Map<RelayClient, Guest>();
  private readonly sockets = new Set<Socket>();
  private readonly file: string;

  constructor(private readonly folder: string, private readonly options: ServeOptions & { address: string }, private readonly host: Host) {
    this.file = path.join(folder, 'devices.json');
    if (options.direct) this.options = { ...options, direct: checkUrl(options.direct, 'direct') };
    if (options.relay) this.options = { ...this.options, relay: checkUrl(options.relay, 'relay') };
  }

  async open(): Promise<void> {
    rmSync(this.incoming, { recursive: true, force: true });
    if (existsSync(this.file)) {
      // Whoever is in a damaged list is unknown, so nobody comes in until somebody looks at it.
      const kept = JSON.parse(readFileSync(this.file, 'utf8')) as Kept;
      if (!kept.identity?.keys || !Array.isArray(kept.devices) || !Array.isArray(kept.links)) throw new Error(`${this.file} is damaged`);
      this.kept = kept;
    } else this.save({ identity: await newRelayIdentity(), relays: {}, devices: [], links: [] });
    const { relay } = this.options;
    if (!relay) return;
    if (!this.kept.relays[relay]) {
      const { node, secret } = await newRelayIdentity();
      this.save({ relays: { ...this.kept.relays, [relay]: { node, secret } } });
    }
    this.relay = openRelay({ url: relay, identity: this.identityAt(relay), onMessage: this.onMessage, onLeave: this.onLeave, onState: (online) => console.log(online ? `Reached through ${relay}` : `The connection to ${relay} is gone and is tried again`) });
  }

  private get incoming(): string {
    return path.join(this.folder, 'incoming');
  }

  private identityAt = (relay: string): RelayIdentity => ({ ...this.kept.relays[relay]!, keys: this.kept.identity.keys });

  private save(change: Partial<Kept>): void {
    this.kept = { ...this.kept, ...change };
    mkdirSync(this.folder, { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.kept, null, 2), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }

  /** For one device, once, and not for long. The secret is told here and never again. */
  link(by?: 'direct' | 'relay'): { link: string; until: number } {
    const { relay, name, address } = this.options;
    if (by === 'relay' && !relay) throw new Error('This server is at no relay. Start it with --relay');
    const isRelay = by ? by === 'relay' : relay !== undefined;
    const secret = randomBytes(24).toString('base64url');
    const until = Date.now() + LINK_FOR_MS;
    this.save({ links: [...this.kept.links.filter((l) => l.until > Date.now()), { hash: hashOf(secret), until }] });
    const { node, keys } = isRelay ? this.identityAt(relay!) : this.kept.identity;
    return {
      until,
      link: encodePairingToken({ v: 1, mode: isRelay ? 'relay' : 'direct', nodeId: node, name, hostPubKey: keys.publicKeyB64, secret, platform: PLATFORM, ...(isRelay ? { relayUrl: relay } : { directUrl: this.options.direct ?? address }) }),
    };
  }

  list(): Array<Omit<Device, 'key'> & { online: boolean }> {
    const here = new Set([...this.guests.values()].map((g) => g.device?.id));
    return this.kept.devices.map(({ key: _, ...device }) => ({ ...device, online: here.has(device.id) }));
  }

  /** What it has open ends at once. */
  revoke(id: string): void {
    if (!this.kept.devices.some((d) => d.id === id)) throw new Error(`There is no device ${id}`);
    this.save({ devices: this.kept.devices.filter((d) => d.id !== id) });
    for (const [client, guest] of this.guests) if (guest.device?.id === id) this.refuse(client, guest.hello.nonce, NOT_ALLOWED);
  }

  /** A connection straight to this computer. */
  take(socket: Socket, origin: string | undefined): void {
    if (this.sockets.size >= MOST_GUESTS) return socket.close();
    this.sockets.add(socket);
    // Whoever says nothing takes the place of somebody else.
    const late = setTimeout(() => socket.close(), HELLO_WITHIN_MS);
    socket.onClose(() => {
      clearTimeout(late);
      this.sockets.delete(socket);
    });
    takeDirect(socket, origin, this.kept.identity, {
      onMessage: (client, message, mark) => {
        this.onMessage(client, message, mark);
        const guest = this.guests.get(client);
        if (guest?.device) clearTimeout(late);
        if (!guest) setTimeout(() => socket.close(), 1_000);
      },
      onLeave: this.onLeave,
    });
  }

  private onMessage = (client: RelayClient, inner: RelayMessage, _mark: string): void => {
    const message = inner as unknown as StableMessage;
    const guest = this.guests.get(client);
    if (message.t === 'hello') {
      // Only the first counts: a repeated one must not end the connection of the one who has said it.
      if (!guest) this.greet(client, message);
      return;
    }
    if (guest) guest.session.hear(message);
    // From before this core. Whoever has said it better begins anew.
    else if (message.t === 'say' && typeof message.s === 'string') void client.send(asRelayMessage({ t: 'lost', s: message.s })).catch(() => {});
  };

  private refuse(client: RelayClient, nonce: string, reason: string): void {
    this.onLeave(client);
    void client.send(asRelayMessage({ t: 'refused', to: nonce, reason })).catch(() => {});
  }

  private linkOf(secret: unknown): string | null {
    if (typeof secret !== 'string') return null;
    const hash = hashOf(secret);
    return this.kept.links.find((l) => l.until > Date.now() && isSame(l.hash, hash))?.hash ?? null;
  }

  private known = (key: string) => this.kept.devices.find((d) => d.key === key);

  private greet(client: RelayClient, hello: Hello): void {
    const { nonce, secret } = hello;
    if (!isNonce(nonce)) return;
    // The browser says so itself: a website has a link that was not meant for it.
    if (client.origin !== undefined) return this.refuse(client, nonce, 'Not for websites');
    if (hello.v !== 1) return this.refuse(client, nonce, 'This server is too old for that. Install the new program on it');
    const link = this.linkOf(secret);
    if (!this.known(client.key) && !link) return this.refuse(client, nonce, secret === undefined ? NOT_ALLOWED : 'This link was used already, or is older than ten minutes. Get a new one from the server');
    if (this.guests.size >= MOST_GUESTS) return this.refuse(client, nonce, 'Too many devices are connected');
    const own = newNonce();
    const guest: Guest = {
      hello: { nonce, name: String(hello.name ?? '').replace(/[\p{C}]/gu, '').trim().slice(0, 100) || 'A computer', link },
      nonce: own,
      inbox: new ReleaseInbox(this.incoming, this.host.releases),
      device: null,
      talk: null,
      late: setTimeout(() => guest.device || this.onLeave(client), HELLO_WITHIN_MS),
      session: new Session(`${nonce}.${own}`, 'host', (message) => void client.send(asRelayMessage(message)).catch(() => {}), {
        text: (text) => this.hear(client, guest, text),
        lost: () => this.onLeave(client),
      }),
    };
    this.guests.set(client, guest);
    void client.send(asRelayMessage({ t: 'welcome', to: nonce, nonce: own, name: this.options.name, platform: PLATFORM, version: this.host.version, talk: this.host.talk })).catch(() => {});
  }

  /** The first answer to our nonce. Only now a link is used up, and by nobody else in the meantime. */
  private admit(client: RelayClient, { hello }: Guest): Device | null {
    const now = Date.now();
    const known = this.known(client.key);
    if (!known && (!hello.link || !this.kept.links.some((l) => l.hash === hello.link && l.until > now) || this.kept.devices.length >= MOST_DEVICES)) return null;
    const device: Device = known ? { ...known, seenAt: now } : { id: `d-${randomBytes(4).toString('hex')}`, name: hello.name, key: client.key, pairedAt: now, seenAt: now };
    this.save({ links: this.kept.links.filter((l) => l.hash !== hello.link && l.until > now), devices: [...this.kept.devices.filter((d) => d.id !== device.id), device] });
    return device;
  }

  private hear(client: RelayClient, guest: Guest, text: string): void {
    if (!guest.device) {
      guest.device = this.admit(client, guest);
      if (!guest.device) return this.refuse(client, guest.hello.nonce, NOT_ALLOWED);
    }
    const value = JSON.parse(text);
    const say = (answer: unknown) => guest.session.say(answer);
    if (value?.release) {
      const { id } = value as ReleaseCall;
      return void guest.inbox.answer(value).then((ok) => say({ id, ok }), (error: Error) => say({ id, error: error.message }));
    }
    guest.talk ??= this.host.open(guest.device, say);
    guest.talk.hear(value);
  }

  private onLeave = (client: RelayClient): void => {
    const guest = this.guests.get(client);
    if (!guest) return;
    this.guests.delete(client);
    clearTimeout(guest.late);
    guest.session.close();
    guest.inbox.close();
    guest.talk?.close();
  };

  async close(): Promise<void> {
    for (const client of [...this.guests.keys()]) this.onLeave(client);
    for (const socket of this.sockets) socket.close();
    await this.relay?.close();
  }
}

const PLATFORM = `${process.platform}/${process.arch}`;
