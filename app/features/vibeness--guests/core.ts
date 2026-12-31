import { AgentKind, AgentTool, ENDED_WITH_US, feature, PromptContext, type Chat, type ChatSummary } from '@vibeness/sdk/internal';

/** An agent that has asked another one. */
interface Talk {
  /** Where the question came from, and where it is answered. */
  chat: string;
  guest: string;
  agent: string;
  at: number;
  /** Nobody has heard the answer yet. */
  waits: boolean;
}

/** Agents give up on a tool after a minute. */
const WAIT_MS = 40_000;
const MOST_ANSWER = 20_000;
const MOST_AT_ONCE = 3;

const RULES = `Another agent asks you, in the name of the same user, who can read this conversation. You see the same folder, and not its conversation.
Answer in your own words what it wants to know: look into files as far as you need to, say what you are not sure of, and disagree where you see it differently.
Do not change any files; that is up to the one who asks. If something is missing in the question, end your answer with a question of yours, and it comes back to you.`;

const isAtWork = (chat: ChatSummary | undefined) => chat?.status === 'working' || chat?.status === 'asks';
/** What it has said in the end, after all the work. */
function answerOf({ messages }: Chat): string {
  // An answer to an earlier question is none to this one.
  const last = messages.slice(messages.findLastIndex((m) => m.role === 'user') + 1).findLast((m) => m.role === 'agent');
  if (!last) return '(It has said nothing. The user may have stopped it, so do not ask it again by yourself.)';
  const from = last.parts.findLastIndex((p) => p.type === 'tool') + 1;
  const words = (parts: typeof last.parts) => parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('').trim();
  const said = words(last.parts.slice(from)) || words(last.parts);
  const text = said.length > MOST_ANSWER ? `${said.slice(0, MOST_ANSWER)}\n[… the rest was left out]` : said;
  if (last.error) return `It could not go on: ${last.error}${text ? `\n\nUntil then it had said:\n${text}` : ''}`;
  return last.stopped ? `The user has stopped it. Do not ask it again unless they want that.${text ? `\n\nUntil then it had said:\n${text}` : ''}` : text || '(It has said nothing.)';
}

export default feature((v) => {
  const talks = v.state<Talk[]>('talks', [], { isInside: true });
  /** Questions since the user has written something, by chat. */
  const counts = v.state<Record<string, number>>('counts', {}, { isInside: true });
  /** Calls that wait for an answer right now, by the chat in which it is given. */
  const calls = new Map<string, number>();
  const change = (guest: string, next: Partial<Talk>) => talks.set(talks.get().map((t) => (t.guest === guest ? { ...t, ...next } : t)));
  const summaryOf = (id: string) => v.chats.list.get().find((c) => c.id === id) ?? v.chats.asides.get().find((c) => c.id === id);

  // ── Whom one can ask ──

  /** Those that are installed, and that can be held to asking before they do something. */
  let there: Array<{ key: string; feature: string; title: string }> = [];
  const look = async () => {
    const found = await Promise.all([...v.read(AgentKind).get().values()].map(async ({ key, feature: of, value }) => {
      if (!value.careful) return [];
      const command = await Promise.resolve().then(() => value.command()).catch(() => ({ missing: '' }));
      return 'missing' in command ? [] : [{ key, feature: of, title: value.title }];
    }));
    there = found.flat();
  };
  void look();
  v.onStop(v.read(AgentKind).subscribe(() => void look()));
  const agentOf = (asked: unknown) => {
    const name = String(asked ?? '').trim().toLowerCase();
    const found = there.find((a) => [a.key, a.feature, a.title].some((n) => n.toLowerCase() === name)) ?? there.find((a) => a.title.toLowerCase().split(' ')[0] === name);
    if (!found) throw new Error(`There is no agent “${String(asked ?? '')}” that can be asked. There are: ${there.map((a) => a.title).join(', ')}`);
    return found;
  };

  // ── Waiting ──

  const over = new AbortController();
  v.onStop(() => over.abort());
  /** True when it is done; false when the one who asks would give up, or does not hear it any more. */
  const isDone = (guest: string, gone: AbortSignal) =>
    new Promise<boolean>((resolve) => {
      const end = (done: boolean) => {
        clearTimeout(timer);
        stop();
        gone.removeEventListener('abort', leave);
        resolve(done);
      };
      const leave = () => end(false);
      const check = () => isAtWork(summaryOf(guest)) || end(true);
      const timer = setTimeout(leave, WAIT_MS);
      const stop = v.chats.asides.subscribe(check);
      gone.addEventListener('abort', leave);
      if (gone.aborted) leave();
      else check();
    });

  const hear = async (talk: Talk, chat: Chat, hung: AbortSignal): Promise<string> => {
    const { guest } = talk;
    const { title = 'The agent' } = there.find((a) => a.key === talk.agent) ?? {};
    const gone = AbortSignal.any([hung, over.signal]);
    calls.set(guest, (calls.get(guest) ?? 0) + 1);
    const done = await isDone(guest, gone);
    const left = calls.get(guest)! - 1;
    if (left > 0) calls.set(guest, left);
    else calls.delete(guest);
    // Not told to one that was stopped meanwhile.
    if (!done || gone.aborted || !isAtWork(summaryOf(chat.id))) {
      const why = summaryOf(guest)?.status === 'asks' ? `${title} waits for the user, who has to allow something` : `${title} is still at it`;
      return `${why}. Go on with your own work if you have any, and call vibeness--guests_wait for the answer. You can also end your answer: then it comes to you as a message.`;
    }
    if (!v.chats.has(guest)) return 'The user has removed this conversation.';
    change(guest, { waits: false });
    return `${title} answers:\n\n${answerOf(await v.chats.read(guest))}`;
  };

  // ── What agents may do ──

  /** Whatever a page has begun may have been written by anybody. And whoever was asked answers, and asks nobody else. */
  const offered = async (chat: Chat) => {
    if (chat.from || chat.aside) return false;
    await look();
    return there.length > 0;
  };
  const own = (chat: Chat, agent: string) => talks.get().find((t) => t.chat === chat.id && t.agent === agent && v.chats.has(t.guest) && summaryOf(t.guest)?.aside === chat.id);
  const AGENT = { type: 'string', get description() { return `One of: ${there.map((a) => a.title).join(', ')}`; } };

  v.add(AgentTool, {
    get description() {
      return `Asks another coding agent of the user, by another maker, and brings you its answer: ${there.map((a) => a.title).join(', ')}. Use it when the user wants another agent to be asked, or for a second opinion that is worth its cost, such as on a design, a hard bug or a risky change. It works in the same folder, reads files and changes none. It knows nothing of this conversation, so say in the question all it has to know. It remembers what you have asked it before in this chat, so you can answer it and ask on. The user sees everything.`;
    },
    offered,
    input: { agent: AGENT, question: { type: 'string', description: 'The whole question, with files by their paths and what you know and think already' } },
    required: ['agent', 'question'],
    run: async ({ agent: asked, question }, chat, gone) => {
      const text = String(question ?? '').trim();
      if (!text) throw new Error('Say what you want to know in "question"');
      const agent = agentOf(asked);
      const most = Number(v.settings(chat.profile).get().most ?? 8);
      const count = counts.get()[chat.id] ?? 0;
      if (count >= most) throw new Error(`You have asked ${count} times since the user has said something, and they allow no more. Go on without, or tell the user what you would ask`);
      let talk = own(chat, agent.key);
      if (talk && isAtWork(summaryOf(talk.guest))) throw new Error(`${agent.title} has not answered your last question yet. Wait for it with vibeness--guests_wait`);
      if (!talk && talks.get().filter((t) => t.chat === chat.id && isAtWork(summaryOf(t.guest))).length >= MOST_AT_ONCE) throw new Error('Enough agents are at work for you already. Wait for one of them');
      // Before anything is asked, or two calls at once would both be the last one.
      counts.set({ ...Object.fromEntries(Object.entries(counts.get()).filter(([id]) => v.chats.has(id))), [chat.id]: count + 1 });
      if (!talk) {
        const title = text.replace(/\s+/g, ' ').slice(0, 60).trim();
        const guest = await v.chats.create({ profile: chat.profile, folder: chat.folder, title, agent: agent.key, guestOf: chat.id });
        talk = { chat: chat.id, guest, agent: agent.key, at: Date.now(), waits: false };
        talks.set([...talks.get().filter((t) => v.chats.has(t.guest)), talk]);
      }
      await v.chats.send(talk.guest, text);
      change(talk.guest, { waits: true, at: Date.now() });
      return hear(talk, chat, gone);
    },
  }, { name: 'ask' });

  v.add(AgentTool, {
    description: 'Goes on waiting for the answer of an agent that you have asked with vibeness--guests_ask.',
    free: true,
    offered: (chat) => talks.get().some((t) => t.chat === chat.id) || offered(chat),
    input: { agent: AGENT },
    required: ['agent'],
    run: async ({ agent: asked }, chat, gone) => {
      const agent = agentOf(asked);
      const talk = own(chat, agent.key);
      if (!talk) throw new Error(`You have not asked ${agent.title} anything yet`);
      return hear(talk, chat, gone);
    },
  }, { name: 'wait' });

  v.add(PromptContext, (chat, _, { isTyped }) => {
    if (isTyped && counts.get()[chat.id]) {
      const { [chat.id]: _gone, ...rest } = counts.get();
      counts.set(rest);
    }
    return chat.isGuest && chat.messages.length === 0 ? RULES : null;
  });

  // ── Answers that nobody waits for any more ──

  /** What could not be sent, such as while a chat is being moved, is tried again after a while. */
  const AGAIN_MS = 15_000;
  const failedAt = new Map<string, number>();
  let isLooking = false;
  v.every(1_000, async () => {
    if (isLooking || !talks.get().some((t) => t.waits)) return;
    isLooking = true;
    try {
      for (const talk of talks.get().filter((t) => t.waits)) {
        const asker = summaryOf(talk.chat);
        const guest = summaryOf(talk.guest);
        // Removed. One that the user has kept as a chat still owes its answer.
        if (!asker || !guest) {
          talks.set(talks.get().filter((t) => t.guest !== talk.guest));
          continue;
        }
        // The user has stopped the one who asks, or has put the chat away: nobody wants to know any more, also when they have gone on to
        // something else since.
        const isOver = asker.isArchived || (await v.chats.read(talk.chat)).messages.some((m) => m.stopped && (m.doneAt ?? 0) >= talk.at);
        if (isOver) {
          change(talk.guest, { waits: false });
          if (isAtWork(guest) && guest.aside === talk.chat) await v.chats.stop(talk.guest);
          continue;
        }
        if (calls.has(talk.guest) || isAtWork(asker) || isAtWork(guest) || Date.now() - (failedAt.get(talk.guest) ?? 0) < AGAIN_MS) continue;
        const chat = await v.chats.read(talk.guest);
        change(talk.guest, { waits: false });
        // Whoever starts Vibeness again has not asked for anything yet. The agent hears of it when it waits for the answer.
        if (chat.messages.at(-1)?.error === ENDED_WITH_US) continue;
        const { title = 'The agent' } = there.find((a) => a.key === talk.agent) ?? {};
        try {
          await v.chats.send(talk.chat, `${title} answers:\n\n${answerOf(chat)}`);
          failedAt.delete(talk.guest);
        } catch {
          failedAt.set(talk.guest, Date.now());
          change(talk.guest, { waits: true });
        }
      }
    } finally {
      isLooking = false;
    }
  });
});
