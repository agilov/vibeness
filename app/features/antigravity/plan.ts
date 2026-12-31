import type { Chat } from '@vibeness/sdk/internal';

/** It keeps what it writes for the user in a folder for each conversation. */
export const BRAIN = /[\\/]\.gemini[\\/]antigravity(?:-[a-z]+)*[\\/]brain[\\/]/;

/**
 * Antigravity does not ask: it writes a document of its own, marks it as one that waits for the user, and ends its answer. So it waits as long as nobody
 * has said anything after that answer. `call`: which version of it.
 */
export function waitingPlan({ messages }: Pick<Chat, 'messages'>): { message: string; file: string; call: string } | null {
  const last = messages.at(-1);
  if (last?.role !== 'agent' || last.doneAt === undefined || last.error || last.stopped) return null;
  for (const part of last.parts.toReversed()) {
    if (part.type !== 'tool' || part.status === 'failed') continue;
    const input = part.input as { ArtifactMetadata?: { RequestFeedback?: unknown }; Path?: unknown; TargetFile?: unknown } | undefined;
    const file = String(input?.Path ?? input?.TargetFile ?? part.files?.[0] ?? '');
    if (input?.ArtifactMetadata?.RequestFeedback === true && file.endsWith('.md') && BRAIN.test(file)) return { message: last.id, file, call: part.id };
  }
  return null;
}
