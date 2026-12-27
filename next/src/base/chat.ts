/**
 * A chat is a journal of events. What is on the screen, and what the core does next, both follow from it.
 * No side effects and no platform here: the core and the window run the same code.
 */
export interface AskOption {
  id: string;
  name: string;
  kind?: string;
}

/** Something about a session that can be chosen. The agent says what there is. */
export interface Option {
  id: string;
  kind: 'model' | 'effort' | 'mode' | 'other';
  name: string;
  choices: Array<{ id: string; name: string; about?: string }>;
  current: string;
  /** How it is set: agents have three ways. */
  via: 'config' | 'model' | 'mode';
  /** Why the last choice was not taken. */
  refused?: string;
}

export type ChatEvent =
  | { type: 'created'; id: string; folder: string; title: string; agent?: string; profile?: string }
  | { type: 'renamed'; title: string }
  | { type: 'user'; id: string; text: string; context: Array<{ feature: string; text: string }> }
  /** An agent process was started. `run` is its name at the one who holds it. */
  | { type: 'start'; run: string }
  /** Something was sent to the agent: `line` is exactly what. */
  | { type: 'out'; what: 'initialize' | 'session' | 'option' | 'prompt' | 'cancel' | 'answer' | 'refuse'; line: string; name?: string; value?: string; user?: string; rpc?: Rpc; option?: string; how?: Opening }
  /** `can`: how the agent goes on with an earlier session, the best way first. */
  | { type: 'ready'; can?: Opening[] }
  | { type: 'session'; id: string }
  /** The agent could not go on with the earlier session in this way. */
  | { type: 'session-failed'; how: Opening }
  /** What the session offers. */
  | { type: 'options'; options: Option[] }
  /** The user's choice. It holds for every process of this chat. */
  | { type: 'want'; option: string; value: string }
  | { type: 'option-set'; option: string; value: string }
  | { type: 'option-refused'; option: string; reason: string }
  | { type: 'text'; text: string }
  | { type: 'thought'; text: string }
  | { type: 'tool'; id: string; title?: string; status?: string; output?: string }
  | { type: 'ask'; rpc: Rpc; title: string; options: AskOption[] }
  | { type: 'turn-end'; error?: string }
  /** The process is gone. */
  | { type: 'gone'; reason: string };

export type Rpc = string | number;
/** `load` repeats the conversation, `resume` does not. */
export type Opening = 'resume' | 'load' | 'new';

/**
 * The format of the journal. An event or a field that older cores can do without is passed over by them and changes
 * nothing here. Whatever they would misunderstand raises it, and they leave the chat alone.
 */
export const FORMAT = 1;

/** One line of the journal: what one cause has led to, all or nothing. */
export interface JournalLine {
  n: number;
  /** On the first line, and where a newer core has gone on: the format from here. */
  v?: number;
  at: number;
  /** The line of the agent this came from. After a change of the core, reading goes on behind it. */
  seq?: number;
  events: ChatEvent[];
}

export type Part =
  | { type: 'text' | 'thought'; text: string }
  | { type: 'tool'; id: string; title: string; status: string; output?: string };

export interface Message {
  id: string;
  role: 'user' | 'agent';
  at: number;
  parts: Part[];
  context?: Array<{ feature: string; text: string }>;
  error?: string;
  /** The agent got this in a new session and knows nothing of what was said before. */
  anew?: boolean;
}

export interface Chat {
  id: string;
  folder: string;
  title: string;
  at: number;
  profile: string;
  /** Key in the point `AgentKind`; null for the first one there is, in chats from before there was any. */
  agent: string | null;
  options: Option[];
  wants: Record<string, string>;
  /** What the agent calls this conversation. It outlives the process. */
  session: string | null;
  messages: Message[];
  /** User messages that the agent has not got yet. */
  waiting: string[];
  asks: Array<{ rpc: Rpc; title: string; options: AskOption[] }>;
  run: null | {
    id: string;
    seq: number;
    /** Requests without an answer; the id is the number of the message. */
    calls: Record<string, string>;
    sent: number;
    ready: boolean;
    can: Opening[];
    /** Asked for, not answered yet. */
    opening: Opening | null;
    session: string | null;
    /** Choices this process has got, whether it took them or not. */
    told: Record<string, string>;
    /** The one it has not answered yet. */
    setting: string | null;
    working: boolean;
  };
}

export const EMPTY: Chat = { id: '', folder: '', title: '', at: 0, profile: 'default', agent: null, options: [], wants: {}, session: null, messages: [], waiting: [], asks: [], run: null };

export function replay(chat: Chat, line: JournalLine): Chat {
  let next = chat;
  for (const event of line.events) next = step(next, event, line);
  if (line.seq !== undefined && next.run) next = { ...next, run: { ...next.run, seq: line.seq } };
  return next;
}

/** Changes the answer in progress, or begins one. */
function answer(chat: Chat, line: JournalLine, change: (parts: Part[]) => Part[]): Chat {
  const last = chat.messages.at(-1);
  if (last?.role === 'agent' && chat.run?.working)
    return { ...chat, messages: [...chat.messages.slice(0, -1), { ...last, parts: change(last.parts) }] };
  return { ...chat, messages: [...chat.messages, { id: `a${line.n}`, role: 'agent', at: line.at, parts: change([]) }] };
}

function endTurn(chat: Chat, line: JournalLine, error?: string): Chat {
  if (!chat.run?.working) return chat;
  const next = error ? answer(chat, line, (parts) => parts) : chat;
  const messages = error ? next.messages.map((m, i, all) => (i === all.length - 1 ? { ...m, error } : m)) : next.messages;
  return { ...next, messages, asks: [], run: { ...chat.run, working: false } };
}

function step(chat: Chat, e: ChatEvent, line: JournalLine): Chat {
  const { run } = chat;
  switch (e.type) {
    case 'created':
      return { ...EMPTY, id: e.id, folder: e.folder, title: e.title, agent: e.agent ?? null, profile: e.profile ?? EMPTY.profile, at: line.at };
    case 'renamed':
      return { ...chat, title: e.title };
    case 'user':
      return {
        ...chat,
        at: line.at,
        waiting: [...chat.waiting, e.id],
        messages: [...chat.messages, { id: e.id, role: 'user', at: line.at, parts: [{ type: 'text', text: e.text }], context: e.context }],
      };
    case 'start':
      return { ...chat, run: { id: e.run, seq: 0, calls: {}, sent: 0, ready: false, can: [], opening: null, session: null, told: {}, setting: null, working: false } };
    case 'out': {
      if (!run) return chat;
      const sent = run.sent + 1;
      const calls = ['initialize', 'session', 'option', 'prompt'].includes(e.what) ? { ...run.calls, [sent]: e.what } : run.calls;
      const opening = e.what === 'session' ? (e.how ?? 'new') : run.opening;
      const next = { ...chat, run: { ...run, sent, calls, opening } };
      if (e.what === 'option') return { ...next, run: { ...next.run, setting: e.name!, told: { ...run.told, [e.name!]: e.value! } } };
      if (e.what === 'answer') return { ...next, asks: chat.asks.filter((a) => a.rpc !== e.rpc) };
      if (e.what !== 'prompt') return next;
      // The answer belongs below the message it answers, also when others were waiting.
      const message = chat.messages.find((m) => m.id === e.user)!;
      const rest = chat.messages.filter((m) => m !== message);
      const at = rest.findIndex((m) => chat.waiting.includes(m.id));
      return {
        ...next,
        messages: at === -1 ? [...rest, message] : [...rest.slice(0, at), message, ...rest.slice(at)],
        waiting: chat.waiting.filter((id) => id !== e.user),
        run: { ...next.run, working: true },
      };
    }
    case 'ready':
      return run ? { ...chat, run: { ...run, ready: true, can: e.can ?? [] } } : chat;
    case 'session':
      if (!run) return chat;
      return {
        ...chat,
        session: e.id,
        messages: chat.session && run.opening === 'new' ? chat.messages.map((m) => (m.id === chat.waiting[0] ? { ...m, anew: true } : m)) : chat.messages,
        run: { ...run, session: e.id, opening: null },
      };
    case 'session-failed':
      return run ? { ...chat, run: { ...run, opening: null, can: run.can.filter((how) => how !== e.how) } } : chat;
    case 'options':
      return heard({ ...chat, options: e.options.map((o) => ({ ...o, refused: chat.options.find((known) => known.id === o.id)?.refused })) });
    case 'want': {
      if (!run) return { ...chat, wants: { ...chat.wants, [e.option]: e.value } };
      const { [e.option]: _, ...told } = run.told;
      return heard({ ...chat, wants: { ...chat.wants, [e.option]: e.value }, run: { ...run, told } });
    }
    case 'option-set':
      return heard({ ...change(chat, e.option, { current: e.value, refused: undefined }), run: run && settled(run, e.option) });
    case 'option-refused':
      return { ...change(chat, e.option, { refused: e.reason }), run: run && settled(run, e.option) };
    case 'text':
    case 'thought':
      return answer(chat, line, (parts) => {
        const last = parts.at(-1);
        return last?.type === e.type
          ? [...parts.slice(0, -1), { type: e.type, text: last.text + e.text }]
          : [...parts, { type: e.type, text: e.text }];
      });
    case 'tool':
      return answer(chat, line, (parts) => {
        const known = parts.find((p) => p.type === 'tool' && p.id === e.id);
        if (known?.type !== 'tool')
          return [...parts, { type: 'tool', id: e.id, title: e.title ?? 'Tool', status: e.status ?? 'pending', output: e.output }];
        const changed = { ...known, title: e.title ?? known.title, status: e.status ?? known.status, output: e.output ?? known.output };
        return parts.map((p) => (p === known ? changed : p));
      });
    case 'ask':
      return { ...chat, asks: [...chat.asks, { rpc: e.rpc, title: e.title, options: e.options }] };
    case 'turn-end':
      return endTurn({ ...chat, at: line.at }, line, e.error);
    case 'gone':
      // It did not even begin: trying again with the same messages would go on for ever.
      if (run && !run.session && chat.waiting.length > 0) {
        const failed: Message = { id: `a${line.n}`, role: 'agent', at: line.at, parts: [], error: e.reason };
        return { ...chat, messages: [...chat.messages, failed], waiting: [], asks: [], run: null };
      }
      return { ...endTurn(chat, line, e.reason), asks: [], run: null };
    default:
      // From a newer core.
      return chat;
  }
}

const change = (chat: Chat, id: string, change: Partial<Option>): Chat => ({
  ...chat,
  options: chat.options.map((o) => (o.id === id ? { ...o, ...change } : o)),
});

const settled = (run: NonNullable<Chat['run']>, id: string) => (run.setting === id ? { ...run, setting: null } : run);

/** What is as the user wants need not be said. If the agent changes it later, that stays: it had a reason. */
function heard(chat: Chat): Chat {
  if (!chat.run) return chat;
  const same = chat.options.filter((o) => chat.wants[o.id] === o.current).map((o) => [o.id, o.current]);
  return { ...chat, run: { ...chat.run, told: { ...chat.run.told, ...Object.fromEntries(same) } } };
}

export type ChatStatus = 'idle' | 'working' | 'asks' | 'failed' | 'broken';

export function statusOf(chat: Chat): ChatStatus {
  if (chat.asks.length > 0) return 'asks';
  if (chat.run?.working || chat.waiting.length > 0) return 'working';
  return chat.messages.at(-1)?.error ? 'failed' : 'idle';
}

export interface ChatSummary {
  id: string;
  folder: string;
  title: string;
  profile: string;
  at: number;
  status: ChatStatus;
  /** Why the journal cannot be read to its end. Nothing is written to it any more. */
  error: string | null;
}

export const summaryOf = (chat: Chat, error: string | null = null): ChatSummary => ({
  id: chat.id,
  folder: chat.folder,
  title: chat.title,
  profile: chat.profile,
  at: chat.at,
  status: error === null ? statusOf(chat) : 'broken',
  error,
});
