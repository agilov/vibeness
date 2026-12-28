import type { Cell } from '../kernel/cell.ts';
import { CHIP, type Draft } from '../sdk/window-internal.tsx';

export const NO_DRAFT: Draft = { text: '', chips: [] };
export const isEmpty = ({ text, chips }: Draft): boolean => chips.length === 0 && text.trim() === '';
const KEPT = 'vibeness-next:drafts';

/**
 * What was typed and not sent, for every chat of every profile. It belongs to the window and not to the feature with the
 * field: another version of that may come at any moment. `draft` is that of the chat on screen.
 */
export function keepDrafts(profile: Cell<string>, chat: Cell<string | null>, draft: Cell<Draft>) {
  const keyOf = (of: string | null) => `${profile.get()} ${of ?? ''}`;
  let all = new Map<string, Draft>();
  try {
    all = new Map(JSON.parse(sessionStorage.getItem(KEPT) ?? '[]'));
  } catch {
    // Nothing was kept.
  }
  let current = keyOf(chat.get());
  draft.set(all.get(current) ?? NO_DRAFT);

  const put = (key: string, value: Draft) => void (isEmpty(value) ? all.delete(key) : all.set(key, value));
  const turn = () => {
    const next = keyOf(chat.get());
    if (next === current) return;
    put(current, draft.get());
    current = next;
    draft.set(all.get(current) ?? NO_DRAFT);
  };
  profile.subscribe(turn);
  chat.subscribe(turn);

  window.addEventListener('pagehide', () => {
    put(current, draft.get());
    try {
      sessionStorage.setItem(KEPT, JSON.stringify([...all]));
    } catch {
      // Pictures may be too large for it. The words are not.
      sessionStorage.setItem(KEPT, JSON.stringify([...all].map(([key, { text }]) => [key, { text: text.replaceAll(CHIP, ''), chips: [] }])));
    }
  });

  /** Of any chat of this profile, or of the next new one. */
  return (of: string | null): Pick<Cell<Draft>, 'get' | 'set'> => {
    const key = keyOf(of);
    return {
      get: () => (key === current ? draft.get() : (all.get(key) ?? NO_DRAFT)),
      set: (value) => (key === current ? draft.set(value) : put(key, value)),
    };
  };
}
