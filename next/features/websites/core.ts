import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { AgentKind, ChatTools, feature, newRelayIdentity, NO_CHAT, openRelay, pairingLink, replay, statusOf, type Chat, type Relay, type RelayClient, type RelayMessage } from '@vibeness/sdk';
import { fetchOffer, originOf, relayOf, sendLink } from './offer.ts';
import { shownTo } from './shown.ts';
import { SiteTools } from './tools.ts';
import type { Access, SiteMcp } from './types.ts';

const HOUR = 60 * 60_000;
/** So long a link waits for its website, and the website for the owner. */
const LINK_FOR_MS = HOUR;
const ACCESS_FOR_MS = 30 * 24 * HOUR;
const MOST_ACCESSES = 20;
const MOST_LETTERS = 20_000;
const PUSH_EVERY_MS = 50;
const RELAY_WITHIN_MS = 15_000;
/** So many requests in ten seconds, and new chats in an hour. A page of a person needs far less. */
const MOST_REQUESTS = { count: 100, in: 10_000 };
const MOST_CHATS = { count: 30, in: HOUR };
/** Of the last requests of a website, to know one that the relay sends a second time. */
const MOST_MARKS = 5_000;

/** The way of one website to its chat. */
interface Way {
  relay: Relay;
  isOnline: boolean;
  /** They wait for the owner. */
  asking: Set<RelayClient>;
  admitted: WeakSet<RelayClient>;
  /** How to stop telling them of their chat. */
  told: Map<RelayClient, { look(): void; stop(): void }>;
  /** What the website wants, one after the other, also from several of its pages. */
  turn: Promise<unknown>;
  tools: SiteTools | null;
  /** When it has asked for something, and when a chat was made for it. */
  requests: number[];
  chats: number[];
}
type Answer = { ok: boolean; error?: string };

const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');
/** Counts it, unless there are too many. */
function isWithin(times: number[], most: { count: number; in: number }): boolean {
  while (times.length > 0 && times[0]! <= Date.now() - most.in) times.shift();
  if (times.length >= most.count) return false;
  times.push(Date.now());
  return true;
}
const no = (error: string): Answer => ({ ok: false, error });
const isBusy = (chat: Chat) => ['working', 'asks'].includes(statusOf(chat));

export default feature((v) => {
  const all = v.state<Access[]>('all', [], { view: (list, client) => (client.kind === 'owner' ? list.map(({ kept: _, ...shown }) => shown) : []) });
  const online = v.state<string[]>('online', [], { view: (list, client) => (client.kind === 'owner' ? list : []) });
  /** It goes with the profile, and so does the access. */
  const marks = v.stateOf<Record<string, string[]>>('marks', {}, { view: () => ({}) });
  const ways = new Map<string, Way>();
  online.set([]);

  const isOver = ({ until, profile }: Access) => {
    try {
      marks(profile);
      return until <= Date.now();
    } catch {
      return true;
    }
  };
  const find = (id: string) => all.get().find((a) => a.id === id && !isOver(a));
  const change = (id: string, news: Partial<Access>) => all.set(all.get().map((a) => (a.id === id ? { ...a, ...news } : a)));
  const chatOf = (id: string) => {
    const chat = find(id)?.chat;
    return chat !== undefined && v.chats.has(chat) ? chat : undefined;
  };

  // ── What a website gets to see ──

  /** The whole chat first, then what is new. */
  const tell = (id: string, client: RelayClient) => {
    const way = ways.get(id);
    if (!way || way.told.has(client)) return;
    let of: string | undefined;
    let chat = NO_CHAT;
    let full = true;
    let before = { status: '', messages: new Map<string, string>() };
    let unfollow = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    const push = () => {
      timer = undefined;
      const { status, messages } = shownTo(chat);
      const now = new Map(messages.map((m) => [m.id, JSON.stringify(m)]));
      // It can only be told of more, so whatever was taken back takes the whole chat.
      full ||= [...before.messages.keys()].some((known) => !now.has(known));
      const news = full ? messages : messages.filter((m) => before.messages.get(m.id) !== now.get(m.id));
      if (full || news.length > 0 || status !== before.status) void client.send({ t: 'guest_state', state: { full, status, messages: news } }).catch(() => {});
      before = { status, messages: now };
      full = false;
    };
    const soon = () => void (timer ??= setTimeout(push, PUSH_EVERY_MS));
    const look = () => {
      const now = chatOf(id);
      if (now === of) return;
      unfollow();
      of = now;
      chat = NO_CHAT;
      full = true;
      unfollow = now === undefined ? () => {} : v.chats.asGuest(now).follow((line) => {
        chat = replay(chat, line);
        soon();
      });
      soon();
    };
    const stop = () => {
      unfollow();
      clearTimeout(timer);
      way.told.delete(client);
    };
    way.told.set(client, { look, stop });
    look();
    soon();
  };
  const lookAgain = () => {
    for (const { told } of ways.values()) for (const { look } of [...told.values()]) look();
  };
  all.subscribe(lookAgain);
  v.chats.list.subscribe(lookAgain);

  const admit = async (id: string, client: RelayClient) => {
    const way = ways.get(id);
    if (!way) return;
    way.asking.delete(client);
    way.admitted.add(client);
    // Of this computer it learns nothing but that it is there.
    await client.send({ t: 'auth_ok', nodeId: find(id)?.kept?.identity.node ?? '', hostName: 'Vibeness', version: '0.1.0', platform: '', paired: true, access: 'guest' });
    tell(id, client);
  };

  /** Who is it? `key` is proven by what could be read, `origin` comes from the relay. */
  const authenticate = async (id: string, client: RelayClient, secret: unknown) => {
    const refuse = (message: string) => client.send({ t: 'auth_err', message });
    const access = find(id);
    if (!access?.kept) return refuse('Access has ended');
    const { state, origin, kept } = access;
    if (kept.key !== client.key) {
      const isLink = typeof secret === 'string' && timingSafeEqual(Buffer.from(hash(secret)), Buffer.from(kept.secret));
      if (!isLink) return refuse('This link is not valid any more. Create a new one in Vibeness.');
      if (kept.key !== undefined) return refuse('This link was already used. Create a new one in Vibeness.');
    }
    if (client.origin !== origin) return refuse(`This link works only on ${origin}.`);
    if (state === 'open') return admit(id, client);
    // Without an answer the page goes on waiting. Only the owner gives one.
    ways.get(id)?.asking.add(client);
    if (state === 'link') change(id, { state: 'asks', kept: { ...kept, key: client.key } });
  };

  // ── What a website may do ──

  /** Ends the process, too: whatever a website does, no more than one of them works for it. */
  const quit = async (chat: string) => {
    // One with a damaged journal cannot be stopped, but its process can be ended.
    if (v.chats.list.get().some((c) => c.id === chat && c.error === null)) v.chats.stop(chat);
    for (const end = Date.now() + 5_000; v.chats.has(chat) && isBusy(v.chats.get(chat)) && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50));
    if (v.chats.has(chat)) await v.chats.leave(chat);
  };

  const send = async (id: string, text: unknown): Promise<Answer> => {
    const said = typeof text === 'string' ? text.trim() : '';
    // The base refuses these, too. But no chat should begin with them.
    if (!said) return no('The message is empty');
    if (said.length > MOST_LETTERS) return no('The message is too long');
    if (said.startsWith('/')) return no('Commands are not available here');
    const { origin, profile, agent } = find(id)!;
    let chat = chatOf(id);
    if (chat !== undefined && isBusy(v.chats.get(chat))) return no('The agent is still answering');
    if (chat === undefined) {
      if (!isWithin(ways.get(id)!.chats, MOST_CHATS)) return no('Too many new chats. Try again later.');
      // An empty one: the projects of the user are none of its business.
      const folder = path.join(v.folder, 'chats', id);
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      // The name of the website is the title. With words of its own it could look like a chat of the owner.
      chat = v.chats.create({ profile, folder, title: new URL(origin).host, agent, wants: {}, from: { kind: 'guest', site: origin } });
      change(id, { chat });
    }
    await v.chats.asGuest(chat).send(said);
    return { ok: true };
  };

  const request = async (id: string, op: unknown, text: unknown): Promise<Answer> => {
    if (!find(id)) return no('Access has ended');
    const chat = chatOf(id);
    if (op === 'send') return send(id, text);
    if (op === 'stop') {
      if (chat !== undefined) v.chats.stop(chat);
      return { ok: true };
    }
    if (op !== 'reset') return no('Unknown operation');
    if (chat !== undefined) await quit(chat);
    change(id, { chat: undefined });
    return { ok: true };
  };

  /** False when it is known. It is written down before anything is done: rather not at all than twice. */
  const isNew = (id: string, mark: string) => {
    const own = marks(find(id)!.profile);
    const known = own.get()[id] ?? [];
    if (known.includes(mark)) return false;
    own.set({ ...own.get(), [id]: [...known, mark].slice(-MOST_MARKS) });
    return true;
  };

  const hear = async (id: string, client: RelayClient, message: RelayMessage, mark: string) => {
    const way = ways.get(id);
    if (!way) return;
    if (message.t === 'ping') return client.send({ t: 'pong', ts: message.ts });
    if (message.t === 'auth') return authenticate(id, client, message.pairSecret);
    const isAdmitted = way.admitted.has(client) && find(id) !== undefined;
    if (!isAdmitted && !way.asking.has(client)) return client.send({ t: 'auth_err', message: 'Client not authenticated' });
    const reqId = 'reqId' in message && typeof message.reqId === 'string' ? message.reqId.slice(0, 200) : '';
    const answer = (what: Answer) => client.send({ t: 'guest_res', reqId, ...what });
    // Everything else there is in this protocol is for devices of the owner.
    if (message.t !== 'guest_req') return answer(no('Not available to websites'));
    if (!isAdmitted) return answer(no('The owner has not allowed it yet'));
    // It is there after all.
    tell(id, client);
    if (!isWithin(way.requests, MOST_REQUESTS)) return answer(no('Too many requests. Try again in a moment.'));
    if (!isNew(id, mark)) return;
    const { op, text } = message;
    const work = way.turn.then(() => request(id, op, text));
    way.turn = work.catch(() => {});
    return answer(
      await work.catch((error) => {
        // Why, is for the owner: it may name folders.
        console.error(`Website ${find(id)?.origin}: ${error instanceof Error ? error.message : error}`);
        return no('Vibeness could not do that now. Send it again.');
      }),
    );
  };

  // ── From the link to the end ──

  const open = ({ id, kept }: Access) => {
    if (!kept) return;
    const way: Way = {
      isOnline: false, asking: new Set(), admitted: new WeakSet(), told: new Map(), turn: Promise.resolve(), requests: [], chats: [],
      tools: kept.mcp ? new SiteTools(kept.mcp) : null,
      relay: openRelay({
        url: kept.relay,
        identity: kept.identity,
        onMessage: (client, message, mark) => hear(id, client, message, mark),
        onLeave: (client) => {
          way.asking.delete(client);
          way.told.get(client)?.stop();
        },
        onState: (isOnline) => {
          way.isOnline = isOnline;
          online.set([...ways].flatMap(([other, w]) => (w.isOnline ? [other] : [])));
        },
      }),
    };
    ways.set(id, way);
  };

  /** At once, and with what it has started. */
  const end = async (id: string, message: string) => {
    const access = all.get().find((a) => a.id === id);
    const way = ways.get(id);
    ways.delete(id);
    if (access) all.set(all.get().filter((a) => a !== access));
    if (way) {
      const clients = [...way.asking, ...way.told.keys()];
      for (const { stop } of [...way.told.values()]) stop();
      await Promise.race([Promise.allSettled(clients.map((c) => c.send({ t: 'auth_err', message }))), new Promise((r) => setTimeout(r, 1_000))]);
      await way.relay.close();
      // What it has just asked for may still begin.
      await Promise.race([way.turn, new Promise((r) => setTimeout(r, 6_000))]);
    }
    if (!access) return;
    if (access.chat !== undefined) await quit(access.chat);
    try {
      const { [id]: _, ...others } = marks(access.profile).get();
      marks(access.profile).set(others);
    } catch {
      // Gone with its profile.
    }
  };

  const agents = () => [...v.read(AgentKind).get().values()].filter(({ value }) => value.careful && value.confined).map(({ key: id, value: { title } }) => ({ id, title }));

  const make = async (origin: string, relay: string, agent: string, profile: string, mcp?: SiteMcp) => {
    if (!agents().some((a) => a.id === agent)) throw new Error('This agent cannot be kept from its own tools, so a website cannot use it');
    if (all.get().length >= MOST_ACCESSES) throw new Error(`There are ${MOST_ACCESSES} websites already. End one first.`);
    const secret = randomBytes(24).toString('base64url');
    // One for each website: they cannot find out that it is the same computer, nor stand in each other's way at the relay.
    const identity = await newRelayIdentity();
    const access: Access = {
      id: `site_${randomBytes(8).toString('hex')}`, origin, agent, profile, tools: mcp !== undefined, state: 'link', until: Date.now() + LINK_FOR_MS,
      kept: { relay, identity, secret: hash(secret), ...(mcp && { mcp }) },
    };
    all.set([...all.get(), access]);
    open(access);
    for (const last = Date.now() + RELAY_WITHIN_MS; !ways.get(access.id)?.isOnline; await new Promise((r) => setTimeout(r, 50))) {
      if (Date.now() < last) continue;
      await end(access.id, 'Access has ended');
      throw new Error(`No connection to the relay ${new URL(relay).host}`);
    }
    return { id: access.id, link: pairingLink(relay, identity, { access: 'guest', name: 'Vibeness', secret }) };
  };

  const owner = <A>(name: string, run: (args: A, profile: string) => unknown) =>
    v.action(name, (args: A, client, profile) => {
      if (client.kind !== 'owner') throw new Error('Only in the window of the owner');
      return run(args, profile);
    });
  owner('agents', agents);
  /** For a website that shows an address. */
  owner<{ address: string; agent: string }>('connect', async ({ address, agent }, profile) => {
    const offer = await fetchOffer(address);
    const { id, link } = await make(offer.origin, offer.relay, agent, profile, offer.mcp);
    try {
      await sendLink(offer, link);
    } catch (error) {
      await end(id, 'Access has ended');
      throw error;
    }
    return { id, origin: offer.origin };
  });
  /** For a website that wants to be given a link. It is shown once. */
  owner<{ origin: string; relay: string; agent: string }>('link', async ({ origin, relay, agent }, profile) => {
    const site = originOf(origin);
    return { origin: site, ...(await make(site, relayOf(relay), agent, profile)) };
  });
  owner<{ id: string }>('allow', async ({ id }) => {
    if (find(id)?.state !== 'asks') throw new Error('This website does not ask any more');
    change(id, { state: 'open', until: Date.now() + ACCESS_FOR_MS });
    await Promise.allSettled([...(ways.get(id)?.asking ?? [])].map((client) => admit(id, client)));
  });
  owner<{ id: string }>('end', ({ id }) => end(id, find(id)?.state === 'open' ? 'Access was ended in Vibeness' : 'The owner has refused'));

  /** Tools of the website itself, for its own chat alone. They act there and not on this computer, so nobody is asked. */
  const toolsOf = (chat: Chat) => {
    const id = all.get().find((a) => a.chat === chat.id && a.state === 'open' && !isOver(a))?.id;
    return id === undefined ? null : (ways.get(id)?.tools ?? null);
  };
  v.add(ChatTools, {
    free: true,
    list: async (chat) => (await toolsOf(chat)?.list()) ?? [],
    call: (chat, name, args) => {
      const tools = toolsOf(chat);
      if (!tools) throw new Error('The website has no access any more');
      return tools.call(name, args);
    },
  });

  const clear = () => Promise.all(all.get().filter(isOver).map(({ id }) => end(id, 'Access has ended')));
  v.every(5_000, clear);
  void clear();
  for (const access of all.get()) open(access);
  // First to go: what has arrived still finds everything here.
  v.onStop(() => Promise.all([...ways.values()].map(({ relay }) => relay.close())));
});
