import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { dropAt, rowsOf, type Drop, type PlacedRow } from './drop.ts';
import { canMove, editGroup, find, move, type Area, type SidebarLayout } from './layout.ts';
import type { Change } from './order.ts';

const DRAG_START = 5;
export const INDENT = 14;
const UNFOLD_MS = 650;

export interface Dragged {
  id: string;
  title: string;
  x: number;
  y: number;
  drop: Drop | null;
}

interface Options {
  layout: SidebarLayout;
  known(chat: string): boolean;
  list: RefObject<HTMLDivElement | null>;
  change: Change;
  onStart(): void;
}

/** The visible lines, and moving them with the mouse. */
export function useDrag({ layout, known, list, change, onStart }: Options) {
  const [drag, setDrag] = useState<Dragged | null>(null);
  /** Folded groups that are open only as long as something is dragged over them. */
  const [peeked, setPeeked] = useState<ReadonlySet<string>>(new Set());
  const dragged = drag?.id;
  const areas = useMemo(() => {
    // A dragged group moves as a whole, so nothing can land in it.
    const isOpen = (group: string, folded: boolean) => (!folded || peeked.has(group)) && group !== dragged;
    const rows = (area: Area) => rowsOf(area, layout[area], known, isOpen);
    return { pinned: rows('pinned'), items: rows('items') };
  }, [layout, known, peeked, dragged]);
  const latest = useRef({ areas, layout });
  latest.current = { areas, layout };

  const dropFor = (id: string, x: number, y: number): Drop | null => {
    const { areas: now, layout: order } = latest.current;
    const at = find(order, id);
    if (!at || !list.current) return null;
    const elements = new Map([...list.current.querySelectorAll<HTMLElement>('[data-row]')].map((el) => [el.dataset.row!, el]));
    const rows = now[at.area].flatMap((row): PlacedRow[] => {
      const box = elements.get(row.id)?.getBoundingClientRect();
      // The subagents below a chat belong to it.
      const under = [...list.current!.querySelectorAll(`[data-under="${CSS.escape(row.id)}"]`)].at(-1)?.getBoundingClientRect();
      return box ? [{ ...row, top: box.top, bottom: under?.bottom ?? box.bottom }] : [];
    });
    if (rows.length === 0) return null;
    // Over the other area nothing is offered.
    const bounds = list.current.getBoundingClientRect();
    const out = 24;
    if (x < bounds.left - 60 || x > bounds.right + 60 || y < rows[0]!.top - out) return null;
    if (at.area === 'pinned' && y > rows.at(-1)!.bottom + out / 2) return null;
    const level = Math.floor((x - bounds.left - 8) / INDENT);
    return dropAt(rows, y, level, (place) => canMove(order, id, place));
  };

  const start = (e: ReactPointerEvent, id: string, title: string) => {
    if (e.button !== 0 || e.pointerType === 'touch' || (e.target as Element).closest('button, input')) return;
    const from = { x: e.clientX, y: e.clientY };
    let pointer = from;
    let active = false;
    let frame = 0;
    let over: { id: string; since: number } | null = null;

    const follow = () => {
      const drop = dropFor(id, pointer.x, pointer.y);
      setDrag({ id, title, ...pointer, drop });
      const into = drop && 'into' in drop ? drop.into : null;
      if (into !== (over?.id ?? null)) over = into ? { id: into, since: Date.now() } : null;
      else if (over && Date.now() - over.since > UNFOLD_MS) {
        const group = over.id;
        setPeeked((now) => new Set([...now, group]));
        over = null;
      }
      if (list.current) {
        const box = list.current.getBoundingClientRect();
        const edge = 28;
        if (pointer.y < box.top + edge) list.current.scrollTop -= 6;
        else if (pointer.y > box.bottom - edge) list.current.scrollTop += 6;
      }
      frame = requestAnimationFrame(follow);
    };
    const end = (done: boolean) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onCancel);
      window.removeEventListener('keydown', onKey, true);
      if (!active) return;
      cancelAnimationFrame(frame);
      delete document.body.dataset.dragging;
      // The button goes up over some line, but this was no click on it.
      const swallow = (click: MouseEvent) => {
        click.stopPropagation();
        click.preventDefault();
      };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      const drop = done ? dropFor(id, pointer.x, pointer.y) : null;
      if (drop) {
        change((now) => {
          const moved = move(now, id, drop.place);
          // It would vanish into a folded group.
          return drop.place.group && !('into' in drop) ? editGroup(moved, drop.place.group, { folded: false }) : moved;
        });
      }
      setDrag(null);
      setPeeked(new Set());
    };
    const onMove = (ev: PointerEvent) => {
      pointer = { x: ev.clientX, y: ev.clientY };
      if (active || Math.hypot(pointer.x - from.x, pointer.y - from.y) < DRAG_START) return;
      active = true;
      onStart();
      document.body.dataset.dragging = 'true';
      follow();
    };
    const onUp = (ev: PointerEvent) => {
      pointer = { x: ev.clientX, y: ev.clientY };
      end(true);
    };
    const onCancel = () => end(false);
    const onKey = (ev: KeyboardEvent) => {
      if (!active || ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      end(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onCancel);
    window.addEventListener('keydown', onKey, true);
  };

  return { drag, areas, start };
}
