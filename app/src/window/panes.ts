import { cell, derived, type Cell, type Readable } from '../kernel/cell.ts';

export interface Place {
  id: 'a' | 'b';
  chat: string | null;
}
export interface Places {
  /** One or two, as they stand from left to right, never with the same chat. */
  all: Place[];
  /** Which one has the focus. */
  at: Place['id'];
}

/** As it was kept, or null if it was something else. */
export function readPlaces(text: string | null): Places | null {
  try {
    const { all, at } = JSON.parse(text ?? '') as Places;
    const isWhole = all.every((p) => (p.id === 'a' || p.id === 'b') && (p.chat === null || typeof p.chat === 'string'));
    return isWhole && all.length <= 2 && all.some((p) => p.id === at) && new Set(all.map((p) => p.id)).size === all.length && new Set(all.map((p) => p.chat)).size === all.length ? { all, at } : null;
  } catch {
    return null;
  }
}

/**
 * The chats on screen. They are kept as one value, so that nobody ever sees half of a change: with two values, a message field would for a moment be
 * in the wrong chat.
 */
export function panes(begin: Places) {
  const places = cell(begin);
  const now = () => places.get();
  const put = (at: Place['id'], chat: string | null, all = now().all) => places.set({ at, all: all.map((p) => (p.id === at ? { ...p, chat } : p)) });
  const focus = (id: Place['id']) => void (now().at !== id && now().all.some((p) => p.id === id) && places.set({ ...now(), at: id }));
  /** The one that stays has the focus. */
  const close = (id: Place['id']) => {
    const rest = now().all.filter((p) => p.id !== id);
    if (rest.length > 0 && rest.length < now().all.length) places.set({ all: rest, at: rest[0]!.id });
  };
  const chat: Cell<string | null> = {
    ...derived(() => now().all.find((p) => p.id === now().at)!.chat),
    // A chat that is there already is not shown twice.
    set: (next) => {
      const there = now().all.find((p) => p.chat === next);
      if (there) focus(there.id);
      else put(now().at, next);
    },
  };
  return {
    places: places as Readable<Places>,
    chat,
    focus,
    close,
    /** In the place that does not have the focus, which gets it. */
    openBeside: (next: string | null) => {
      const { all, at } = now();
      const there = all.find((p) => p.chat === next);
      if (there) return focus(there.id);
      const other = at === 'a' ? 'b' : 'a';
      put(other, next, all.length === 2 ? all : [...all, { id: other, chat: next }]);
    },
    /** It was removed or put away. */
    leave: (gone: string) => {
      const there = now().all.find((p) => p.chat === gone);
      if (!there) return;
      if (now().all.length > 1) close(there.id);
      else put(there.id, null);
    },
    /** The new chat is this one now, wherever it stands. */
    begun: (id: string) => {
      const { all, at } = now();
      places.set({ at, all: all.map((p) => (p.chat === null ? { ...p, chat: id } : p)) });
    },
    /** All others go. */
    only: (next: string | null) => places.set({ at: now().at, all: [{ id: now().at, chat: next }] }),
  };
}
