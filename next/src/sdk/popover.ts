import { useCallback, useEffect, useRef, useState } from 'react';

const MARGIN = 8;

/** The part of the window in which an element is not cut off by what it is in. */
function roomFor(element: HTMLElement): { left: number; right: number; top: number } {
  const room = { left: MARGIN, right: window.innerWidth - MARGIN, top: MARGIN };
  for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflowX === 'visible') continue;
    const box = parent.getBoundingClientRect();
    room.left = Math.max(room.left, box.left + MARGIN);
    room.right = Math.min(room.right, box.right - MARGIN);
    room.top = Math.max(room.top, box.top + MARGIN);
  }
  return room;
}

/** For the `ref` of a menu: moves it sideways until all of it is visible. `--menu-room` is the height above its button. */
export function keepInView(element: HTMLElement | null): (() => void) | undefined {
  if (!element) return;
  const fit = () => {
    element.style.translate = '';
    const box = element.getBoundingClientRect();
    const room = roomFor(element);
    const shift = Math.max(Math.min(0, room.right - box.right), room.left - box.left);
    if (shift !== 0) element.style.translate = `${Math.round(shift)}px`;
    element.style.setProperty('--menu-room', `${Math.floor(box.bottom - room.top)}px`);
  };
  fit();
  const observer = new ResizeObserver(fit);
  observer.observe(element);
  window.addEventListener('resize', fit);
  return () => {
    observer.disconnect();
    window.removeEventListener('resize', fit);
  };
}

/** Something that opens at a button, and closes with Escape or a click elsewhere. `ref` is around both. */
export function usePopover() {
  const ref = useRef<HTMLDivElement>(null);
  const [isOpen, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    if (!isOpen) return;
    const onDown = (e: MouseEvent) => ref.current?.contains(e.target as Node) || close();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [isOpen, close]);
  return { ref, isOpen, setOpen, close };
}
