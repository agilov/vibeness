/**
 * What a feature gets to see: a copy with the fields of `types.ts` and no others. Whatever else it found, somebody would use, and
 * then the base could never change again. The same thing always has the same copy, so a window draws nothing twice.
 */
import { statusOf, type Chat, type ChatSummary, type Message, type Part, type Subagent } from '../base/chat.ts';
import type { Client } from '../base/clients.ts';
import type { AgentInfo } from '../base/core.ts';
import type { Profile } from '../base/profiles.ts';
import { hostOf } from '../hosts/ids.ts';
import type { Readable } from '../kernel/cell.ts';
import type * as open from './types.ts';

function copies<A extends object, B extends object>(make: (from: A) => B): (from: A) => B {
  const known = new WeakMap<A, B>();
  return (from) => {
    let copy = known.get(from);
    if (!copy) known.set(from, (copy = Object.freeze(make(from))));
    return copy;
  };
}
const all = <A, B>(list: A[], show: (one: A) => B): B[] => Object.freeze(list.map(show)) as B[];
/** What is made anew every time it changes anyway, and holds nothing that is not public. */
const same = <T extends object>(one: T): T => Object.freeze({ ...one });

const showOption = ({ id, kind, name, choices, current }: Chat['options'][number]): open.Option => Object.freeze({ id, kind, name, choices: all(choices, same), current });
const showCommand = ({ name, about, hint }: Chat['commands'][number]): open.AgentCommand => Object.freeze({ name, about, hint });

export const showCall = copies(({ type, id, title, name, kind, status, input, output, diffs }: Extract<Part, { type: 'tool' }>): open.ToolCall => ({ type, id, title, name, kind, status, input, output, diffs: diffs && all(diffs, same) }));
export const showMessage = copies(({ id, role, at, doneAt, parts, plan, chips, error }: Message): open.Message => ({
  id, role, at, doneAt, error,
  parts: all(parts, (part) => (part.type === 'tool' ? showCall(part) : same(part))),
  plan: plan && all(plan, same),
  chips: chips && all(chips, same),
}));
const showSubagent = copies(({ id, parent, number, title, state, at, doneAt, error, messages }: Subagent): open.Subagent => ({ id, parent, number, title, state, at, doneAt, error, messages: all(messages, showMessage) }));

export const showChat = copies((chat: Chat): open.Chat => ({
  id: chat.id,
  host: hostOf(chat.id),
  folder: chat.folder,
  status: statusOf(chat),
  title: chat.title,
  at: chat.at,
  profile: chat.profile,
  agent: chat.agent,
  options: all(chat.options, showOption),
  commands: all(chat.commands, showCommand),
  messages: all(chat.messages, showMessage),
  waiting: all(chat.waiting, (id) => id),
  asks: all(chat.asks, ({ title, kind, input, options }): open.Ask => Object.freeze({ title, kind, input, options: all(options, same) })),
  subagents: all(chat.subagents, showSubagent),
  usage: chat.usage && same(chat.usage),
}));
export const showSummary = copies(({ id, folder, title, profile, at, status, error, agent }: ChatSummary): open.ChatSummary => ({ id, host: hostOf(id), folder, title, profile, at, status, error, agent }));
export const showProfile = copies(({ id, name, color, icon, folder }: Profile): open.Profile => ({ id, name, color, icon, folder }));
export const showAgent = copies(({ id, title, mark, missing, options, commands }: AgentInfo): open.AgentInfo => ({ id, title, mark: mark && same(mark), missing, options: all(options, showOption), commands: all(commands, showCommand) }));

/** Whom the copies stand for: what else is known about a client counts when the feature asks what they may do. */
const real = new WeakMap<object, Client>();
export const showClient = copies((client: Client): open.Client => {
  const copy: open.Client = client.kind === 'owner' ? { kind: 'owner' } : { kind: 'project', folder: client.folder, profile: client.profile };
  real.set(copy, client);
  return copy;
});
export const clientOf = (client: open.Client): Client => real.get(client) ?? (client as Client);

/** To be read and followed, and nothing else. */
export function reading<A, B>(source: Readable<A>, show: (value: A) => B): Readable<B> {
  let last: { value: A; shown: B } | null = null;
  return {
    get() {
      const value = source.get();
      if (!last || !Object.is(last.value, value)) last = { value, shown: show(value) };
      return last.shown;
    },
    subscribe: (listener) => source.subscribe(listener),
    version: () => source.version(),
  };
}
export const showAll = <A, B>(show: (one: A) => B) => (list: A[]): B[] => all(list, show);

/** What is kept, asked for or added has a name that goes into files, addresses and the tools of agents, and stays there. */
export function named(what: string, name: unknown): void {
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(name)) throw new Error(`${what} “${String(name).slice(0, 60)}” needs another name: lower case letters, digits, - and _, 40 at most`);
}
