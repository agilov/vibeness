import type { ChatPart } from './updates.ts';

const MAX_MESSAGES = 14;
const MAX_MESSAGE = 1_600;
const MAX_CHARS = 12_000;

/** What was said before, for an agent that has lost its session. Empty if nothing was. */
export function describeEarlierChat(messages: Array<{ role: 'user' | 'assistant'; parts: ChatPart[] }>): string {
  const lines: string[] = [];
  let total = 0;
  for (const m of messages.slice(-MAX_MESSAGES)) {
    const said = m.parts
      .map((p) => (p.type === 'text' ? p.text.trim() : ''))
      .filter(Boolean)
      .join('\n');
    if (!said) continue;
    const clipped = said.length > MAX_MESSAGE ? `${said.slice(0, MAX_MESSAGE - 1)}…` : said;
    const entry = `${m.role === 'user' ? 'User' : 'Assistant'}: ${clipped}`;
    if (total + entry.length > MAX_CHARS && lines.length > 0) break;
    lines.push(entry);
    total += entry.length;
  }
  if (lines.length === 0) return '';
  return [
    '[Context handoff: This conversation was imported/resumed from a previous local session whose native session could not be resumed directly. Continue naturally using the prior transcript below.]',
    '',
    ...lines,
    '',
    '[End of prior transcript — respond to the user message that follows.]',
  ].join('\n');
}
