import type { Chat, Part } from '@vibeness/sdk/window/internal';

/** Four bytes are about one token, in most languages and in code. */
const tokensOf = (...texts: unknown[]) => texts.reduce<number>((sum, text) => sum + (text == null ? 0 : new TextEncoder().encode(typeof text === 'string' ? text : JSON.stringify(text)).length / 4), 0);
const KINDS: Record<string, string> = { read: 'Files that were read', edit: 'Changes', delete: 'Changes', move: 'Changes', execute: 'Commands', search: 'Searches', fetch: 'Web pages' };

/** What the memory of the agent is filled with, as far as the chat shows it. It has been told more than that, and may have forgotten some. */
export function guess(chat: Pick<Chat, 'messages' | 'usage'>): Array<{ name: string; tokens: number }> {
  const all = new Map<string, number>();
  const add = (name: string, tokens: number) => tokens > 0 && all.set(name, (all.get(name) ?? 0) + tokens);
  const nameOf = (part: Extract<Part, { type: 'tool' }>) => KINDS[part.kind ?? ''] ?? 'Other tools';
  for (const { role, parts } of chat.messages)
    for (const part of parts) {
      if (part.type === 'text') add(role === 'user' ? 'Your messages' : 'Answers', tokensOf(part.text));
      if (part.type === 'tool') add(nameOf(part), tokensOf(part.input, part.output, ...(part.input ? [] : (part.diffs ?? []).map((d) => d.after))));
    }
  const said = [...all.values()].reduce((a, b) => a + b, 0);
  const used = chat.usage?.used ?? 0;
  if (used === 0) return [];
  // More than fits: it goes on from a summary by now. The proportions are all that is left to tell.
  const scale = said > used ? used / said : 1;
  const parts = [...all].map(([name, tokens]) => ({ name, tokens: Math.round(tokens * scale) }));
  if (said < used) parts.push({ name: 'Instructions, tools and the rest', tokens: Math.round(used - said) });
  return parts.filter((p) => p.tokens > 0).sort((a, b) => b.tokens - a.tokens);
}

export function Guess({ chat, short }: { chat: Chat; short(tokens: number): string }) {
  const parts = guess(chat);
  if (parts.length === 0) return null;
  return (
    <div className="comp-context">
      <ul aria-label="What fills the context">
        {parts.map(({ name, tokens }) => <li key={name}><span>{name}</span><code>{short(tokens)}</code><i style={{ width: `${(tokens / parts[0]!.tokens) * 100}%` }} /></li>)}
      </ul>
      <small>Estimated from what the chat shows</small>
    </div>
  );
}
