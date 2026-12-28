import { useEffect, useState } from 'react';

const KEPT_AT = 'vibeness-next:read';

function load(): Record<string, number> {
  try {
    return (JSON.parse(localStorage.getItem(KEPT_AT) ?? '{}') ?? {}) as Record<string, number>;
  } catch {
    return {};
  }
}

/**
 * Chats whose agent has finished since the user saw them. `at` moves only with a message and with the end of an answer.
 * A chat counts as read when it is met for the first time, and while it is open in a window that has the focus.
 */
export function useUnread(chats: Array<{ id: string; at: number }>, open: string | null): Set<string> {
  const [read, setRead] = useState(load);
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const look = () => setFocused(document.hasFocus());
    window.addEventListener('focus', look);
    window.addEventListener('blur', look);
    return () => {
      window.removeEventListener('focus', look);
      window.removeEventListener('blur', look);
    };
  }, []);
  useEffect(() => {
    const news = chats.filter(({ id, at }) => read[id] === undefined || (id === open && focused && read[id] < at));
    if (news.length === 0) return;
    const seen = Object.fromEntries(news.map(({ id, at }) => [id, at]));
    setRead({ ...read, ...seen });
    // Another window may have written there in the meantime.
    localStorage.setItem(KEPT_AT, JSON.stringify({ ...load(), ...seen }));
  }, [chats, open, focused, read]);
  return new Set(chats.filter(({ id, at }) => id !== open && read[id] !== undefined && read[id] < at).map((c) => c.id));
}
