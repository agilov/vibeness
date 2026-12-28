import type { Dock, ShellState, ToPage, ToPanel } from '../messages.ts';
import { isMac, make, placeAt } from './layer.ts';
import { LOGO } from './logo.ts';
import { flyToDock } from './vite-dock.ts';

const KEPT = 'vibeness:shell';
const LEAST = { w: 320, h: 360, dockW: 320 };
const EDGE = 8;
const CRYSTAL = 32;
/** At the edge, where it is docked. */
const TAB = { w: 34, h: 38 };
/** Less than this is a click. */
const DRAG_FROM = 5;

/**
 * What the user has chosen: sizes, and the distance to the nearest edges. The window may be too small for it at the moment;
 * that changes what is to be seen, and never what is kept.
 */
interface Wanted {
  w: number;
  h: number;
  dockW: number;
  x: number;
  y: number;
  fromRight: boolean;
  fromBottom: boolean;
}
type Side = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
interface Point {
  x: number;
  y: number;
}

const DOCKS: Dock[] = ['float', 'left', 'right'];
const between = (low: number, value: number, high: number) => Math.max(low, Math.min(high, value));

/** The panel in its frame: where it is, how large, and whether only the crystal is to be seen. */
export function openShell(src: string) {
  const root = document.documentElement;
  const shell = make('shell');
  const crystal = make('crystal', { tag: 'button', at: shell });
  crystal.innerHTML = LOGO;
  crystal.setAttribute('aria-label', 'Open Vibeness');
  const dot = make('dot', { tag: 'span', at: crystal });
  dot.hidden = true;
  const frame = make('frame', { tag: 'iframe', at: shell });
  frame.title = 'Vibeness';
  frame.allow = 'microphone; clipboard-read; clipboard-write';
  const clear = make('clear');

  // ── What is kept ──

  const now = { x: 0, y: 0, w: 430, h: 580, dockW: 400, dock: 'float' as Dock, folded: false, hidden: false };
  let wanted: Wanted | null = null;
  /** The size of the window that `now` was made for. */
  let fits = '';
  /** Folded for a moment, to let the user get at the page. That is not where they have left it. */
  let isAside = false;

  const read = (store: Storage) => {
    const kept = JSON.parse(store.getItem(KEPT) ?? 'null');
    if (!kept || !['w', 'h', 'dockW', 'x', 'y'].every((k) => Number.isFinite(kept.wanted?.[k]))) return false;
    wanted = kept.wanted;
    Object.assign(now, { dock: DOCKS.includes(kept.dock) ? kept.dock : 'float', folded: kept.folded === true, hidden: kept.hidden === true });
    return true;
  };
  const save = () => {
    const kept = JSON.stringify({ dock: now.dock, folded: now.folded && !isAside, hidden: now.hidden, wanted });
    for (const store of stores) {
      try {
        store.setItem(KEPT, kept);
      } catch {
        // Full, or forbidden. It begins at the usual place next time.
      }
    }
  };
  // After loading it again, a tab is as it was. A new window begins as the last one was left.
  const stores: Storage[] = [];
  for (const name of ['sessionStorage', 'localStorage'] as const) {
    try {
      stores.push(window[name]);
    } catch {
      // Forbidden for this page.
    }
  }
  const isKnown = stores.some((store) => {
    try {
      return read(store);
    } catch {
      return false;
    }
  });
  if (!isKnown) {
    now.w = Math.min(now.w, Math.max(LEAST.w, innerWidth - 32));
    now.h = Math.min(now.h, Math.max(LEAST.h, innerHeight - 96));
    // Below it is room for the dock of Vite DevTools.
    Object.assign(now, { x: innerWidth - now.w - 20, y: innerHeight - now.h - 68 });
  }

  // ── Where it is ──

  const size = () => (now.folded ? { w: CRYSTAL, h: CRYSTAL } : now);
  const measure = (): Wanted => {
    const { w, h } = size();
    const right = innerWidth - now.x - w;
    const bottom = innerHeight - now.y - h;
    return { w: now.w, h: now.h, dockW: now.dockW, x: Math.min(now.x, right), y: Math.min(now.y, bottom), fromRight: right < now.x, fromBottom: bottom < now.y };
  };
  const fit = () => {
    const window = `${innerWidth} ${innerHeight}`;
    const isOther = window !== fits;
    if (isOther && wanted) {
      Object.assign(now, { w: wanted.w, h: wanted.h, dockW: wanted.dockW });
      const { w, h } = size();
      Object.assign(now, { x: wanted.fromRight ? innerWidth - wanted.x - w : wanted.x, y: wanted.fromBottom ? innerHeight - wanted.y - h : wanted.y });
    }
    now.w = between(LEAST.w, now.w, innerWidth - 2 * EDGE);
    now.h = between(LEAST.h, now.h, innerHeight - 2 * EDGE);
    now.dockW = between(LEAST.dockW, now.dockW, Math.floor(innerWidth * 0.65));
    const { w, h } = size();
    now.x = Math.max(EDGE, Math.min(now.x, innerWidth - w - EDGE));
    now.y = Math.max(EDGE, Math.min(now.y, innerHeight - h - EDGE));
    // Otherwise it was the user who has just changed it.
    if (!isOther || !wanted) wanted = measure();
    fits = window;
  };

  const page = { boxSizing: root.style.boxSizing, paddingLeft: root.style.paddingLeft, paddingRight: root.style.paddingRight, transition: root.style.transition };
  /** Docked, it takes the place from the page and does not cover it. */
  const squeeze = (isQuick: boolean) => {
    const { dock } = now;
    const isBeside = dock !== 'float' && !now.folded && !now.hidden;
    const glide = ['padding-left', 'padding-right'].map((side) => `${side} 180ms cubic-bezier(.22, 1, .36, 1)`).join(', ');
    root.style.transition = isQuick ? page.transition : [page.transition, glide].filter(Boolean).join(', ');
    root.style.boxSizing = isBeside ? 'border-box' : page.boxSizing;
    root.style.paddingLeft = isBeside && dock === 'left' ? `${now.dockW}px` : page.paddingLeft;
    root.style.paddingRight = isBeside && dock === 'right' ? `${now.dockW}px` : page.paddingRight;
  };

  const draw = (isQuick = false) => {
    fit();
    const { dock, folded, hidden } = now;
    shell.dataset.dock = dock;
    shell.dataset.folded = String(folded);
    shell.hidden = hidden;
    crystal.hidden = !folded;
    frame.hidden = folded;
    if (dock === 'float') placeAt(shell, { left: now.x, top: now.y, width: size().w, height: size().h });
    else {
      const { w, h } = folded ? TAB : { w: now.dockW, h: innerHeight };
      placeAt(shell, { left: 0, top: folded ? 6 : 0, width: w, height: h });
      if (dock === 'right') shell.style.left = 'auto';
    }
    shell.style.right = dock === 'right' ? '0' : 'auto';
    for (const [side, grip] of grips) grip.hidden = folded || (dock === 'left' ? side !== 'e' : dock === 'right' && side !== 'w');
    crystal.title = dock === 'float' ? 'Click to open Vibeness · Drag to move' : 'Click to open Vibeness';
    squeeze(isQuick);
    save();
    tellState();
  };

  // ── Talking to the panel ──

  const tell = (message: ToPanel) => frame.contentWindow?.postMessage({ vibeness: message }, location.origin);
  let told = '';
  const tellState = (isAsked = false) => {
    const { dock, folded } = now;
    const covered = getComputedStyle(clear);
    const under = (side: Dock, length: string) => (dock === side && !folded ? Math.round(parseFloat(length)) || 0 : 0);
    const state: ShellState = { dock, folded, clear: { left: under('left', covered.paddingLeft), right: under('right', covered.paddingTop) } };
    if (!isAsked && told === JSON.stringify(state)) return;
    told = JSON.stringify(state);
    tell({ shell: state });
  };
  // The buttons of the window go away in full screen, for example.
  new ResizeObserver(() => tellState()).observe(clear, { box: 'border-box' });

  // ── What the user does ──

  let glowing: ReturnType<typeof setTimeout> | undefined;
  const fold = (folded: boolean) => {
    isAside = false;
    clearTimeout(glowing);
    // So that nobody has to look for it.
    shell.dataset.glows = String(folded && !now.folded && !now.hidden);
    glowing = setTimeout(() => (shell.dataset.glows = 'false'), 950);
    Object.assign(now, { folded, hidden: false });
    draw();
    if (folded) window.focus();
  };
  const command = (what: Extract<ToPage, { shell: unknown }>['shell']) => {
    if (what === 'fold' || what === 'unfold') fold(what === 'fold');
    else if (what === 'toggle') fold(!now.folded && !now.hidden);
    else if (what === 'hide') {
      // Without a place to come back from, it would be gone.
      if (!flyToDock(shell.getBoundingClientRect())) return fold(true);
      now.hidden = true;
      draw();
    } else if (DOCKS.includes(what?.dock)) {
      Object.assign(now, { dock: what.dock, folded: false, hidden: false });
      draw();
    }
  };

  /** Where the pointer is on this page. The header is in the frame, and a drag that began there stays with it. */
  const at = (e: PointerEvent): Point => {
    if (e.view === window) return { x: e.clientX, y: e.clientY };
    const { left, top } = frame.getBoundingClientRect();
    return { x: e.clientX + left, y: e.clientY + top };
  };
  let pressed: Point | null = null;
  let endDrag = () => {};
  const drag = (from: Point | null, move: (dx: number, dy: number) => void, end: (moved: boolean) => void = () => {}) => {
    endDrag();
    let start = from;
    let moved = false;
    const views = [window, frame.contentWindow].filter((view) => view !== null);
    const onMove = (e: PointerEvent) => {
      // It was let go outside of the window.
      if (e.buttons === 0) return stop();
      const { x, y } = at(e);
      start ??= { x, y };
      moved ||= Math.hypot(x - start.x, y - start.y) >= DRAG_FROM;
      if (moved) move(x - start.x, y - start.y);
    };
    const stop = () => {
      for (const view of views) {
        view.removeEventListener('pointermove', onMove, true);
        for (const name of ['pointerup', 'pointercancel'] as const) view.removeEventListener(name, stop, true);
      }
      endDrag = () => {};
      end(moved);
    };
    endDrag = stop;
    for (const view of views) {
      view.addEventListener('pointermove', onMove, true);
      for (const name of ['pointerup', 'pointercancel'] as const) view.addEventListener(name, stop, true);
    }
  };
  const moveIt = (from: Point | null, end?: (moved: boolean) => void) => {
    const { x, y } = now;
    drag(from, (dx, dy) => {
      Object.assign(now, { x: x + dx, y: y + dy });
      draw(true);
    }, end);
  };

  let wasMoved = false;
  crystal.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || now.dock !== 'float') return;
    crystal.setPointerCapture(e.pointerId);
    moveIt(at(e), (moved) => {
      wasMoved = moved;
      // The click comes at once, if at all.
      setTimeout(() => (wasMoved = false));
    });
  });
  crystal.addEventListener('click', () => {
    if (wasMoved) return;
    fold(false);
    frame.contentWindow?.focus();
  });

  const resize = (side: Side, from: Point) => {
    const was = { ...now };
    drag(from, (dx, dy) => {
      if (was.dock !== 'float') now.dockW = was.dockW + (was.dock === 'left' ? dx : -dx);
      if (was.dock === 'float') {
        if (side.includes('e')) now.w = Math.min(was.w + dx, innerWidth - was.x - EDGE);
        if (side.includes('s')) now.h = Math.min(was.h + dy, innerHeight - was.y - EDGE);
        // The other edge stays where it is.
        if (side.includes('w')) now.w = between(LEAST.w, was.w - dx, was.x + was.w - EDGE);
        if (side.includes('n')) now.h = between(LEAST.h, was.h - dy, was.y + was.h - EDGE);
        if (side.includes('w')) now.x = was.x + was.w - now.w;
        if (side.includes('n')) now.y = was.y + was.h - now.h;
      }
      draw(true);
    });
  };
  const grips = (['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'] as Side[]).map((side) => {
    const grip = make('grip', { at: shell });
    grip.dataset.side = side;
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      resize(side, at(e));
    });
    return [side, grip] as const;
  });

  window.addEventListener('keydown', (e) => {
    // By the place of the key: on a Russian keyboard it is another letter.
    if (e.code !== 'Period' || e.altKey || e.shiftKey || !(isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return;
    e.preventDefault();
    command('toggle');
    if (!now.folded) frame.contentWindow?.focus();
  });
  // The dock of Vite DevTools has a button for it (`dock.ts`).
  window.addEventListener('vibeness:toggle', () => (now.hidden || now.folded ? fold(false) : command('hide')));
  window.addEventListener('resize', () => draw());
  frame.addEventListener('load', () => frame.contentWindow?.addEventListener('pointerdown', (e) => (pressed = at(e)), true));

  draw();
  frame.src = src;

  return {
    frame,
    tell,
    tellState: () => tellState(true),
    command,
    drag: () => now.dock === 'float' && !now.folded && moveIt(pressed),
    badge: (badge: 'works' | 'asks' | null) => {
      dot.hidden = badge === null;
      dot.dataset.badge = badge ?? '';
    },
    /** Folds it for something that is to be done on the page. Returns how to bring it back. */
    aside(): () => void {
      if (now.folded || now.hidden) return () => {};
      fold(true);
      isAside = true;
      save();
      return () => {
        if (!isAside) return;
        fold(false);
        frame.contentWindow?.focus();
      };
    },
    /** What of the page is not under the docked panel. */
    room: () => {
      const taken = now.dock === 'float' || now.folded || now.hidden ? 0 : now.dockW;
      return { left: now.dock === 'left' ? taken : 0, width: innerWidth - taken };
    },
  };
}
export type Shell = ReturnType<typeof openShell>;
