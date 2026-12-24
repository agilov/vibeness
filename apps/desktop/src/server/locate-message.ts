import type { ChatMessage } from './types.ts';

const flat = (text: string) => text.replaceAll('ё', 'е').replaceAll('Ё', 'Е').replace(/\s+/g, ' ').trim();
const textOf = (message: ChatMessage) => flat(message.parts.map((p) => (p.type === 'text' ? p.text : '')).join(' '));

/**
 * Finds a hit of the search in the chat on the screen. The search reads the transcript of the harness, which has
 * other ids and may cut an answer into other pieces, so it goes by what was said, then by when.
 */
export function locateMessage(shown: ChatMessage[], found: ChatMessage, excerpt: string): string | null {
  const same = shown.find((m) => m.id === found.id);
  if (same) return same.id;
  const sample = flat(excerpt.replace(/^… | …$/g, '')).slice(0, 80);
  const saying = sample ? shown.filter((m) => m.role === found.role && textOf(m).includes(sample)) : [];
  const candidates = saying.length > 0 ? saying : shown.filter((m) => m.role === found.role);
  const distance = (m: ChatMessage) => Math.abs(m.createdAt - found.createdAt);
  return candidates.reduce<ChatMessage | null>((best, m) => (best && distance(best) <= distance(m) ? best : m), null)?.id ?? null;
}
