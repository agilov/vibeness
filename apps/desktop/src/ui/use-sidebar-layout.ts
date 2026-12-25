import { useCallback, useEffect, useRef, useState } from 'react';
import { EMPTY_LAYOUT, type SidebarLayout } from '../server/sidebar';
import { localApiFetch } from './api';

interface SidebarChange {
  profileId: string;
  layout: SidebarLayout;
  by: string;
}

/**
 * The user's order of the chats of a profile. A change shows at once and is saved behind it; of two windows, the
 * last change wins. `layout` is null until it is known.
 */
export function useSidebarLayout(profileId: string) {
  const [shown, setShown] = useState<{ profileId: string; layout: SidebarLayout } | null>(null);
  const current = useRef(shown);
  const [me] = useState(() => crypto.randomUUID());
  const unsaved = useRef(false);
  const changes = useRef(0);
  const saving = useRef(false);

  const show = useCallback((next: { profileId: string; layout: SidebarLayout }) => {
    const before = current.current;
    if (before?.profileId === next.profileId && JSON.stringify(before.layout) === JSON.stringify(next.layout)) return;
    current.current = next;
    setShown(next);
  }, []);

  const wanted = useRef(profileId);
  wanted.current = profileId;
  useEffect(() => {
    const load = async () => {
      const asked = changes.current;
      const res = await localApiFetch(`/sidebar?profileId=${encodeURIComponent(profileId)}`).catch(() => null);
      const known = res?.ok ? ((await res.json()) as { layout: SidebarLayout }).layout : null;
      // Asked before the user's last change, so it may not know of it.
      if (changes.current !== asked || saving.current || wanted.current !== profileId) return;
      if (known) show({ profileId, layout: known });
      // Without an order the chats are still there.
      else if (current.current?.profileId !== profileId) show({ profileId, layout: EMPTY_LAYOUT });
    };
    void load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [profileId, show]);

  const save = useCallback(async () => {
    if (saving.current) return;
    saving.current = true;
    while (unsaved.current && current.current) {
      unsaved.current = false;
      const { profileId: id, layout } = current.current;
      const res = await localApiFetch(`/sidebar?profileId=${encodeURIComponent(id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ layout, by: me }),
      }).catch(() => null);
      // The core drops chats that are gone.
      const saved = res?.ok ? ((await res.json()) as { layout: SidebarLayout }).layout : null;
      if (saved && !unsaved.current && current.current.profileId === id) show({ profileId: id, layout: saved });
    }
    saving.current = false;
  }, [me, show]);

  const change = useCallback(
    (by: (layout: SidebarLayout) => SidebarLayout) => {
      const before = current.current;
      if (!before) return;
      const layout = by(before.layout);
      if (layout === before.layout) return;
      unsaved.current = true;
      changes.current++;
      show({ ...before, layout });
      void save();
    },
    [save, show],
  );

  const receive = useCallback(
    ({ profileId: id, layout, by }: SidebarChange) => {
      if (by !== me && id === wanted.current && !unsaved.current) show({ profileId: id, layout });
    },
    [me, show],
  );

  return { layout: shown?.profileId === profileId ? shown.layout : null, change, receive };
}
