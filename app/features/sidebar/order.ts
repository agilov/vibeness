import { cell, derived, type Readable, type WindowApi } from '@vibeness/sdk/window/internal';
import { EMPTY_LAYOUT, placeNew, type Kept, type SidebarLayout } from './layout.ts';

export type Change = (by: (layout: SidebarLayout) => SidebarLayout) => void;

/** The user's order as this window shows it: a change is seen at once and sent behind it. Null until it is known. */
export function orderOf(v: WindowApi, failed: (error: Error) => void): { layout: Readable<SidebarLayout | null>; change: Change } {
  const kept = v.live<Kept>('layout');
  /** The last change here. `rev` is what the core has made of it, null while it is on its way. */
  const own = cell<{ profile: string; layout: SidebarLayout; rev: number | null } | null>(null);
  const layout = derived(() => {
    const told = kept.get();
    const mine = own.get();
    const ahead = mine?.profile === v.app.profile.get() && (mine.rev === null || mine.rev > (told?.rev ?? -1));
    // Without an order the chats are still there.
    const known = ahead ? mine.layout : (told ?? (v.connected.get() ? EMPTY_LAYOUT : null));
    return known && placeNew(known, v.chats.list.get().map((c) => c.id));
  });

  let sending = Promise.resolve();
  const change: Change = (by) => {
    const before = layout.get();
    const next = before && by(before);
    if (!next || next === before) return;
    const profile = v.app.profile.get();
    const mine = { profile, layout: next, rev: null };
    own.set(mine);
    const settle = (rev: number | null) => own.get() === mine && own.set(rev === null ? null : { ...mine, rev });
    // One after the other, or an earlier one could arrive last.
    sending = sending.then(() => v.call<number>('arrange', { profile, layout: next })).then(
      (rev) => void settle(rev),
      (error: Error) => {
        settle(null);
        failed(error);
      },
    );
  };
  return { layout, change };
}
