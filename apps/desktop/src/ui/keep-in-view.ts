const MARGIN = 8;

/** The part of the window in which an element is not cut off by the panels it is in. */
export function roomFor(el: HTMLElement): { left: number; right: number; top: number } {
  const room = { left: MARGIN, right: window.innerWidth - MARGIN, top: MARGIN };
  for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflowX === 'visible') continue;
    const box = parent.getBoundingClientRect();
    room.left = Math.max(room.left, box.left + MARGIN);
    room.right = Math.min(room.right, box.right - MARGIN);
    room.top = Math.max(room.top, box.top + MARGIN);
  }
  return room;
}

/**
 * For the `ref` of a menu: moves it sideways until all of it is visible. `--menu-room` is the height it has
 * above its button.
 */
export function keepInView(el: HTMLElement | null): (() => void) | undefined {
  if (!el) return;
  const fit = () => {
    el.style.translate = '';
    const box = el.getBoundingClientRect();
    const room = roomFor(el);
    const right = Math.min(0, room.right - box.right);
    const shift = Math.max(right, room.left - box.left);
    if (shift !== 0) el.style.translate = `${Math.round(shift)}px`;
    el.style.setProperty('--menu-room', `${Math.floor(box.bottom - room.top)}px`);
  };
  fit();
  const observer = new ResizeObserver(fit);
  observer.observe(el);
  window.addEventListener('resize', fit);
  return () => {
    observer.disconnect();
    window.removeEventListener('resize', fit);
  };
}
