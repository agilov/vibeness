import { useEffect, useState } from 'react';

const KEPT_AT = 'vibeness:read';

function load(): Record<string, number> {
  try {
    return (JSON.parse(localStorage.getItem(KEPT_AT) ?? '{}') ?? {}) as Record<string, number>;
  } catch {
    return {};
  }
}

/**
 * Chats whose agent has finished since the user saw them. `at` moves only with a message and with the end of an answer.
 * A chat counts as read when it is met for the first time, and while it is open in a window that has the focus. `open`: those on screen.
 */
export function useUnread(chats: Array<{ id: string; at: number }>, open: string[]): Set<string> {
  const [read, setRead] = useState(load);
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const look = () => setFocused(document.hasFocus());
    window.addEventListener('focus', look);
    window.addEventListener('blur', look);
    // It was read in another window.
    const hear = (e: StorageEvent) => e.key === KEPT_AT && setRead((now) => ({ ...now, ...load() }));
    window.addEventListener('storage', hear);
    return () => {
      window.removeEventListener('focus', look);
      window.removeEventListener('blur', look);
      window.removeEventListener('storage', hear);
    };
  }, []);
  useEffect(() => {
    const news = chats.filter(({ id, at }) => read[id] === undefined || (open.includes(id) && focused && read[id] < at));
    if (news.length === 0) return;
    const seen = Object.fromEntries(news.map(({ id, at }) => [id, at]));
    setRead({ ...read, ...seen });
    // Another window may have written there in the meantime.
    localStorage.setItem(KEPT_AT, JSON.stringify({ ...load(), ...seen }));
  }, [chats, open, focused, read]);
  return new Set(chats.filter(({ id, at }) => !open.includes(id) && read[id] !== undefined && read[id] < at).map((c) => c.id));
}
