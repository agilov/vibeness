import { findProgram, talkTo } from '@vibeness/sdk/internal';
import type { Usage, Window } from './usage.ts';

/** Asked at the server that is behind its own applications. It costs nothing and leaves no session. Null: nobody knows, as with a key. */
export async function askUsage(env: Record<string, string | null>): Promise<Usage | null> {
  const codex = findProgram('codex');
  if (!codex) return null;
  const hello = { id: 1, method: 'initialize', params: { clientInfo: { name: 'vibeness', title: 'Vibeness', version: '1' }, capabilities: null } };
  const said = await talkTo(codex, ['app-server'], env, hello, (message, say) => {
    if (message.id === 2) return (message.result ?? null) as Record<string, any> | null;
    if (message.id !== 1) return undefined;
    say({ method: 'initialized' });
    say({ id: 2, method: 'account/rateLimits/read', params: {} });
    return undefined;
  });
  if (!said) return null;
  const main = said.rateLimits;
  // The main one is there twice, for programs that know of no other.
  const all = said.rateLimitsByLimitId ? (Object.values(said.rateLimitsByLimitId) as any[]) : [main];
  const limits = all.flatMap((of) => {
    const windows = [of?.primary, of?.secondary].flatMap((w): Window[] => (typeof w?.usedPercent === 'number' && w.windowDurationMins > 0 ? [{ used: Math.round(w.usedPercent), minutes: w.windowDurationMins, resetsAt: typeof w.resetsAt === 'number' ? w.resetsAt * 1_000 : null }] : []));
    return windows.length > 0 ? [{ name: typeof of.limitName === 'string' ? of.limitName : null, windows }] : [];
  }).sort((a, b) => Number(a.name !== null) - Number(b.name !== null));
  const { hasCredits, unlimited, balance } = main?.credits ?? {};
  const credits = unlimited ? 'unlimited' : hasCredits && balance ? String(balance) : null;
  return limits.length > 0 || credits ? { plan: typeof main?.planType === 'string' ? main.planType : null, limits, credits } : null;
}
