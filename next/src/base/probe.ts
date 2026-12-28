import { randomUUID } from 'node:crypto';
import type { AgentCommand, AgentLine, Agents } from '../program/agents.ts';
import { nextStep, readLine } from './acp.ts';
import { EMPTY, replay, type Chat, type ChatEvent } from './chat.ts';

/** Commands come a moment after the session. */
const COMMANDS_WITHIN_MS = 1_500;

/**
 * Asks an agent what it offers, before there is a chat: opens a session, says nothing in it, and ends the process. The
 * same code as for a chat, with a journal that nobody keeps.
 */
export async function probe(agents: Agents, command: AgentCommand, ms: number): Promise<Chat> {
  const run = `probe-${randomUUID()}`;
  let n = 0;
  let chat: Chat = { ...EMPTY, folder: command.cwd };
  const take = (...events: ChatEvent[]) => void (chat = replay(chat, { n: ++n, at: Date.now(), events }));
  const { promise, resolve, reject } = Promise.withResolvers<Chat>();
  const late = setTimeout(() => (chat.run?.session ? resolve(chat) : reject(new Error(`The agent said nothing for ${ms / 1000} s`))), ms);
  let soon: ReturnType<typeof setTimeout> | undefined;

  const go = () => {
    for (let event; (event = nextStep(chat, () => run, () => ({ mcpServers: [] }))); ) {
      if (event.type !== 'out') return reject(new Error('The agent cannot be asked'));
      take(event);
      void agents.write(run, chat.run!.sent, event.line);
    }
    if (chat.run?.session && chat.commands.length > 0) resolve(chat);
    else if (chat.run?.session) soon ??= setTimeout(() => resolve(chat), COMMANDS_WITHIN_MS);
  };
  const read = ({ line, gone }: AgentLine) => {
    if (gone !== undefined) return reject(new Error(gone));
    const events = readLine(chat, line!);
    const failed = events.find((e) => e.type === 'gone');
    if (failed) return reject(new Error(failed.reason));
    if (events.length > 0) take(...events);
    go();
  };
  let stop = () => {};
  try {
    await agents.start(run, command);
    take({ type: 'start', run });
    stop = await agents.follow(run, 0, read);
    go();
    return await promise;
  } finally {
    clearTimeout(late);
    clearTimeout(soon);
    stop();
    await agents.stop(run);
  }
}
