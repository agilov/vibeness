import { cell, derived, type Cell, type Readable } from '../kernel/cell.ts';
import { CHIP, type Draft } from '../sdk/window-internal.tsx';

export const NO_DRAFT: Draft = { text: '', chips: [] };
export const isEmpty = ({ text, chips }: Draft): boolean => chips.length === 0 && text.trim() === '';
const KEPT = 'vibeness:drafts';

/**
 * What was typed and not sent, for every chat of every profile. It belongs to the window and not to the feature with the
 * field: another version of that may come at any moment.
 */
export function keepDrafts(profile: Readable<string>) {
  const all = new Map<string, Cell<Draft>>();
  const of = (chat: string | null): Cell<Draft> => {
    const key = `${profile.get()} ${chat ?? ''}`;
    return all.get(key) ?? all.set(key, cell(NO_DRAFT)).get(key)!;
  };
  try {
    for (const [key, draft] of JSON.parse(sessionStorage.getItem(KEPT) ?? '[]') as Array<[string, Draft]>) all.set(key, cell(draft));
  } catch {
    // Nothing was kept.
  }

  window.addEventListener('pagehide', () => {
    const kept = [...all].map(([key, draft]) => [key, draft.get()] as const).filter(([, draft]) => !isEmpty(draft));
    try {
      sessionStorage.setItem(KEPT, JSON.stringify(kept));
    } catch {
      // Pictures may be too large for it. The words are not.
      sessionStorage.setItem(KEPT, JSON.stringify(kept.map(([key, { text }]) => [key, { text: text.replaceAll(CHIP, ''), chips: [] }])));
    }
  });

  return {
    /** Of any chat of this profile, or of the next new one. */
    of,
    /** That of whichever chat this is at the moment. */
    follow: (chat: Readable<string | null>): Cell<Draft> => ({ ...derived(() => of(chat.get()).get()), set: (next) => of(chat.get()).set(next) }),
  };
}
