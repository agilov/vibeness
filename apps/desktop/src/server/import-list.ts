import type { SearchHit } from './chat-index.ts';
import type { CliSessionSummary, ImportableChat } from './types.ts';

export const RECENT = 10;
const FOUND = 20;

/**
 * What the import page shows: the last chats that are not in Vibeness yet or, with a query, all that
 * match. `search` looks into the messages.
 */
export function importableChats(
  sessions: CliSessionSummary[],
  query: string,
  search: (query: string) => SearchHit[],
  isDismissed: (session: CliSessionSummary) => boolean,
): ImportableChat[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return sessions
      .filter((s) => !s.alreadyImported && !s.inDevtools && !isDismissed(s))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, RECENT)
      .map((s) => toChat(s));
  }
  const byKey = new Map(sessions.map((s) => [`${s.providerId}:${s.externalSessionId}`, s]));
  const found = new Map<string, ImportableChat>();
  for (const hit of search(query)) {
    const session = byKey.get(hit.key);
    if (session) found.set(hit.key, toChat(session, hit.excerpts[0]?.text));
  }
  // The search knows neither folders nor chats that were deleted in Vibeness, which are only wanted here.
  for (const [key, session] of byKey) {
    const text = `${session.title} ${session.cwd}`.toLowerCase();
    if (!found.has(key) && words.every((w) => text.includes(w))) found.set(key, toChat(session));
  }
  return [...found.values()].slice(0, FOUND);
}

function toChat(s: CliSessionSummary, excerpt?: string): ImportableChat {
  return {
    sessionId: s.externalSessionId,
    providerId: s.providerId,
    title: s.title,
    cwd: s.cwd,
    updatedAt: s.updatedAt,
    filePath: s.filePath,
    threadId: s.importedThreadId ?? null,
    copied: s.isCopy,
    inDevtools: s.inDevtools,
    excerpt,
  };
}
