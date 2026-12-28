import { Button } from '@vibeness/ui';
import { Info, PowerOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { keepInView, OF, useLive, type WindowApi } from '@vibeness/sdk/window/internal';

/** Where the menu of the system does more: Copy, Paste, Open the link. */
const OWN = 'input, textarea, [contenteditable=true], a[href], img, .xterm';

/** A right click on something that a feature has put into the window: turn this feature off. What has a menu of its own keeps it. */
export function FeatureMenu({ v }: { v: WindowApi }) {
  const features = useLive(v.base.features);
  const { kind } = useLive(v.client);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [off, setOff] = useState<{ id: string; error?: string } | null>(null);
  const found = features.find((f) => f.id === menu?.id);
  const named = (id: string) => features.find((f) => f.id === id)?.name ?? id;

  useEffect(() => {
    // WebKit selects the word under a right click, and that is no selection of the user.
    let selected = false;
    const onDown = () => (selected = Boolean(getSelection()?.toString()));
    const onMenu = (e: MouseEvent) => {
      setMenu(null);
      const target = e.target as Element;
      const id = target.closest?.(`[${OF}]`)?.getAttribute(OF);
      const feature = features.find((f) => f.id === id);
      // What the window cannot do without is no choice, and a selection is meant to be copied.
      if (e.defaultPrevented || kind !== 'owner' || !feature || feature.required || !feature.on || target.closest(OWN) || selected) return;
      e.preventDefault();
      getSelection()?.removeAllRanges();
      setMenu({ id: feature.id, x: e.clientX, y: e.clientY });
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('contextmenu', onMenu);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('contextmenu', onMenu);
    };
  }, [features, kind]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const before = document.activeElement;
    const onKey = (e: KeyboardEvent) => {
      const items = [...document.querySelectorAll<HTMLElement>('.desk-off-menu button')];
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (step) items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus();
      else if (e.key === 'Escape') {
        close();
        if (before instanceof HTMLElement) before.focus();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    const onDown = (e: MouseEvent) => (e.target as Element).closest('.desk-off-menu') || close();
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('blur', close);
    };
  }, [menu]);

  useEffect(() => {
    if (!off) return;
    const timer = setTimeout(() => setOff(null), 10_000);
    return () => clearTimeout(timer);
  }, [off]);

  const set = (id: string, on: boolean) => v.base.call('features.set', { id, on }).then(() => setOff(on ? null : { id }), (e: Error) => setOff({ id, error: e.message }));
  return (
    <>
      {menu && found && (
        <div ref={keepInView} className="desk-popover desk-off-menu" role="menu" aria-label={found.name} style={{ left: menu.x, top: Math.min(menu.y, window.innerHeight - 100) }}>
          <button ref={(e) => e?.focus({ preventScroll: true })} type="button" role="menuitem" onClick={() => { setMenu(null); void set(found.id, false); }}><PowerOff size={13} /> Turn off “{found.name}”</button>
          <button type="button" role="menuitem" onClick={() => { setMenu(null); v.app.page.set('manager.page'); }}><Info size={13} /> All features</button>
        </div>
      )}
      {off && (
        <div role={off.error ? 'alert' : 'status'} className="desk-off">
          <span>{off.error ?? `“${named(off.id)}” is off. It is under Settings, Features.`}</span>
          {!off.error && <Button size="sm" variant="ghost" onClick={() => void set(off.id, true)}>Undo</Button>}
        </div>
      )}
    </>
  );
}
