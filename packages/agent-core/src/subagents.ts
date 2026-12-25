import type { Row } from './connection.ts';
import { applyUpdate, type ChatPart } from './updates.ts';

/**
 * Agents that an agent has started. With `clientCapabilities.subagents` each gets a session of its own: the parent
 * announces it with `subagent_update`, and its messages come with its own session id. The client can only read it.
 * See docs/subagent-sessions.md of `claude-agent-acp` and `codex-acp`.
 */
export type SubagentState = 'running' | 'waiting' | 'done' | 'failed' | 'stopped';

export interface Subagent {
  /** Its session. */
  id: string;
  /** Another subagent that has started it, or null for the agent of the chat. */
  parent: string | null;
  /** In the order they started, from 1. Never changes. */
  number: number;
  title: string;
  state: SubagentState;
  startedAt: number;
  finishedAt?: number;
  /** Why it failed. */
  error?: string;
}

export interface SubagentMessage {
  id: string;
  /** `user`: what it was told, by the agent that started it. */
  role: 'user' | 'assistant';
  createdAt: number;
  finishedAt?: number;
  parts: ChatPart[];
  status: 'running' | 'complete';
}

const MAX_MESSAGES = 200;
const MAX_OUTPUT = 4_000;

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.replace(/\s+/g, ' ').trim() : undefined);

function textOf(content: unknown): string {
  return (Array.isArray(content) ? (content as Row[]) : [])
    .map((block) => (block?.type === 'text' && typeof block.text === 'string' ? block.text : ''))
    .filter(Boolean)
    .join('\n\n');
}

/** Long outputs of tools make up most of a transcript, and nobody reads them to the end here. */
const shorten = (part: ChatPart): ChatPart =>
  part.type === 'tool-call' && typeof part.result === 'string' && part.result.length > MAX_OUTPUT
    ? { ...part, result: `${part.result.slice(0, MAX_OUTPUT)}…` }
    : part;

function readState(state: Row | null | undefined): Pick<Subagent, 'state' | 'error'> | null {
  switch (state?.state) {
    case 'running':
      return { state: 'running' };
    case 'requires_action':
      return { state: 'waiting' };
    case 'idle': {
      const error = state.error as Row | undefined;
      if (state.stopReason === 'error') return { state: 'failed', error: text(error?.message) ?? text(state.error) };
      return { state: state.stopReason === 'cancelled' ? 'stopped' : 'done' };
    }
    case 'unknown':
      return { state: 'stopped' };
    default:
      return null;
  }
}

/** The subagents of one chat. */
export class Subagents {
  private agents: Subagent[];
  private chats: Map<string, SubagentMessage[]> | null = null;
  private readonly loadChats: () => Record<string, SubagentMessage[]>;
  /** The message of an agent that has started another one: `<child>` to the call that shows it. */
  private readonly launches = new Map<string, string>();
  /** Grows with every change of a chat, so a reader knows whether there is news. */
  revision = 0;

  constructor(known: Subagent[] = [], loadChats: () => Record<string, SubagentMessage[]> = () => ({})) {
    // Nobody runs any more: their agent has ended with the program that kept them.
    this.agents = known.map((a) => (isActive(a) ? { ...a, state: 'stopped' } : a));
    this.loadChats = loadChats;
  }

  get list(): Subagent[] {
    return this.agents;
  }

  get active(): boolean {
    return this.agents.some(isActive);
  }

  has(id: string): boolean {
    return this.agents.some((a) => a.id === id);
  }

  private get all(): Map<string, SubagentMessage[]> {
    this.chats ??= new Map(Object.entries(this.loadChats()));
    return this.chats;
  }

  messages(id: string): SubagentMessage[] {
    return this.all.get(id) ?? [];
  }

  /** All chats, to be saved. */
  dump(): Record<string, SubagentMessage[]> {
    return Object.fromEntries(this.all);
  }

  /** `subagent_update` of the session `parent`: a new subagent, or news about one. */
  announce(parent: string | null, update: Row, now = Date.now()): Subagent | null {
    const id = text(update.sessionId);
    if (!id) return null;
    const before = this.agents.find((a) => a.id === id);
    const state = readState(update.state as Row | null | undefined);
    const agent: Subagent = {
      ...(before ?? {
        id,
        parent: parent && this.has(parent) ? parent : null,
        number: this.agents.length + 1,
        title: 'Subagent',
        state: 'running',
        startedAt: now,
      }),
      ...(text(update.title) ? { title: text(update.title)!.slice(0, 120) } : {}),
      ...state,
    };
    if (!before && !text(update.title) && text(update.description)) agent.title = text(update.description)!.slice(0, 120);
    if (state?.state !== 'failed') delete agent.error;
    if (isActive(agent)) delete agent.finishedAt;
    else if (!before || isActive(before)) agent.finishedAt = now;
    this.agents = before ? this.agents.map((a) => (a === before ? agent : a)) : [...this.agents, agent];
    if (!isActive(agent)) {
      this.finish(id, now);
      const end = agent.parent && this.endOfCall(id);
      if (end) this.set(agent.parent!, updateCall(this.messages(agent.parent!), end) ?? this.messages(agent.parent!));
    }
    this.revision++;
    return agent;
  }

  /** Anything else that came with the session id of a subagent. */
  apply(id: string, update: Row, now = Date.now()): void {
    const said = this.messages(id);
    const launch = this.asCall(id, update);
    if (!launch && update.sessionUpdate === 'session_message') {
      const messageId = text(update.messageId) ?? `${id}:${said.length}`;
      const told = textOf(update.content);
      if (!told || said.some((m) => m.id === messageId)) return;
      this.set(id, [...this.finished(said, now), { id: messageId, role: 'user', createdAt: now, parts: [{ type: 'text', text: told }], status: 'complete' }]);
      const agent = this.agents.find((a) => a.id === id);
      // Only its task says what it is for.
      if (agent?.title === 'Subagent') this.announce(agent.parent, { sessionId: id, title: told.split('\n')[0] }, now);
      return;
    }
    const known = updateCall(said, launch ?? update);
    if (known) return this.set(id, known.map((m) => ({ ...m, parts: m.parts.map(shorten) })));
    const last = said.at(-1);
    const open = last?.role === 'assistant' && last.status === 'running' ? last : null;
    const parts = applyUpdate(open?.parts ?? [], launch ?? update);
    if (!parts) return;
    const next: SubagentMessage = {
      ...(open ?? { id: `${id}:${now}:${said.length}`, role: 'assistant', createdAt: now, status: 'running' }),
      parts: parts.map(shorten),
    };
    this.set(id, open ? [...said.slice(0, -1), next] : [...said, next]);
  }

  /**
   * An adapter does not show the call that has started a subagent, and says what the two told each other instead.
   * This makes a call of it again, with the subagent in its arguments, for the chat of the one that has started it.
   * Null for a message that is about nothing of this kind.
   */
  asCall(session: string | null, update: Row): Row | null {
    if (update.sessionUpdate !== 'session_message') return null;
    const sender = text(update.senderSessionId);
    const recipient = text(update.recipientSessionId);
    const me = (other: string | undefined) => (session === null ? !other || !this.has(other) : other === session);
    if (recipient && this.has(recipient) && !me(recipient) && me(sender)) {
      const toolCallId = text(update.messageId) ?? `launch:${recipient}`;
      this.launches.set(recipient, toolCallId);
      const agent = this.agents.find((a) => a.id === recipient)!;
      const task = textOf(update.content);
      return {
        sessionUpdate: 'tool_call',
        toolCallId,
        name: 'Subagent',
        title: agent.title,
        rawInput: { subagent: recipient, ...(task ? { task } : {}) },
        status: 'in_progress',
      };
    }
    if (this.agents.some((a) => a.id === sender && a.parent === session) && me(recipient)) {
      const toolCallId = this.launches.get(sender!);
      // Told by one that was started before we knew: it stands for itself.
      if (!toolCallId) return null;
      return { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', content: update.content };
    }
    return null;
  }

  /** The call that shows this subagent in the chat of its parent, once it has ended without an answer. */
  endOfCall(id: string): Row | null {
    const agent = this.agents.find((a) => a.id === id);
    const toolCallId = this.launches.get(id);
    if (!agent || !toolCallId || isActive(agent)) return null;
    return { sessionUpdate: 'tool_call_update', toolCallId, status: agent.state === 'failed' ? 'failed' : 'completed' };
  }

  /** The process of the agent is gone, and all of them with it. Returns whether that changed anything. */
  stopAll(now = Date.now()): boolean {
    const running = this.agents.filter(isActive);
    for (const { id } of running) this.finish(id, now);
    if (running.length === 0) return false;
    this.agents = this.agents.map((a) => (isActive(a) ? { ...a, state: 'stopped', finishedAt: now } : a));
    this.revision++;
    return true;
  }

  private finished(said: SubagentMessage[], now: number): SubagentMessage[] {
    return said.map((m) => (m.status === 'running' ? { ...m, status: 'complete', finishedAt: now } : m));
  }

  private finish(id: string, now: number): void {
    if (this.messages(id).some((m) => m.status === 'running')) this.set(id, this.finished(this.messages(id), now));
  }

  private set(id: string, messages: SubagentMessage[]): void {
    // The task stays, whatever is cut.
    const cut = messages.length > MAX_MESSAGES ? [messages[0], ...messages.slice(1 - MAX_MESSAGES)] : messages;
    this.all.set(id, cut);
    this.revision++;
  }
}

/**
 * Brings an update to the call it is about, in whatever message that is: an answer may come long after it. Null if
 * there is no such call. "Completed" alone never replaces an answer.
 */
export function updateCall<M extends { parts: ChatPart[] }>(messages: M[], update: Row): M[] | null {
  if (update.sessionUpdate !== 'tool_call_update') return null;
  const isIt = (p: ChatPart) => p.type === 'tool-call' && p.toolCallId === update.toolCallId;
  const at = messages.map((m) => m.parts.some(isIt)).lastIndexOf(true);
  if (at === -1) return null;
  const call = messages[at].parts.find(isIt) as Extract<ChatPart, { type: 'tool-call' }>;
  const says = update.content !== undefined || update.rawOutput !== undefined;
  if (!says && call.result !== undefined) return messages;
  const parts = applyUpdate(messages[at].parts, update) ?? messages[at].parts;
  return messages.map((m, i) => (i === at ? { ...m, parts } : m));
}

function isActive(agent: Subagent): boolean {
  return agent.state === 'running' || agent.state === 'waiting';
}
