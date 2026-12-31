/** As `/usage` of Claude Code has it. */
export interface Window {
  /** Percent. */
  used: number;
  resetsAt: string | null;
}
export interface Usage {
  plan: string | null;
  session: Window | null;
  week: Window | null;
  /** Some models have a week of their own. */
  models: Array<Window & { name: string }>;
  /** What is paid for beyond the plan, if the user has turned that on. */
  extra: { used: number; most: number | null; currency: string } | null;
}

/** For another agent, which decides whom it gives work. */
export function inWords({ session, week, models, extra }: Usage): string {
  const say = (name: string, of: Window | null) => (of ? [`${name}: ${100 - of.used}% left${of.used > 0 && of.resetsAt ? ` until ${new Date(of.resetsAt).toISOString().slice(0, 16)}Z` : ''}`] : []);
  return [...say('session of 5 hours', session), ...say('week', week), ...models.flatMap((m) => say(`week of ${m.name}`, m)), ...(extra ? ['more can be bought'] : [])].join(', ');
}
