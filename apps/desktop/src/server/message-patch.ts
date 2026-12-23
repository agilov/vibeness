import type { ChatMessage, ChatPart } from './types.ts';

/**
 * What changed in a message. The answer of an agent grows by a few letters at a time while it carries
 * the output of every tool it has run, so sending it whole each time adds up to hundreds of megabytes.
 * Used by the core to write patches and by the interface to apply them: no other imports.
 */
export interface MessagePatch {
  /** The message without its parts. */
  head: Omit<ChatMessage, 'parts'>;
  /** Number of parts before and after; the first tells whether the receiver is up to date. */
  from: number;
  to: number;
  /** New or replaced parts by index. */
  set?: Array<[number, ChatPart]>;
  /** Text added at the end of a part. */
  append?: Array<[number, string]>;
}

function samePart(a: ChatPart, b: ChatPart): boolean {
  if (a === b) return true;
  if (a.type !== b.type) return false;
  if (a.type !== 'tool-call' || b.type !== 'tool-call') return (a as { text: string }).text === (b as { text: string }).text;
  // The large fields first by identity or as strings, the small rest as JSON.
  if (a.result !== b.result && JSON.stringify(a.result) !== JSON.stringify(b.result)) return false;
  const rest = ({ result: _, ...part }: typeof a) => JSON.stringify(part);
  return rest(a) === rest(b);
}

export function diffMessage(before: ChatMessage, after: ChatMessage): MessagePatch {
  const { parts, ...head } = after;
  const patch: MessagePatch = { head, from: before.parts.length, to: parts.length };
  parts.forEach((part, i) => {
    const old = before.parts[i];
    if (old && samePart(old, part)) return;
    if (old && old.type !== 'tool-call' && part.type === old.type && part.text.startsWith(old.text)) {
      (patch.append ??= []).push([i, part.text.slice(old.text.length)]);
    } else {
      (patch.set ??= []).push([i, part]);
    }
  });
  return patch;
}

/** Returns the new message, or `null` when the patch is for another state of it. */
export function patchMessage(before: ChatMessage, patch: MessagePatch): ChatMessage | null {
  if (before.id !== patch.head.id || before.parts.length !== patch.from) return null;
  const parts = before.parts.slice(0, patch.to);
  for (const [i, part] of patch.set ?? []) parts[i] = part;
  for (const [i, text] of patch.append ?? []) {
    const part = parts[i];
    if (!part || part.type === 'tool-call') return null;
    parts[i] = { ...part, text: part.text + text };
  }
  return { ...patch.head, parts };
}
