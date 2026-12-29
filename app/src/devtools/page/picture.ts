import { domToCanvas } from 'modern-screenshot';
import { isOurs, make, makeHint, placeAt, takeKeys, type Box } from './layer.ts';

/** What agents look at is made smaller by them anyway. */
const LONGEST = 1_280;

/** Behind a page without a colour of its own is what the browser puts there. */
function background(): string {
  for (const element of [document.body, document.documentElement]) {
    const { backgroundColor } = getComputedStyle(element);
    if (backgroundColor !== 'transparent' && backgroundColor !== 'rgba(0, 0, 0, 0)') return backgroundColor;
  }
  const schemes = getComputedStyle(document.documentElement).colorScheme;
  return schemes.includes('dark') && (!schemes.includes('light') || matchMedia('(prefers-color-scheme: dark)').matches) ? '#121212' : '#ffffff';
}

export interface Taken {
  type: string;
  data: string;
  width: number;
  height: number;
}

/** Of a part of the page, in pixels of the window: only that much is drawn, however long the page is. */
export async function take(box: Box, type: 'image/png' | 'image/jpeg', longest = LONGEST): Promise<Taken> {
  const { body } = document;
  const at = body.getBoundingClientRect();
  const [width, height] = [Math.max(1, box.width), Math.max(1, box.height)];
  const canvas = await domToCanvas(body, {
    width,
    height,
    scale: Math.min(1, longest / Math.max(width, height)),
    backgroundColor: background(),
    timeout: 8_000,
    filter: (node) => !(node instanceof Element) || !isOurs(node),
    style: { width: `${at.width}px`, height: `${at.height}px`, margin: '0', transformOrigin: '0 0', transform: `translate(${at.left - box.left}px, ${at.top - box.top}px)` },
    onCloneEachNode: (node) => {
      // It stands still in the window, and the copy moves with the body.
      if (node instanceof HTMLElement && node.style.position === 'fixed') node.style.translate = `${-at.left}px ${-at.top}px`;
    },
  });
  const [, data = ''] = canvas.toDataURL(type, 0.85).split(',');
  if (!data) throw new Error('The browser could not make a picture of this');
  return { type, data, width: canvas.width, height: canvas.height };
}

/** The user draws a box. Null if they have thought better of it. */
export function chooseArea(done: (box: Box | null) => void): () => void {
  const dim = make('dim');
  const area = make('area');
  const size = make('size', { tag: 'span', at: area });
  area.hidden = true;
  const hint = makeHint(() => end(null));
  hint.show('Drag to capture area · Esc to cancel');
  const freeKeys = takeKeys({ Escape: () => end(null) });
  let isOver = false;
  const end = (box: Box | null): void => {
    if (isOver) return;
    isOver = true;
    freeKeys();
    for (const element of [dim, area]) element.remove();
    hint.remove();
    done(box);
  };

  dim.addEventListener('pointerdown', (down) => {
    if (down.button !== 0) return;
    down.preventDefault();
    dim.setPointerCapture(down.pointerId);
    dim.dataset.drags = 'true';
    let box: Box = { left: down.clientX, top: down.clientY, width: 0, height: 0 };
    const draw = (e: PointerEvent) => {
      box = { left: Math.min(down.clientX, e.clientX), top: Math.min(down.clientY, e.clientY), width: Math.abs(e.clientX - down.clientX), height: Math.abs(e.clientY - down.clientY) };
      area.hidden = false;
      placeAt(area, box);
      size.textContent = `${Math.round(box.width)} × ${Math.round(box.height)}`;
    };
    dim.addEventListener('pointermove', draw);
    dim.addEventListener('pointerup', (e) => {
      draw(e);
      end(box.width < 10 || box.height < 10 ? null : box);
    }, { once: true });
    dim.addEventListener('pointercancel', () => end(null), { once: true });
  });
  return () => end(null);
}
