import { findProgram, talkTo } from '@vibeness/sdk/internal';
import type { Usage, Window } from './usage.ts';

/**
 * Its own question for this. It costs nothing and leaves no session, but Anthropic calls it experimental: whatever is not as we know it is left
 * out. Null: nobody knows, or there is no plan, as with a key.
 */
export async function askUsage(env: Record<string, string | null>): Promise<Usage | null> {
  const claude = findProgram('claude');
  if (!claude) return null;
  // Without settings and servers: they are not needed for it, and may run programs of the user.
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--setting-sources', '', '--strict-mcp-config'];
  const said = await talkTo(claude, args, env, { type: 'control_request', request_id: 'usage', request: { subtype: 'get_usage', skip_behaviors: true } }, (message) =>
    message.type === 'control_response' && message.response?.request_id === 'usage' ? ((message.response.response ?? null) as Record<string, any> | null) : undefined);
  const all = said?.rate_limits;
  if (!all) return null;
  const read = (of: any): Window | null => (typeof of?.utilization === 'number' ? { used: of.utilization, resetsAt: typeof of.resets_at === 'string' ? of.resets_at : null } : null);
  const named = (name: string, of: any) => {
    const found = read(of);
    return found ? [{ name, ...found }] : [];
  };
  const models = (Array.isArray(all.model_scoped) ? all.model_scoped : []).flatMap((m: any) => (typeof m?.display_name === 'string' ? named(m.display_name, m) : []));
  for (const [name, of] of [['Opus', all.seven_day_opus], ['Sonnet', all.seven_day_sonnet]] as const) if (!models.some((m: { name: string }) => m.name === name)) models.push(...named(name, of));
  const { is_enabled: isOn, used_credits: spent, monthly_limit: most, currency } = all.extra_usage ?? {};
  return {
    plan: typeof said.subscription_type === 'string' ? said.subscription_type : null,
    session: read(all.five_hour), week: read(all.seven_day), models,
    // In cents.
    extra: isOn === true && typeof spent === 'number' ? { used: spent / 100, most: typeof most === 'number' ? most / 100 : null, currency: typeof currency === 'string' ? currency : 'USD' } : null,
  };
}
