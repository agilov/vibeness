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

/** Who has begun a chat, if not the owner. For a `page`, the agent always asks first. */
export type Origin = { kind: 'page' };

/** Something the agent does when a message begins with `/<name>`. */
export interface Command {
  name: string;
  about?: string;
  /** What to write behind it. */
  hint?: string;
}

/** Stands in the text of a message where a chip was put. */
export const CHIP = '\uFFFC';
export type Chip =
  /** A picture or a text that was sent along. The file itself is beside the journal. */
  | { kind: 'file'; id: string; name: string; type: string }
  /** A file or folder of the project. */
  | { kind: 'path'; path: string; folder?: true }
  /** Something a feature describes for the agent, such as an element of a page. */
  | { kind: 'note'; name: string; text: string };

export interface Diff {
  path: string;
  before?: string;
  after?: string;
}
export interface PlanEntry {
  text: string;
  status: 'pending' | 'in_progress' | 'completed';
}
export type SubagentState = 'running' | 'waiting' | 'done' | 'failed' | 'stopped';

/** `of`: said or done by this subagent, and not by the agent of the chat. */
type Of = { of?: string };

export type ChatEvent =
  /**
   * `login`: the folder its agent keeps the login in, for a chat that was moved here from a core with another one. `loginId`: the one it was
   * begun with, see `logins.ts`.
   */
  | { type: 'created'; id: string; folder: string; title: string; agent?: string; profile?: string; from?: Origin | null; login?: string; loginId?: string; aside?: string; guest?: boolean }
  /** A question on the side has become a chat like any other. */
  | { type: 'own' }
  /** Put away: it is there, and not in the way. */
  | { type: 'archived'; on: boolean }
  /**
   * The conversation goes on from before this message of the user, and the agent begins anew with what is left. `forth` takes that back, as long
   * as nothing was said since.
   */
  | { type: 'back'; to: string }
  | { type: 'forth' }
  /** The owner has said that its agent may work as in any other chat. An older core goes on asking. */
  | { type: 'trusted' }
  /** Where the agent works besides the folder of the chat: all of them, each time. */
  | { type: 'folders'; folders: string[] }
  /** `by`: the agent has thought of it. Without it, somebody who has meant it. */
  | { type: 'renamed'; title: string; by?: 'agent' }
  | { type: 'user'; id: string; text: string; context: Array<{ feature: string; text: string }>; chips?: Chip[]; call?: string }
  /** An agent process was started. `run` is its name at the one who holds it. `mode`: the only one it may work in. */
  | { type: 'start'; run: string; mode?: string }
  /** Something was sent to the agent: `line` is exactly what. */
  | { type: 'out'; what: 'initialize' | 'session' | 'option' | 'prompt' | 'cancel' | 'answer' | 'refuse'; line: string; name?: string; value?: string; user?: string; rpc?: Rpc; option?: string; how?: Opening }
  /** `can`: how the agent goes on with an earlier session, the best way first. */
  | { type: 'ready'; can?: Opening[] }
  | { type: 'session'; id: string }
  /** The conversation so far is somebody else's: the agent goes on in a copy of it. Whoever does not know this event begins anew. */
  | { type: 'copy'; of: string }
  /** The agent could not go on with the earlier session in this way. */
  | { type: 'session-failed'; how: Opening }
  /** What the session offers. */
  | { type: 'options'; options: Option[] }
  /** The user's choice. It holds for every process of this chat. */
  | { type: 'want'; option: string; value: string }
  | { type: 'option-set'; option: string; value: string }
  /** Another one goes on with the chat. */
  | { type: 'agent'; agent: string; login?: string; loginId?: string }
  | { type: 'option-refused'; option: string; reason: string }
  | ({ type: 'text'; text: string } & Of)
  | ({ type: 'thought'; text: string } & Of)
  /** `subagent`: this call has started it. */
  | ({ type: 'tool'; id: string; title?: string; name?: string; kind?: string; status?: string; input?: unknown; output?: string; diffs?: Diff[]; files?: string[]; subagent?: string } & Of)
  | ({ type: 'plan'; entries: PlanEntry[] } & Of)
  | ({ type: 'ask'; rpc: Rpc; title: string; kind?: string; input?: unknown; diffs?: Diff[]; files?: string[]; options: AskOption[] } & Of)
  | { type: 'subagent'; id: string; parent: string | null; title?: string; state?: SubagentState; error?: string }
  /** What a subagent was told by the one that has started it. */
  | { type: 'told'; of: string; id: string; text: string }
  | { type: 'usage'; used: number; size: number }
  /** What the agent thinks the user will say next. Empty: nothing any more. */
  | { type: 'suggested'; text: string }
  | { type: 'commands'; commands: Command[] }
  /** A message that waited was taken back, or put before the others. */
  | { type: 'taken'; user: string }
  | { type: 'first'; user: string }
  | { type: 'turn-end'; error?: string }
  /**
   * The process is gone. `fails`: it would be the same with another one, so waiting messages are not tried again. `again`: it was
   * none of its doing, so they are. */
  | { type: 'gone'; reason: string; fails?: true; again?: true };

/** Why an answer was cut off when the program has ended with its agents. */
export const ENDED_WITH_US = 'The agent was stopped together with Vibeness';

export type Rpc = string | number;
/** `load` repeats the conversation, `resume` does not. `fork` goes on in a copy of it. */
export type Opening = 'resume' | 'load' | 'fork' | 'new';

/**
 * The format of the journal. An event or a field that older cores can do without is passed over by them and changes
 * nothing here. Whatever they would misunderstand raises it, and they leave the chat alone.
 */
export const FORMAT = 1;
/**
 * What is understood here. Only lines that need it say so, or an older core would go on with what is over: 2 is another agent for a chat, 3 that
 * it went back to an earlier message.
 */
export const NEWEST = 3;
export const formatOf = (events: ChatEvent[]): number => Math.max(FORMAT, ...events.map((e) => (e.type === 'back' || e.type === 'forth' ? 3 : e.type === 'agent' ? 2 : FORMAT)));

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
  | { type: 'tool'; id: string; title: string; name?: string; kind?: string; status: string; input?: unknown; output?: string; diffs?: Diff[]; files?: string[]; subagent?: string };

export interface Ask {
  rpc: Rpc;
  title: string;
  kind?: string;
  input?: unknown;
  /** What it would do to files, as far as the agent says so. */
  diffs?: Diff[];
  /** All files that it names. */
  files?: string[];
  options: AskOption[];
  /** The subagent that asks. */
  of?: string;
}

export interface Message {
  id: string;
  role: 'user' | 'agent';
  at: number;
  /** When the agent was done with it. */
  doneAt?: number;
  parts: Part[];
  plan?: PlanEntry[];
  /** In the order of their places in the text. */
  chips?: Chip[];
  context?: Array<{ feature: string; text: string }>;
  error?: string;
  /** The user has stopped it. */
  stopped?: boolean;
  /** The agent got this in a new session and knows nothing of what was said before. */
  anew?: boolean;
}

/** An agent that an agent has started. It can only be read. */
export interface Subagent {
  id: string;
  /** Another subagent, or null for the agent of the chat. */
  parent: string | null;
  /** In the order they began, from 1. */
  number: number;
  title: string;
  state: SubagentState;
  at: number;
  doneAt?: number;
  error?: string;
  /** The call that has started it. */
  call?: string;
  messages: Message[];
}

export interface Chat {
  id: string;
  folder: string;
  /** Others where the agent works, too. */
  folders: string[];
  title: string;
  /** The title is one of the agent, so it may think of another one. */
  isTitled?: boolean;
  at: number;
  profile: string;
  from: Origin | null;
  /** The chat beside which this was asked. It is in no list, and goes with that one. */
  aside: string | null;
  /** The agent of that chat has asked, and not the user. */
  isGuest: boolean;
  isArchived: boolean;
  /** What was there before it went back to an earlier message. */
  before: Pick<Chat, 'messages' | 'session' | 'copyOf' | 'untold' | 'usage'> | null;
  /** Where its agent keeps the login, if that is not the one of the profile: the chat has come from another core. */
  login: string | null;
  /** The login of its agent. Null in chats from before there were any, and for agents that cannot keep them apart. */
  loginId: string | null;
  /** Key in the point `AgentKind`; null for the first one there is, in chats from before there was any. */
  agent: string | null;
  options: Option[];
  commands: Command[];
  wants: Record<string, string>;
  /** What the agent calls this conversation. It outlives the process. */
  session: string | null;
  /** The conversation to copy with the next session. */
  copyOf: string | null;
  /** The session is a new one, and the agent has not been told yet what was said before. */
  untold: boolean;
  messages: Message[];
  /** User messages that the agent has not got yet. */
  waiting: string[];
  asks: Ask[];
  subagents: Subagent[];
  /** How full the memory of the agent is, in tokens. */
  usage: { used: number; size: number } | null;
  /** What the user may want to say next, as the agent thinks. Only right after its answer. */
  suggested: string | null;
  run: null | {
    id: string;
    /** The only mode it may work in. */
    mode: string | null;
    /** It has said what can be chosen; until then that is known from the process before. */
    offered: boolean;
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
    /** The user has told it to stop. */
    stopped?: boolean;
    /** It has got a message at all. */
    asked: boolean;
  };
}

export const EMPTY: Chat = { id: '', folder: '', folders: [], title: '', at: 0, profile: 'default', from: null, aside: null, isGuest: false, isArchived: false, before: null, login: null, loginId: null, agent: null, options: [], commands: [], wants: {}, session: null, copyOf: null, untold: false, messages: [], waiting: [], asks: [], subagents: [], usage: null, suggested: null, run: null };

const isOtherModel = (before: Option[], now: Option[]): boolean => {
  const [a, b] = [before, now].map((all) => all.find((o) => o.kind === 'model')?.current);
  return a !== undefined && b !== undefined && a !== b;
};

export function replay(chat: Chat, line: JournalLine): Chat {
  let next = chat;
  for (const event of line.events) next = step(next, event, line);
  if (line.seq !== undefined && next.run) next = { ...next, run: { ...next.run, seq: line.seq } };
  return next;
}

/** Changes the answer in progress, or begins one. */
function answer(messages: Message[], line: JournalLine, going: boolean, change: (message: Message) => Partial<Message>): Message[] {
  const last = messages.at(-1);
  if (last?.role === 'agent' && going) return [...messages.slice(0, -1), { ...last, ...change(last) }];
  const next: Message = { id: `a${line.n}`, role: 'agent', at: line.at, parts: [] };
  return [...messages, { ...next, ...change(next) }];
}

function addText(parts: Part[], type: 'text' | 'thought', text: string): Part[] {
  const last = parts.at(-1);
  return last?.type === type ? [...parts.slice(0, -1), { type, text: last.text + text }] : [...parts, { type, text }];
}

type ToolEvent = Extract<ChatEvent, { type: 'tool' }>;
type ToolPart = Extract<Part, { type: 'tool' }>;
const isCall = (id: string) => (p: Part): p is ToolPart => p.type === 'tool' && p.id === id;

/** News about a call go to where it is: they may come long after its message. Null if there is no such call. */
function updateCall(messages: Message[], { type: _, of: __, ...news }: ToolEvent): Message[] | null {
  const at = messages.findLastIndex((m) => m.parts.some(isCall(news.id)));
  if (at === -1) return null;
  const said = Object.fromEntries(Object.entries(news).filter(([, value]) => value !== undefined));
  const parts = messages[at]!.parts.map((p) => (isCall(news.id)(p) ? { ...p, ...said, ...(p.status === 'failed' && { status: 'failed' }) } : p));
  return messages.with(at, { ...messages[at]!, parts });
}

const newCall = ({ type, of: _, title, status = 'pending', ...call }: ToolEvent): ToolPart => ({ type, title: title ?? call.name ?? 'Tool', status, ...call });

type Said = Extract<ChatEvent, { type: 'text' | 'thought' | 'tool' | 'plan' }>;

/** What an agent says or does, in its own chat. Nobody asked for what comes after the end, except news about a call. */
function say(messages: Message[], e: Said, line: JournalLine, going: boolean, open = going): Message[] {
  if (e.type === 'tool') {
    const known = updateCall(messages, e);
    if (known || !open) return known ?? messages;
    return answer(messages, line, going, ({ parts }) => ({ parts: [...parts, newCall(e)] }));
  }
  if (!open) return messages;
  if (e.type === 'plan') return answer(messages, line, going, () => ({ plan: e.entries }));
  return answer(messages, line, going, ({ parts }) => ({ parts: addText(parts, e.type, e.text) }));
}

/** What the user has written in the meantime waits below the answer in progress. */
function inAnswer(chat: Chat, change: (messages: Message[]) => Message[]): Message[] {
  const first = chat.messages.findIndex((m) => chat.waiting.includes(m.id));
  if (first === -1) return change(chat.messages);
  return [...change(chat.messages.slice(0, first)), ...chat.messages.slice(first)];
}

function endTurn(chat: Chat, line: JournalLine, error?: string): Chat {
  if (!chat.run?.working) return chat;
  const messages = inAnswer(chat, (said) =>
    said.at(-1)?.role === 'agent' || error ? answer(said, line, true, () => ({ doneAt: line.at, ...(error && { error }), ...(chat.run?.stopped && { stopped: true }) })) : said,
  );
  return { ...chat, messages, asks: [], run: { ...chat.run, working: false } };
}

export const isActive = ({ state }: Pick<Subagent, 'state'>): boolean => state === 'running' || state === 'waiting';
const done = (messages: Message[], at: number) => messages.map((m) => (m.role === 'agent' && m.doneAt === undefined ? { ...m, doneAt: at } : m));

function changeSubagent(chat: Chat, id: string, change: (agent: Subagent) => Partial<Subagent>): Chat {
  return { ...chat, subagents: chat.subagents.map((a) => (a.id === id ? { ...a, ...change(a) } : a)) };
}

/** Brings news of a call to the chat of whoever has made it. */
function tellCaller(chat: Chat, parent: string | null, news: ToolEvent): Chat {
  if (parent !== null) return changeSubagent(chat, parent, ({ messages }) => ({ messages: updateCall(messages, news) ?? messages }));
  return { ...chat, messages: updateCall(chat.messages, news) ?? chat.messages };
}

function endSubagent(chat: Chat, id: string, state: SubagentState, at: number, error?: string): Chat {
  const { parent, call } = chat.subagents.find((a) => a.id === id)!;
  const next = changeSubagent(chat, id, ({ messages }) => ({ state, error, doneAt: at, messages: done(messages, at) }));
  return call === undefined ? next : tellCaller(next, parent, { type: 'tool', id: call, status: state === 'failed' ? 'failed' : 'completed' });
}

function subagentStep(chat: Chat, e: Extract<ChatEvent, { type: 'subagent' }>, line: JournalLine): Chat {
  const known = chat.subagents.find((a) => a.id === e.id);
  const next: Chat = known
    ? changeSubagent(chat, e.id, () => ({ ...(e.title && { title: e.title }) }))
    : {
        ...chat,
        subagents: [...chat.subagents, { id: e.id, parent: e.parent, number: chat.subagents.length + 1, title: e.title ?? 'Subagent', state: 'running', at: line.at, messages: [] }],
      };
  if (e.state === undefined) return next;
  if (e.state === 'running' || e.state === 'waiting') return changeSubagent(next, e.id, () => ({ state: e.state, error: undefined, doneAt: undefined }));
  return endSubagent(next, e.id, e.state, known?.doneAt ?? line.at, e.error);
}

function step(chat: Chat, e: ChatEvent, line: JournalLine): Chat {
  const { run } = chat;
  switch (e.type) {
    case 'created':
      return { ...EMPTY, id: e.id, folder: e.folder, title: e.title, agent: e.agent ?? null, profile: e.profile ?? EMPTY.profile, from: e.from ?? null, aside: e.aside ?? null, isGuest: e.guest === true, login: e.login ?? null, loginId: e.loginId ?? null, at: line.at };
    case 'trusted':
      return { ...chat, from: null };
    case 'folders':
      return { ...chat, folders: e.folders };
    case 'own':
      return { ...chat, aside: null, isGuest: false };
    case 'archived':
      return { ...chat, isArchived: e.on };
    case 'back': {
      const at = chat.messages.findIndex((m) => m.id === e.to && m.role === 'user');
      if (at === -1) return chat;
      const messages = chat.messages.slice(0, at);
      const { session, copyOf, untold, usage } = chat;
      return { ...chat, messages, waiting: [], session: null, copyOf: null, usage: null, suggested: null, untold: messages.some((m) => m.role === 'agent' && m.parts.length > 0), before: chat.before ?? { messages: chat.messages, session, copyOf, untold, usage } };
    }
    case 'forth':
      return chat.before ? { ...chat, ...chat.before, before: null } : chat;
    case 'renamed':
      return { ...chat, title: e.title, isTitled: e.by === 'agent' };
    case 'user':
      return {
        ...chat,
        at: line.at,
        before: null,
        // Whoever writes in it needs it again.
        isArchived: false,
        suggested: null,
        waiting: [...chat.waiting, e.id],
        messages: [...chat.messages, { id: e.id, role: 'user', at: line.at, parts: [{ type: 'text', text: e.text }], context: e.context, ...(e.chips && { chips: e.chips }) }],
      };
    case 'start':
      return { ...chat, run: { id: e.run, mode: e.mode ?? null, offered: false, seq: 0, calls: {}, sent: 0, ready: false, can: [], opening: null, session: null, told: {}, setting: null, working: false, asked: false } };
    case 'out': {
      if (!run) return chat;
      const sent = run.sent + 1;
      const calls = ['initialize', 'session', 'option', 'prompt'].includes(e.what) ? { ...run.calls, [sent]: e.what } : run.calls;
      const opening = e.what === 'session' ? (e.how ?? 'new') : run.opening;
      const next = { ...chat, run: { ...run, sent, calls, opening } };
      if (e.what === 'option') return { ...next, run: { ...next.run, setting: e.name!, told: { ...run.told, [e.name!]: e.value! } } };
      if (e.what === 'cancel') return { ...next, run: { ...next.run, stopped: true } };
      if (e.what === 'answer') return { ...next, asks: chat.asks.filter((a) => a.rpc !== e.rpc) };
      if (e.what !== 'prompt') return next;
      // The answer belongs below the message it answers, also when others were waiting.
      const asked = chat.messages.find((m) => m.id === e.user);
      // Said by a host, perhaps, that is not what it was.
      if (!asked) return next;
      const message = chat.untold ? { ...asked, anew: true } : asked;
      const rest = chat.messages.filter((m) => m !== asked);
      const at = rest.findIndex((m) => chat.waiting.includes(m.id));
      return {
        ...next,
        messages: at === -1 ? [...rest, message] : [...rest.slice(0, at), message, ...rest.slice(at)],
        waiting: chat.waiting.filter((id) => id !== e.user),
        untold: false,
        run: { ...next.run, working: true, stopped: false, asked: true },
      };
    }
    case 'ready':
      return run ? { ...chat, run: { ...run, ready: true, can: e.can ?? [] } } : chat;
    case 'session':
      if (!run) return chat;
      return {
        ...chat,
        session: e.id,
        copyOf: null,
        // A chat from elsewhere may have no session that could be gone on with.
        untold: run.opening === 'new' ? Boolean(chat.session) || chat.messages.some((m) => m.role === 'agent' && m.parts.length > 0) : chat.untold,
        run: { ...run, session: e.id, opening: null },
      };
    case 'copy':
      return { ...chat, copyOf: e.of };
    case 'session-failed':
      return run ? { ...chat, run: { ...run, opening: null, can: run.can.filter((how) => how !== e.how) } } : chat;
    case 'options':
      return heard({ ...chat, ...(isOtherModel(chat.options, e.options) && { usage: null }), run: run && { ...run, offered: true }, options: e.options.map((o) => ({ ...o, refused: chat.options.find((known) => known.id === o.id)?.refused })) });
    case 'want': {
      if (!run) return { ...chat, wants: { ...chat.wants, [e.option]: e.value } };
      const { [e.option]: _, ...told } = run.told;
      return heard({ ...chat, wants: { ...chat.wants, [e.option]: e.value }, run: { ...run, told } });
    }
    case 'option-set':
      // Another model counts anew.
      return heard({ ...change(chat, e.option, { current: e.value, refused: undefined }), ...(chat.options.some((o) => o.id === e.option && o.kind === 'model' && o.current !== e.value) && { usage: null }), run: run && settled(run, e.option) });
    case 'agent':
      // What the one before has offered, and how full it was, is nothing of this one.
      return { ...chat, agent: e.agent, login: e.login ?? null, loginId: e.loginId ?? null, session: null, copyOf: null, options: [], commands: [], wants: {}, usage: null };
    case 'option-refused':
      return { ...change(chat, e.option, { refused: e.reason }), run: run && settled(run, e.option) };
    case 'text':
    case 'thought':
    case 'tool':
    case 'plan': {
      let next = chat;
      // The caller is known by the subagent it has started, to hear of its end.
      if (e.type === 'tool' && e.subagent) next = changeSubagent(next, e.subagent, () => ({ call: e.id }));
      if (e.of === undefined) return { ...next, messages: inAnswer(next, (said) => say(said, e, line, run?.working ?? false)) };
      return changeSubagent(next, e.of, ({ messages }) => {
        const last = messages.at(-1);
        return { messages: say(messages, e, line, last?.role === 'agent' && last.doneAt === undefined, true) };
      });
    }
    case 'subagent':
      return subagentStep(chat, e, line);
    case 'told': {
      const agent = chat.subagents.find((a) => a.id === e.of);
      if (!agent || agent.messages.some((m) => m.id === e.id)) return chat;
      const message: Message = { id: e.id, role: 'user', at: line.at, parts: [{ type: 'text', text: e.text }] };
      // Only what it was told says what it is for.
      const title = agent.title === 'Subagent' ? e.text.split('\n')[0]!.slice(0, 120) : agent.title;
      return changeSubagent(chat, e.of, ({ messages }) => ({ title, messages: [...done(messages, line.at), message] }));
    }
    case 'commands':
      return { ...chat, commands: e.commands };
    case 'taken':
      return { ...chat, waiting: chat.waiting.filter((id) => id !== e.user), messages: chat.messages.filter((m) => m.id !== e.user || !chat.waiting.includes(m.id)) };
    case 'first': {
      const first = chat.messages.find((m) => m.id === e.user);
      if (!first || !chat.waiting.includes(e.user)) return chat;
      const at = chat.messages.findIndex((m) => chat.waiting.includes(m.id));
      const rest = chat.messages.filter((m) => m !== first);
      return { ...chat, waiting: [e.user, ...chat.waiting.filter((id) => id !== e.user)], messages: [...rest.slice(0, at), first, ...rest.slice(at)] };
    }
    case 'suggested':
      // The user may have been quicker.
      return { ...chat, suggested: chat.waiting.length === 0 && !chat.run?.working ? e.text || null : null };
    case 'usage':
      return { ...chat, usage: { used: e.used, size: e.size } };
    case 'ask':
      return { ...chat, asks: [...chat.asks, { rpc: e.rpc, title: e.title, kind: e.kind, input: e.input, diffs: e.diffs, files: e.files, options: e.options, of: e.of }] };
    case 'turn-end':
      return endTurn({ ...chat, at: line.at }, line, e.error);
    case 'gone':
      // Its subagents end with it.
      for (const agent of chat.subagents) if (isActive(agent)) chat = endSubagent(chat, agent.id, 'stopped', line.at);
      // It did not even begin: trying again with the same messages would go on for ever.
      if (run && !e.again && (!run.asked || e.fails) && chat.waiting.length > 0) {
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

const nameOf = (chip: Chip) => (chip.kind === 'path' ? `@${chip.path}` : `[${chip.name}]`);

/** A message in plain words, for titles, lists and searching. */
export function wordsOf({ parts, chips = [] }: Pick<Message, 'parts' | 'chips'>): string {
  let at = 0;
  return parts.map((p) => (p.type === 'text' ? p.text : '')).join('').replaceAll(CHIP, () => (chips[at] ? nameOf(chips[at++]!) : ''));
}

/** What a chat is called until somebody or its agent has thought of something better: the beginning of the first message. */
export const beginningOf = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, 60).trim();

/** Whether the agent may name it. A name that somebody has given stays, and so does that of a chat from elsewhere. */
export function mayTitle({ title, isTitled, messages }: Chat): boolean {
  const first = messages.find((m) => m.role === 'user');
  return isTitled === true || (first !== undefined && beginningOf(wordsOf(first)) === beginningOf(title));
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
  from: Origin | null;
  /** See `Chat`. */
  aside: string | null;
  isGuest: boolean;
  isArchived: boolean;
  at: number;
  status: ChatStatus;
  /** Why the journal cannot be read to its end. Nothing is written to it any more. */
  error: string | null;
  agent: string | null;
  /** What the agent calls it. */
  session: string | null;
  /** Without what they have said. */
  subagents: SubagentSummary[];
}
export type SubagentSummary = Pick<Subagent, 'id' | 'parent' | 'number' | 'title' | 'state'>;

export const summaryOf = (chat: Chat, error: string | null = null): ChatSummary => ({
  id: chat.id,
  folder: chat.folder,
  title: chat.title,
  profile: chat.profile,
  from: chat.from,
  aside: chat.aside,
  isGuest: chat.isGuest,
  isArchived: chat.isArchived,
  at: chat.at,
  status: error === null ? statusOf(chat) : 'broken',
  error,
  agent: chat.agent,
  session: chat.session,
  subagents: chat.subagents.map(({ id, parent, number, title, state }) => ({ id, parent, number, title, state: chat.asks.some((a) => a.of === id) ? 'waiting' : state })),
});
