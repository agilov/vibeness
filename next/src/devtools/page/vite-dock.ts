import { make, placeAt } from './layer.ts';

const isSeen = (element: Element, { width, height, top, left, right, bottom }: DOMRect) => {
  const { display, visibility, opacity, pointerEvents } = getComputedStyle(element);
  if (display === 'none' || visibility === 'hidden' || Number(opacity) <= 0.05 || pointerEvents === 'none') return false;
  return width >= 20 && width <= 480 && height >= 20 && height <= 96 && bottom > 0 && right > 0 && top < innerHeight && left < innerWidth;
};

/** The first thing of a fitting size, also behind shadow roots: what is in the dock changes with its version. */
function findIn(node: Element): Element | null {
  if (/^(SCRIPT|STYLE|LINK)$/.test(node.tagName)) return null;
  if (isSeen(node, node.getBoundingClientRect())) return node;
  for (const child of [...(node.shadowRoot?.children ?? []), ...node.children]) {
    const found = findIn(child);
    if (found) return found;
  }
  return null;
}

export function findDock(): Element | null {
  for (const host of [...document.documentElement.children, ...(document.body?.children ?? [])]) {
    if (!host.tagName.startsWith('DEVFRAMES') && host.id !== 'vite-devtools-dock') continue;
    const found = findIn(host);
    if (found) return found;
  }
  return null;
}

/** Shows where the panel has gone. False if Vite DevTools are not on this page. */
export function flyToDock(from: DOMRect): boolean {
  const dock = findDock();
  if (!dock) return false;
  const to = dock.getBoundingClientRect();
  const ghost = make('ghost');
  placeAt(ghost, from);
  const [dx, dy] = [to.left + to.width / 2 - from.left - from.width / 2, to.top + to.height / 2 - from.top - from.height / 2];
  const flight = ghost.animate(
    [
      { opacity: 0.9 },
      { opacity: 0, borderRadius: '999px', transform: `translate(${dx}px, ${dy}px) scale(${Math.max(0.08, Math.min(0.22, to.width / from.width))})` },
    ],
    { duration: 240, easing: 'cubic-bezier(.32, 0, .22, 1)' },
  );
  flight.onfinish = () => ghost.remove();
  dock.animate([{}, { filter: 'drop-shadow(0 0 10px rgb(159 201 184 / 85%)) drop-shadow(0 0 18px rgb(65 209 255 / 50%))', offset: 0.25 }, {}], { delay: 120, duration: 1_200 });
  return true;
}
