import { randomUUID } from 'node:crypto';
import { cut, short } from './acp.ts';
import type { Chip, ChatEvent, JournalLine, Origin, Part, PlanEntry, SubagentState } from './chat.ts';
import type { NewChip } from './chats.ts';

/** A question and what the agent has made of it. */
export interface BroughtTurn {
  at: number;
  /** `CHIP` stands for the next of the chips. */
  text: string;
  chips?: NewChip[];
  parts: Part[];
  plan?: PlanEntry[];
  /** When the agent began to answer, and when it was done. */
  answeredAt?: number;
  doneAt?: number;
  error?: string;
}

export interface BroughtSubagent {
  /** The call that has started it names it in `subagent`. */
  id: string;
  /** One that stands before it in the list, or null for the agent of the chat. */
  parent: string | null;
  title: string;
  state: SubagentState;
  at: number;
  doneAt?: number;
  error?: string;
  messages: Array<{ role: 'user' | 'agent'; at: number; parts: Part[] }>;
}

/** A chat that was held elsewhere, whole and with its times. */
export interface BroughtChat {
  profile: string;
  /** The same key is the same chat, so nothing comes twice. */
  key: string;
  folder: string;
  title: string;
  at: number;
  /** May be one that is not there: such a chat can be read. */
  agent?: string;
  /** The login that has the conversation, see `logins.ts`. */
  loginId?: string;
  /** The folder it keeps the login in, see `created` in `chat.ts`. */
  login?: string;
  wants?: Record<string, string>;
  /** Who has begun it, if not the owner. Its agent stays as limited as it was. */
  from?: Origin;
  /** What the agent calls the conversation, to go on with it. */
  session?: string;
  /** It is a question beside this chat. */
  aside?: string;
  /** The conversation belongs to somebody else: the agent goes on in a copy of it. */
  copy?: true;
  usage?: { used: number; size: number };
  turns: BroughtTurn[];
  subagents?: BroughtSubagent[];
}

/** Puts together who has said what, in the order it was said. */
export class Turns {
  readonly all: BroughtTurn[] = [];

  user(at: number, text: string, chips: NewChip[] = []): void {
    this.all.push({ at, text, chips, parts: [] });
  }

  /** The answer in progress. What an agent has said without a question gets one that says so. */
  answer(at: number): BroughtTurn {
    if (this.all.length === 0) this.user(at, '(What was asked here was not kept)');
    const turn = this.all.at(-1)!;
    turn.answeredAt ??= at;
    turn.doneAt = Math.max(at, turn.doneAt ?? 0);
    return turn;
  }
}

/** Two texts in a row were two texts, and would be one word after the other. */
const apart = (part: Part, before: Part | undefined): string =>
  part.type === 'tool' ? '' : before?.type === part.type ? `\n\n${part.text}` : part.text;

function* eventsOf(parts: Part[], idOf: (id: string) => string, of?: string): Generator<ChatEvent> {
  const own = of === undefined ? {} : { of };
  for (const [i, part] of parts.entries()) {
    if (part.type !== 'tool') {
      if (part.text) yield { type: part.type, text: apart(part, parts[i - 1]), ...own };
      continue;
    }
    const { id, title, name, kind, status, input, output, diffs, subagent } = part;
    const whole = diffs?.map(({ path, before, after }) => ({ path, before: before && cut(before), after: after && cut(after) }));
    yield { type: 'tool', id: idOf(id), title, name, kind, status, input: short(input), output: output && cut(output), diffs: whole, subagent, ...own };
  }
}

/**
 * The journal this chat would have, had it been held here: the same events, so whatever reads a journal can read this one, too.
 * `keep` puts a file beside it.
 */
export function* journalOf(chat: BroughtChat, id: string, keep: (chip: NewChip) => Chip, format: number): Generator<JournalLine> {
  let n = 0;
  const line = (at: number, ...events: ChatEvent[]): JournalLine => ({ n: ++n, ...(n === 1 && { v: format }), at, events });
  /** In a chat, a call has a name of its own. Elsewhere they may begin anew with every answer. */
  const seen = new Set<string>();
  const names = () => {
    const mine = new Map<string, string>();
    return (call: string): string => {
      let name = mine.get(call);
      if (name === undefined) {
        name = seen.has(call) ? `${call}-${n}` : call;
        seen.add(name);
        mine.set(call, name);
      }
      return name;
    };
  };
  const { folder, title, agent, profile, from, aside, wants = {}, session, turns, subagents = [], usage } = chat;
  yield line(chat.at, { type: 'created', id, folder, title, agent, profile, from, aside, login: chat.login, loginId: chat.loginId }, ...Object.entries(wants).map(([option, value]): ChatEvent => ({ type: 'want', option, value })));
  yield line(chat.at, { type: 'start', run: 'elsewhere' }, { type: 'ready' }, ...(session === undefined ? [] : [chat.copy ? ({ type: 'copy', of: session } as const) : ({ type: 'session', id: session } as const)]));
  // Before the calls that have started them.
  for (const s of subagents) yield line(s.at, { type: 'subagent', id: s.id, parent: s.parent, title: s.title, state: 'running' });
  let last = chat.at;
  for (const { at, text, chips = [], parts, plan, answeredAt = at, doneAt = answeredAt, error } of turns) {
    const user = randomUUID();
    const kept = chips.map(keep);
    yield line(at, { type: 'user', id: user, text, context: [], ...(kept.length > 0 && { chips: kept }) }, { type: 'out', what: 'prompt', user, line: '' });
    const said = [...eventsOf(parts, names()), ...(plan?.length ? [{ type: 'plan' as const, entries: plan }] : [])];
    if (said.length > 0) yield line(answeredAt, ...said);
    yield line(doneAt, { type: 'turn-end', ...(error && { error }) });
    last = Math.max(last, doneAt);
  }
  for (const s of subagents) {
    for (const m of s.messages) {
      if (m.role === 'user') yield line(m.at, { type: 'told', of: s.id, id: randomUUID(), text: m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n\n') });
      else yield line(m.at, ...eventsOf(m.parts, names(), s.id));
    }
    // Nobody is at it any more.
    const state = s.state === 'running' || s.state === 'waiting' ? 'stopped' : s.state;
    yield line(s.doneAt ?? s.messages.at(-1)?.at ?? s.at, { type: 'subagent', id: s.id, parent: s.parent, state, ...(s.error && { error: s.error }) });
  }
  yield line(last, ...(usage ? [{ type: 'usage' as const, ...usage }] : []), { type: 'gone', reason: 'The chat was brought here from elsewhere' });
}

const isTime = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Throws before anything is written. */
export function check({ key, folder, title, at, agent, wants = {}, session, turns, subagents = [] }: BroughtChat, isFolder: (folder: string) => boolean): void {
  const wrong = (what: string): never => {
    throw new Error(`This chat cannot be brought here: ${what}`);
  };
  if (!key) wrong('it has no key');
  if (typeof folder !== 'string' || !isFolder(folder)) wrong('its folder has to be a whole path');
  if (typeof title !== 'string' || !title.trim()) wrong('it has no title');
  if (agent !== undefined && !/^[\w-]+\.[\w-]+$/.test(agent)) wrong(`${agent} is not the name of an agent`);
  if (session !== undefined && (typeof session !== 'string' || !session)) wrong('its session has no name');
  if (!Object.values(wants).every((value) => typeof value === 'string')) wrong('its choices make no sense');
  if (!isTime(at) || !turns.every((t) => [t.at, t.answeredAt ?? 0, t.doneAt ?? 0].every(isTime))) wrong('its times make no sense');
  if (!turns.every((t) => typeof t.text === 'string' && Array.isArray(t.parts))) wrong('its messages make no sense');
  const known = new Set<string | null>([null]);
  for (const s of subagents) {
    if (!s.id || known.has(s.id) || !known.has(s.parent) || !isTime(s.at)) wrong('its subagents make no sense');
    known.add(s.id);
  }
  if (turns.some((t) => t.parts.some((p) => p.type === 'tool' && p.subagent !== undefined && !known.has(p.subagent)))) wrong('it names a subagent that is not there');
}
