/**
 * What features get to see of Vibeness. Public: whatever stands here holds for every later version (docs/HUB.md). So this
 * file imports nothing of the base, which may change, and the base has more than what is said here.
 *
 * To be added at any time: another field in what a feature gets, a field that may be missing in what it gives, and another
 * kind of something. So a feature passes over kinds that it does not know.
 */

/** Something about a chat that can be chosen, such as its model. The agent says what there is. */
export interface Option {
  id: string;
  kind: 'model' | 'effort' | 'mode' | 'other';
  name: string;
  choices: Array<{ id: string; name: string; about?: string }>;
  current: string;
}

/** Something the agent does when a message begins with `/<name>`. */
export interface AgentCommand {
  name: string;
  about?: string;
  /** What to write behind it. */
  hint?: string;
}

/** What was sent along with a message. In the text, `CHIP` stands where it was put. */
export type Chip =
  /** A picture or a text. */
  | { kind: 'file'; id: string; name: string; type: string }
  /** A file or folder of the project. */
  | { kind: 'path'; path: string; folder?: true }
  /** Something a feature describes for the agent, such as an element of a page. */
  | { kind: 'note'; name: string; text: string };

/** A chip that has not been sent yet: a picture or a text comes with what is in it, as base64. */
export type NewChip = { kind: 'file'; name: string; type: string; data: string } | Exclude<Chip, { kind: 'file' }>;

export interface Diff {
  path: string;
  before?: string;
  after?: string;
}

export interface ToolCall {
  type: 'tool';
  id: string;
  title: string;
  name?: string;
  kind?: string;
  /** `pending`, `in_progress`, `completed` or `failed`, and what agents may add to that. */
  status: string;
  input?: unknown;
  output?: string;
  diffs?: Diff[];
}

export type Part = { type: 'text' | 'thought'; text: string } | ToolCall;

export interface PlanEntry {
  text: string;
  status: 'pending' | 'in_progress' | 'completed';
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
  error?: string;
}

/** Something the agent wants to know before it goes on. Only the user answers. */
export interface Ask {
  title: string;
  kind?: string;
  input?: unknown;
  options: Array<{ id: string; name: string; kind?: string }>;
}

export type SubagentState = 'running' | 'waiting' | 'done' | 'failed' | 'stopped';

/** An agent that an agent has started. */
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
  messages: Message[];
}

/** `asks`: the agent waits for the user. `broken`: it can only be read. */
export type ChatStatus = 'idle' | 'working' | 'asks' | 'failed' | 'broken';

/** `statusOf(chat)` says how it stands. */
export interface Chat {
  id: string;
  folder: string;
  title: string;
  /** When something was last said. */
  at: number;
  profile: string;
  /** The key of its agent. Null in a chat without one. */
  agent: string | null;
  options: Option[];
  commands: AgentCommand[];
  messages: Message[];
  /** Ids of messages that the agent has not got yet. */
  waiting: string[];
  asks: Ask[];
  subagents: Subagent[];
  /** How full the memory of the agent is, in tokens. */
  usage: { used: number; size: number } | null;
}

/** A chat in a list, without what was said. */
export interface ChatSummary {
  id: string;
  folder: string;
  title: string;
  profile: string;
  at: number;
  status: ChatStatus;
  /** Why it cannot be read to its end. */
  error: string | null;
  agent: string | null;
}

/** Of a chat that is to be made. What is not said comes from the profile. */
export interface ChatStart {
  folder: string;
  title: string;
  agent?: string;
  /** By the id of the option. */
  wants?: Record<string, string>;
}

/** Work and private life apart. */
export interface Profile {
  id: string;
  name: string;
  color: string;
  /** An emoji in place of the colour. */
  icon?: string;
  /** Where new chats start. On a page, nobody is told. */
  folder?: string;
}

/** Who asks. A page sees one profile and one folder, and any script on it may be the one that asks. */
export type Client = { kind: 'owner' } | { kind: 'project'; folder: string; profile?: string };

/** Paths of an SVG of 16 by 16, and their colour: one of the theme, if there is one. */
export interface Mark {
  color: string;
  lines?: string;
  shape?: string;
}

/** An agent that can be chosen. */
export interface AgentInfo {
  id: string;
  title: string;
  mark: Mark | null;
  /** What to do before it can be used. */
  missing: string | null;
  /** What it offered the last time, in this profile. */
  options: Option[];
  commands: AgentCommand[];
}

export interface Account {
  signedIn: boolean;
  /** Such as the address or the plan. */
  name?: string;
}

/** What the user has set at a feature, by the id of the setting. */
export type Settings = Record<string, string | boolean>;

/** A message that is being written: `CHIP` in the text stands for the next of the chips. */
export interface Draft {
  text: string;
  chips: NewChip[];
  /** Where the cursor is; at the end without it. */
  at?: number;
}
