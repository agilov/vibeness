import { useEffect, useState } from 'react';

const STORAGE_KEY = 'vibeness:read:v1';

function load(): Record<string, number> {
  try {
    return (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {}) as Record<string, number>;
  } catch {
    return {};
  }
}

/**
 * Chats whose agent has finished or asked since the user saw them. `at` moves only then. A chat counts as read
 * when it is met for the first time, and while it is open in a window that has the focus.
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
    const next = { ...read, ...Object.fromEntries(news.map(({ id, at }) => [id, at])) };
    setRead(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  }, [chats, open, focused, read]);

  return new Set(chats.filter(({ id, at }) => id !== open && read[id] !== undefined && read[id] < at).map((c) => c.id));
}
