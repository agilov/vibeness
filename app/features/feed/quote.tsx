import { Quote as Sign } from 'lucide-react';
import { useEffect, useState } from 'react';

/** Longer than that, the agent better reads it where it is. */
const MOST = 20_000;
export const quoteOf = (text: string) => {
  const words = text.replace(/\s+/g, ' ').trim();
  return { kind: 'note' as const, name: `“${words.length > 28 ? `${words.slice(0, 27)}…` : words}”`, text: text.slice(0, MOST) };
};

/** Appears at what is selected in a place with `data-quote`, and puts it into the message. */
export function Quote({ onQuote }: { onQuote(text: string): void }) {
  const [found, setFound] = useState<{ text: string; x: number; y: number } | null>(null);
  useEffect(() => {
    const inPlace = (node: Node | null) => (node instanceof Element ? node : node?.parentElement)?.closest('[data-quote]') ?? null;
    const look = () => {
      const selection = getSelection();
      const text = selection?.toString().trim() ?? '';
      const place = inPlace(selection?.anchorNode ?? null);
      if (!selection || selection.rangeCount === 0 || !text || !place || place !== inPlace(selection.focusNode)) return setFound(null);
      const boxes = [...selection.getRangeAt(0).getClientRects()].filter((b) => b.width > 0);
      const view = place.getBoundingClientRect();
      const last = boxes.findLast((b) => b.bottom > view.top && b.top < view.bottom);
      if (!last) return setFound(null);
      setFound({ text, x: Math.max(view.left + 8, Math.min(last.right, view.right - 90)), y: Math.min(last.bottom + 6, view.bottom - 36) });
    };
    // While the mouse is down, the selection is not finished.
    let isDown = false;
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest('.feed-quote')) return;
      isDown = true;
      setFound(null);
    };
    const onUp = () => {
      isDown = false;
      setTimeout(look);
    };
    const onChange = () => void (isDown || look());
    const onScroll = () => setFound(null);
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointerup', onUp, true);
    document.addEventListener('selectionchange', onChange);
    document.addEventListener('wheel', onScroll, { passive: true, capture: true });
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointerup', onUp, true);
      document.removeEventListener('selectionchange', onChange);
      document.removeEventListener('wheel', onScroll, true);
    };
  }, []);
  return found && (
    <button type="button" className="feed-quote" style={{ left: found.x, top: found.y }} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => { getSelection()?.removeAllRanges(); setFound(null); onQuote(found.text); }}>
      <Sign size={12} /> Quote
    </button>
  );
}
