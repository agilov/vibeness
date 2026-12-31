import { useEffect, useState } from 'react';
import type { Chat } from '../base/chat.ts';

/** What changes with the work of an agent: asked for when a chat is opened, and after each answer. Null until then, and when it fails. */
export function useAfterAnswers<T>(chat: Chat, ask: () => Promise<T>): T | null {
  const of = `${chat.id} ${chat.agent} ${chat.loginId}`;
  const [found, setFound] = useState<{ of: string; value: T | null }>({ of, value: null });
  const works = Boolean(chat.run?.working);
  useEffect(() => {
    if (works) return;
    let late = false;
    void ask().catch(() => null).then((value) => late || setFound({ of, value }));
    return () => void (late = true);
  }, [of, works]);
  return found.of === of ? found.value : null;
}
