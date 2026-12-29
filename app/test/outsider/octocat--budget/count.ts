import type { Chat, Message, Settings } from '@vibeness/sdk';

export interface Spent {
  messages: number;
  tokens: number;
}
/** By day, such as `2026-12-28`, as the clock of this computer has it. */
export interface Counted {
  at: number;
  days: Record<string, Spent>;
}
export type All = Record<string, Counted>;
export interface Limits {
  chatMessages: number;
  dayTokens: number;
}
export interface Report {
  chat: Spent;
  today: Spent;
  limits: Limits;
}

export const dayOf = (at: number): string => new Date(at).toLocaleDateString('sv');
const zero = (): Spent => ({ messages: 0, tokens: 0 });

/** Nobody says how many there were. Four letters for one is what is usual for English. */
const tokensOf = ({ parts }: Message): number =>
  Math.ceil(
    parts.reduce((sum, part) => {
      if (part.type === 'tool') return sum + (part.output?.length ?? 0) + JSON.stringify(part.input ?? '').length;
      // There may be other kinds one day.
      return sum + ('text' in part && typeof part.text === 'string' ? part.text.length : 0);
    }, 0) / 4,
  );

export function count(chat: Chat): Record<string, Spent> {
  const days: Record<string, Spent> = {};
  for (const m of [...chat.messages, ...chat.subagents.flatMap((s) => s.messages)]) {
    const day = (days[dayOf(m.at)] ??= zero());
    day.tokens += tokensOf(m);
  }
  for (const m of chat.messages) if (m.role === 'user') days[dayOf(m.at)]!.messages++;
  return days;
}

const add = (all: Spent[]): Spent => all.reduce((a, b) => ({ messages: a.messages + b.messages, tokens: a.tokens + b.tokens }), zero());
export const ofChat = (all: All, id: string): Spent => add(Object.values(all[id]?.days ?? {}));
export const ofDay = (all: All, day: string): Spent => add(Object.values(all).flatMap((c) => c.days[day] ?? []));

/** The settings have no numbers, so a limit is a text that may say anything. */
const number = (value: unknown): number => {
  const n = Number(String(value ?? '').replace(/[\s,_]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : 0;
};
export const limitsOf = (settings: Settings): Limits => ({ chatMessages: number(settings.chat_messages), dayTokens: number(settings.day_tokens) });
/** From 0; 1 is the limit. */
export const share = (spent: number, limit: number): number => (limit > 0 ? spent / limit : 0);
export const short = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1)}k` : String(n));
