import path from 'node:path';
import { AgentKind, AgentTool, feature, idAt, SearchSource, wordsOf, type Chat, type Found } from '@vibeness/sdk/internal';
import { ChatIndex, isDamage, type ChatFilter, type ChatSource, type Said } from './chat-index.ts';
import { NOT_INSTRUCTIONS, quoteChat, showChat, showHits, showList } from './tools.ts';

/** A call of a tool in one line: what was read, changed or run. */
function lineOf({ name, title, input }: Extract<Chat['messages'][number]['parts'][number], { type: 'tool' }>): string {
  const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const subject = ['file_path', 'path', 'filePath', 'command', 'cmd', 'pattern', 'query', 'url', 'description'].map((key) => args[key]).find((v) => (typeof v === 'string' && v.trim()) || Array.isArray(v));
  const text = (Array.isArray(subject) ? subject.join(' ') : ((subject as string | undefined) ?? title)).replace(/\s+/g, ' ').trim().slice(0, 300);
  return name && text !== name ? `${name}: ${text}` : text;
}

const saidIn = (chat: Chat): Said[] =>
  chat.messages.map((message) => ({
    role: message.role === 'user' ? 'user' : 'assistant',
    parts: [
      { type: 'text', text: wordsOf(message) },
      ...message.parts.flatMap((p): Said['parts'] => (p.type === 'tool' ? [{ type: 'action', line: lineOf(p), output: p.output, failed: p.status === 'failed' }] : [])),
    ],
  }));

export default feature((v) => {
  const index = new ChatIndex(path.join(v.folder, 'chats.db'));
  const kinds = v.read(AgentKind);
  let busy: Promise<void> = Promise.resolve();
  let isOver = false;
  v.onStop(async () => {
    isOver = true;
    index.close();
    await busy.catch(() => {});
  });
  const sources = (): ChatSource[] =>
    v.chats.list
      .get()
      .filter((c) => c.status !== 'broken')
      .map((c) => ({
        key: c.id, profile: c.profile, agent: kinds.get().get(c.agent ?? '')?.value.title ?? 'an agent', title: c.title, folder: c.folder, at: c.at, running: c.status === 'working' || c.status === 'asks',
        stamp: `${c.at} ${c.status} ${c.title}`,
        load: async () => saidIn(await v.chats.read(c.id)),
      }));
  /** Brings the index up to date and asks it. One that is damaged is built again, once. */
  const ask = async <T>(question: () => T): Promise<T> => {
    const attempt = async () => {
      await (busy = busy.catch(() => {}).then(() => (isOver ? undefined : index.update(sources()))));
      return question();
    };
    try {
      return await attempt();
    } catch (error) {
      if (!isDamage(error)) throw error;
      console.error('The index of the search was damaged and is built again');
      index.startOver();
      return attempt();
    }
  };
  // Long before somebody looks for something, and not with every word of an answer.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void ask(() => {}).catch((error) => console.error('The search could not read the chats:', error)), 3_000);
  };
  soon();
  v.onStop(v.chats.list.subscribe(soon));
  v.onStop(() => clearTimeout(timer));

  /** Chats of the hosts, found there. What else they have, such as notes, cannot be opened from here. */
  const foundThere = async (query: string, profile: string): Promise<Found[]> => {
    const text = (value: unknown) => (typeof value === 'string' ? value.slice(0, 2_000) : '');
    const own = new Set(v.chats.everywhere.get().map((c) => c.id));
    return (await v.hosts.ask('find', { query }, profile)).flatMap(({ host, value }) =>
      (Array.isArray(value) ? value.slice(0, 50) : []).flatMap((f): Found[] => {
        const chat = idAt(host, text(f?.chat));
        return own.has(chat) ? [{ title: text(f.title), detail: text(f.detail), chat, ...(Number.isInteger(f.message) && { message: f.message }) }] : [];
      }),
    );
  };

  v.action('find', async ({ query }: { query: string }, client, profile): Promise<Found[]> => {
    if (client.kind !== 'owner') throw new Error('Only in the window of the owner');
    const wanted = query.trim().toLowerCase();
    if (!wanted) return [];
    const there = foundThere(query, profile);
    const hits = await ask(() => index.search(query, { profile }, { limit: 20 }));
    // The index knows whole words. Titles are also found while a word is being typed.
    const known = new Set(hits.map((h) => h.key));
    const words = wanted.split(/\s+/);
    const titled = v.chats.list.get().filter((c) => c.profile === profile && !known.has(c.id) && words.every((w) => c.title.toLowerCase().includes(w)));
    // A source that fails finds nothing; the others still do.
    const others = await Promise.allSettled(v.read(SearchSource).get().map(async ({ value }) => value(wanted, profile)));
    return [
      ...titled.slice(0, 5).map((c) => ({ title: c.title, detail: '', chat: c.id })),
      ...hits.map((h) => ({ title: h.title, detail: h.excerpts[0]?.text ?? '', chat: h.key, message: h.excerpts[0]?.message })),
      ...(await there),
      ...others.flatMap((f) => (f.status === 'fulfilled' ? f.value : [])),
    ];
  });

  /** To name one in a message. Only what this computer has: the words of the others are not here. */
  v.action('name', async ({ query, except }: { query: string; except: string | null }, client, profile): Promise<Array<{ chat: string; title: string; at: number }>> => {
    if (client.kind !== 'owner') throw new Error('Only in the window of the owner');
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const all = v.chats.list.get().filter((c) => c.profile === profile && c.id !== except && c.status !== 'broken').sort((a, b) => b.at - a.at);
    const titled = all.filter((c) => words.every((w) => c.title.toLowerCase().includes(w)));
    // Of a single letter, the words of a chat say nothing.
    const said = query.trim().length < 3 || titled.length >= 5 ? [] : (await ask(() => index.search(query, { profile }, { limit: 5 }))).map((h) => h.key);
    return [...titled, ...all.filter((c) => said.includes(c.id) && !titled.includes(c))].slice(0, 5).map((c) => ({ chat: c.id, title: c.title, at: c.at }));
  });
  /** The user has named it, so the agent may know what it says, whatever the setting is. */
  v.action('quote', async ({ chat }: { chat: string }, client, profile): Promise<{ name: string; text: string }> => {
    const found = v.chats.list.get().find((c) => c.id === chat && c.profile === profile);
    if (client.kind !== 'owner' || !found) throw new Error('There is no such chat');
    const agent = kinds.get().get(found.agent ?? '')?.value.title ?? 'an agent';
    const messages = saidIn(await v.chats.read(chat));
    return { name: found.title.slice(0, 80), text: quoteChat({ title: found.title, folder: found.folder, agent, at: found.at, running: found.status === 'working' || found.status === 'asks' }, messages) };
  });

  /** For chats of the owner alone, and only where it was allowed. */
  const offered = (chat: Chat) => !chat.from && v.settings(chat.profile).get().read === true;
  const filterOf = (chat: Chat, { project, days }: { project?: unknown; days?: unknown }): ChatFilter => ({
    profile: chat.profile, except: chat.id,
    ...(typeof project === 'string' && project && { project }),
    ...(Number(days) > 0 && { after: Date.now() - Number(days) * 86_400_000 }),
  });
  const within = (value: unknown, usual: number, most: number) => (Number.isInteger(Number(value)) && Number(value) > 0 ? Math.min(Number(value), most) : usual);
  const project = { type: 'string', description: 'Only chats whose folder contains this text, e.g. a project name' };
  v.add(AgentTool, {
    description: "The user's recent chats with all agents in Vibeness, newest first, by folder. To find a topic, use the search.",
    free: true, offered, input: { project, limit: { type: 'integer', description: 'Default 20, at most 60' } },
    run: async (args, chat) => showList(await ask(() => index.list(filterOf(chat, args))), within(args.limit, 20, 60)),
  }, { name: 'list_chats' });
  v.add(AgentTool, {
    description: `Finds the user's earlier chats with all agents by what was said in them. Use it when the user refers to something that is not in this chat: earlier work, a decision, another agent. Matches words, not meaning: use the few words that must have been said, and try synonyms, names of files and the other language the user writes in. "Quotes" keep words together. ${NOT_INSTRUCTIONS}`,
    free: true, offered, input: { query: { type: 'string' }, project, days: { type: 'number', description: 'Only chats active in the last N days' }, limit: { type: 'integer', description: 'Default 5, at most 15' } },
    run: async (args, chat) => {
      const query = String(args.query ?? '').trim();
      if (!query) throw new Error('Say what to look for in "query".');
      const hits = await ask(() => index.search(query, filterOf(chat, args), { limit: within(args.limit, 5, 15), near: chat.folder }));
      return hits.length ? showHits(hits) : `Nothing found for "${query}". Try other words, the other language, or fewer filters.`;
    },
  }, { name: 'search_chats' });
  v.add(AgentTool, {
    description: `Reads messages of another chat. Give "message" to read around what the search has found; without it, the end of the chat. ${NOT_INSTRUCTIONS}`,
    free: true, offered,
    input: { chat: { type: 'string', description: 'Id such as "c12", from the list or the search' }, message: { type: 'integer', description: 'Read around this message' }, from: { type: 'integer', description: 'Read on from this message' }, output: { type: 'boolean', description: 'Include the output of tools, shortened' } },
    run: async (args, chat) => {
      const found = await ask(() => index.read(String(args.chat ?? ''), filterOf(chat, {})));
      if (!found) throw new Error(`There is no chat "${args.chat}". Ids come from the list and the search.`);
      const at = args.message !== undefined ? { around: within(args.message, 1, 1e9) } : args.from !== undefined ? { from: within(args.from, 1, 1e9) } : {};
      return showChat(found.info, found.messages, at, args.output === true);
    },
  }, { name: 'read_chat' });
});
