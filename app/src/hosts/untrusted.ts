/**
 * What a host says is only looked at through these: another computer may be somebody else's by now. Each reads one thing, takes
 * the fields it knows and nothing else, and throws if one of them is not what it should be. What gets through is text and
 * numbers. No address, path or code among it is ever followed here.
 */
import type { ChatEvent, ChatSummary, JournalLine } from '../base/chat.ts';
import type { AgentInfo } from '../base/core.ts';
import type { Profile } from '../base/profiles.ts';

type Read<T> = (value: unknown) => T;
type Shape = Record<string, Read<any>>;

const wrong = (what: string): never => {
  throw new Error(`The host sends ${what} that makes no sense`);
};
export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (most: number): Read<string> => (v) => (typeof v === 'string' ? v.slice(0, most) : wrong('a text'));
const exact = (pattern: RegExp): Read<string> => (v) => (typeof v === 'string' && pattern.test(v) ? v : wrong('a name'));
const number: Read<number> = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : wrong('a number'));
const flag: Read<boolean> = (v) => v === true;
const one = <T extends string>(...all: T[]): Read<T> => (v) => (all.includes(v as T) ? (v as T) : wrong('a word'));
const maybe = <T>(read: Read<T>): Read<T | undefined> => (v) => (v === undefined || v === null ? undefined : read(v));
const orNull = <T>(read: Read<T>): Read<T | null> => (v) => (v === undefined || v === null ? null : read(v));
const list = <T>(read: Read<T>, most: number): Read<T[]> => (v) => (Array.isArray(v) ? v.slice(0, most).map(read) : wrong('a list'));
const fields = (shape: Shape): Read<any> => (v) => {
  if (!isRecord(v)) return wrong('something');
  const found: Record<string, unknown> = {};
  for (const [name, read] of Object.entries(shape)) {
    const value = read(Object.hasOwn(v, name) ? v[name] : undefined);
    if (value !== undefined) found[name] = value;
  }
  return found;
};
const words = (most: number): Read<Record<string, string>> => (v) =>
  isRecord(v) ? Object.fromEntries(Object.entries(v).slice(0, 200).map(([name, value]) => [name.slice(0, 200), text(most)(value)])) : wrong('a list of words');
/** Of a tool: whatever it is, but not without a bottom. */
const anything: Read<unknown> = (v) => {
  const isFlat = (value: unknown, depth: number): boolean => typeof value !== 'object' || value === null || (depth > 0 && Object.values(value).every((inner) => isFlat(inner, depth - 1)));
  return isFlat(v, 30) ? v : wrong('a call');
};

export const readName = exact(/^[\w-]{1,100}$/);
const name = readName;
const id = text(300);
const line = text(1_000);
const long = text(2_000_000);
const agentName = exact(/^[\w-]{1,80}\.[\w-]{1,80}$/);

const origin = orNull(() => ({ kind: 'page' as const }));
const subagentState = one('running', 'waiting', 'done', 'failed', 'stopped');

const summary: Read<ChatSummary> = fields({
  id: name, folder: text(4_000), title: line, profile: name, from: origin, aside: orNull(name), isGuest: flag, isArchived: flag, at: number, status: one('idle', 'working', 'asks', 'failed', 'broken'), error: orNull(line), agent: orNull(agentName), session: orNull(id),
  subagents: list(fields({ id, parent: orNull(id), number, title: line, state: subagentState }), 500),
});
export const readChats: Read<ChatSummary[]> = list(summary, 10_000);

const option = fields({ id, kind: one('model', 'effort', 'mode', 'other'), name: line, choices: list(fields({ id, name: line, about: maybe(line) }), 500), current: id, via: one('config', 'model', 'mode'), refused: maybe(line) });
const command = fields({ name: line, about: maybe(text(5_000)), hint: maybe(line) });
/** Its sign is drawn from what the agent of the same name has here. */
export const readAgents: Read<AgentInfo[]> = list(
  (v) => ({ ...fields({ id: agentName, title: line, missing: orNull(line), install: maybe(line), oneLogin: flag, signIn: orNull(line), options: list(option, 100), commands: list(command, 2_000) })(v), mark: null }),
  200,
);
export const readProfiles: Read<Profile[]> = list(fields({ id: name, name: line, color: exact(/^#[0-9a-f]{6}$/i), icon: maybe(text(20)), folder: text(4_000), agent: maybe(agentName), wants: (v) => (isRecord(v) ? Object.fromEntries(Object.entries(v).slice(0, 200).map(([agent, wants]) => [agent.slice(0, 200), words(300)(wants)])) : wrong('wishes')) }), 1_000);

const of = maybe(id);
const rpc = (v: unknown) => (typeof v === 'number' ? number(v) : id(v));
const diffs = maybe(list(fields({ path: text(4_000), before: maybe(long), after: maybe(long) }), 1_000));
const files = maybe(list(text(4_000), 1_000));
const chip = (v: unknown) =>
  isRecord(v) && v.kind === 'file' ? fields({ kind: one('file'), id: name, name: line, type: line })(v)
  : isRecord(v) && v.kind === 'path' ? fields({ kind: one('path'), path: text(4_000), folder: maybe(flag) })(v)
  : fields({ kind: one('note'), name: line, text: long })(v);

const EVENTS: { [type in ChatEvent['type']]: Shape } = {
  created: { id: name, folder: text(4_000), title: line, agent: maybe(agentName), profile: maybe(name), from: maybe(origin), aside: maybe(name), guest: maybe(flag) },
  own: {},
  archived: { on: flag },
  back: { to: id },
  forth: {},
  trusted: {},
  folders: { folders: list(text(4_000), 20) },
  suggested: { text: line },
  renamed: { title: line, by: maybe(one('agent')) },
  user: { id, text: long, context: list(fields({ feature: line, text: long }), 200), chips: maybe(list(chip, 100)), call: maybe(line) },
  start: { run: id, mode: maybe(id) },
  out: { what: one('initialize', 'session', 'option', 'prompt', 'cancel', 'answer', 'refuse'), name: maybe(id), value: maybe(id), user: maybe(id), rpc: maybe(rpc), option: maybe(id), how: maybe(one('resume', 'load', 'fork', 'new')) },
  ready: { can: maybe(list(one('resume', 'load', 'fork', 'new'), 10)) },
  session: { id },
  copy: { of: id },
  'session-failed': { how: one('resume', 'load', 'fork', 'new') },
  options: { options: list(option, 100) },
  agent: { agent: agentName, login: maybe(text(4_000)) },
  want: { option: id, value: id },
  'option-set': { option: id, value: id },
  'option-refused': { option: id, reason: line },
  text: { text: long, of },
  thought: { text: long, of },
  tool: { id, title: maybe(text(20_000)), name: maybe(line), kind: maybe(line), status: maybe(line), input: maybe(anything), output: maybe(long), diffs, files, subagent: maybe(id), of },
  plan: { entries: list(fields({ text: text(20_000), status: one('pending', 'in_progress', 'completed') }), 1_000), of },
  ask: { rpc, title: text(20_000), kind: maybe(line), input: maybe(anything), diffs, files, options: list(fields({ id, name: line, kind: maybe(line) }), 100), of },
  subagent: { id, parent: orNull(id), title: maybe(line), state: maybe(subagentState), error: maybe(line) },
  told: { of: id, id, text: long },
  usage: { used: number, size: number },
  commands: { commands: list(command, 2_000) },
  taken: { user: id },
  first: { user: id },
  'turn-end': { error: maybe(text(20_000)) },
  gone: { reason: text(20_000), fails: maybe(flag), again: maybe(flag) },
};

/** As the window gets it, which goes on from there by itself. An event that is not known here is left out. */
export function readJournalLine(value: unknown): JournalLine {
  const { n, v, at, seq, events } = isRecord(value) ? value : wrong('a line');
  if (!Array.isArray(events)) return wrong('a line');
  return {
    n: number(n), at: number(at), ...(v !== undefined && { v: number(v) }), ...(seq !== undefined && { seq: number(seq) }),
    events: events.slice(0, 10_000).flatMap((event): ChatEvent[] => (isRecord(event) && typeof event.type === 'string' && Object.hasOwn(EVENTS, event.type) ? [{ type: event.type, ...fields(EVENTS[event.type as ChatEvent['type']])(event) }] : [])),
  };
}

const PICTURES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'text/plain', 'application/octet-stream'];
/** What a window may be shown under its own address: nothing that a browser would run. */
export function readFile(value: unknown, data: Buffer | null): { type: string; bytes: Buffer } {
  const { type } = fields({ type: one(...PICTURES) })(value);
  if (!data || data.length > 20_000_000) throw new Error('This is no file');
  return { type, bytes: data };
}

const account = fields({ signedIn: flag, name: maybe(line) });
const there = fields({ login: orNull(one('computer', 'own', 'folder')), account: orNull(account), other: orNull(account), shared: list(fields({ id: name, name: line }), 100) });
/** To the calls of the base. Those of features are read by their half in the window. */
export const ANSWERS: Record<string, Read<unknown>> = {
  'chats.create': name,
  'chats.send': id,
  'chats.take': flag,
  'chats.remove': fields({ removed: flag, verdict: one('allow', 'ask', 'deny'), reasons: list(line, 100) }),
  'agents.account': orNull(account),
  'agents.login': there,
  'agents.use-login': there,
};
