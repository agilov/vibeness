import { findProgram, talkTo } from '@vibeness/sdk/internal';
import type { ContextPart } from './context.ts';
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

/**
 * What fills the memory of this session. It is loaded into a process of its own that says nothing to a model, so it costs nothing, and what
 * goes on in the chat is not touched. Hooks and servers of the user do not start for it. Null: nobody knows.
 */
export async function askContext(env: Record<string, string | null>, folder: string, session: string): Promise<ContextPart[] | null> {
  const claude = findProgram('claude');
  if (!claude || !/^[\w-]+$/.test(session)) return null;
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--strict-mcp-config', '--settings', '{"disableAllHooks":true}', '--resume', session];
  const said = await talkTo(claude, args, env, { type: 'control_request', request_id: 'context', request: { subtype: 'get_context_usage' } }, (message) =>
    message.type === 'control_response' && message.response?.request_id === 'context' ? ((message.response.response ?? null) as Record<string, any> | null) : undefined, { cwd: folder, timeoutMs: 15_000 });
  if (!Array.isArray(said?.categories)) return null;
  const list = (all: unknown, read: (one: any) => [unknown, unknown]) =>
    (Array.isArray(all) ? all : []).map(read).flatMap(([name, tokens]) => (typeof name === 'string' && typeof tokens === 'number' && tokens > 0 ? [{ name, tokens }] : [])).sort((a, b) => b.tokens - a.tokens);
  const of = said.messageBreakdown ?? {};
  const results = list(of.toolCallsByType, (t) => [`${t?.name}, what came back`, t?.resultTokens]);
  const inside: Record<string, ContextPart['inside']> = {
    messages: list([['Your messages', of.userMessageTokens], ['Answers', of.assistantMessageTokens], ['Calls of tools', of.toolCallTokens], ['Added by Claude Code', of.attachmentTokens]], (one) => one).concat(results).sort((a, b) => b.tokens - a.tokens),
    memory_files: list(said.memoryFiles, (f) => [f?.path, f?.tokens]),
    custom_agents: list(said.agents, (a) => [a?.agentType, a?.tokens]),
    skills: list(said.skills?.skillFrontmatter, (s) => [s?.name, s?.tokens]),
  };
  return said.categories
    .filter((c: any) => c?.kind === 'used' && typeof c.name === 'string' && typeof c.tokens === 'number' && c.tokens > 0)
    .map((c: any) => ({ name: c.name, tokens: c.tokens, inside: (inside[c.id] ?? []).slice(0, 8) }))
    .sort((a: ContextPart, b: ContextPart) => b.tokens - a.tokens);
}
