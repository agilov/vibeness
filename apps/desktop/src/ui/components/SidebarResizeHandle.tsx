import { useCallback, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

const STORAGE_KEY = 'vibeness:left-sidebar-width:v1';
export const SIDEBAR_DEFAULT_WIDTH = 270;
const MIN_WIDTH = 200;
const MAX_WIDTH = 480;
/** The chat keeps at least this much of the window. */
const MIN_MAIN = 400;

function clamp(width: number): number {
  const max = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth - MIN_MAIN));
  return Math.round(Math.max(MIN_WIDTH, Math.min(max, width)));
}

function readStored(): number {
  const raw = Number(localStorage.getItem(STORAGE_KEY));
  return Number.isFinite(raw) && raw > 0 ? clamp(raw) : SIDEBAR_DEFAULT_WIDTH;
}

/** The width of the left sidebar, remembered between launches. */
export function useSidebarWidth(): [number, (width: number) => void] {
  const [width, setWidthState] = useState(readStored);
  const setWidth = useCallback((next: number) => {
    const value = clamp(next);
    setWidthState(value);
    if (value === SIDEBAR_DEFAULT_WIDTH) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, String(value));
  }, []);
  return [width, setWidth];
}

/** The right edge of the sidebar: drag to change its width, double-click to bring it back. */
export function SidebarResizeHandle({ width, onChange }: { width: number; onChange: (width: number) => void }) {
  const [dragging, setDragging] = useState(false);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    setDragging(true);
    document.body.dataset.resizing = 'col';
    const onMove = (ev: PointerEvent) => onChange(startWidth + ev.clientX - startX);
    const onUp = () => {
      setDragging(false);
      delete document.body.dataset.resizing;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <div
      className="vn-sidebar-resize-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuenow={width}
      data-dragging={dragging}
      title="Drag to resize, double-click to reset"
      onPointerDown={onPointerDown}
      onDoubleClick={() => onChange(SIDEBAR_DEFAULT_WIDTH)}
    />
  );
}
