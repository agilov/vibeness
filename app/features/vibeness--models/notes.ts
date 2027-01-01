import type { Offered } from '@vibeness/sdk/internal';

/** By agent and by the name of the model, as people know it. */
export type Notes = Record<string, Record<string, string>>;
export const MOST = 300;

/** An agent changes its ids and adds “(recommended)”; the name stays. */
export const keyOf = (name: string): string => name.replace(/\s*\(recommended\)/i, '').replace(/\s+/g, ' ').trim().toLowerCase();
export const isDefault = (name: string): boolean => keyOf(name) === 'default';

/** “Default” stands for another one, which is named beside it. */
export function noteOf(notes: Notes, agent: string, { name, about = '' }: Pick<Offered, 'name' | 'about'>): string | null {
  const own = notes[agent] ?? {};
  return own[keyOf(name)] ?? (isDefault(name) ? own[keyOf(about.split(/[·,;(]/)[0]!)] : undefined) ?? null;
}
