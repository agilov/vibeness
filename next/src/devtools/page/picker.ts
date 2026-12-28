import type { Picked } from '../messages.ts';
import { componentOf, describe } from './element.ts';
import { isMac, isOurs, make, makeHint, pageStyles, placeAt, takeKeys } from './layer.ts';

const MORE = isMac ? '⌘+Click' : 'Ctrl+Click';
/** A menu that opens with the press and not with the click must not open either. */
const PRESSES = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'dblclick', 'contextmenu'];

const FRAMES = 'iframe, frame, object, embed';

/** What is really there: also in shadow roots, and below the panes over the frames. */
function elementAt({ clientX: x, clientY: y }: MouseEvent): Element | null {
  let found = document.elementsFromPoint(x, y).find((e) => !isOurs(e)) ?? null;
  for (let inner = found; inner; ) {
    found = inner;
    inner = inner.shadowRoot?.elementFromPoint(x, y) ?? null;
    if (inner === found) break;
  }
  return found;
}

/** Lets the user choose elements of the page. Hands over what was chosen, or null. Returns how to end it. */
export function pick(done: (picked: Picked[] | null) => void): () => void {
  const cursor = pageStyles();
  const target = make('target');
  const name = make('name');
  target.hidden = name.hidden = true;
  const chosen: Array<{ element: Element; picked: Picked; box: HTMLElement }> = [];
  const hint = makeHint(() => end(null));

  const say = () => {
    if (chosen.length === 0) hint.show(`Pick element: Click to attach · ${MORE} for multi-select · Esc to cancel`);
    else hint.show(`${chosen.length} selected · ${MORE} to add more · Click / Enter to insert`, { text: `Insert (${chosen.length})`, run: finish });
  };
  /** What happens over a frame is told to nobody but the frame. */
  const panes = new Map<Element, HTMLElement>();
  const place = () => {
    for (const frame of document.querySelectorAll(FRAMES)) if (!panes.has(frame) && !isOurs(frame)) panes.set(frame, make('pane'));
    for (const [frame, pane] of panes) placeAt(pane, frame.getBoundingClientRect());
    chosen.forEach(({ element, box }, i) => {
      placeAt(box, element.getBoundingClientRect());
      box.firstElementChild!.textContent = `#${i + 1}`;
    });
  };
  const add = (element: Element) => {
    const box = make('picked');
    make('number', { tag: 'span', at: box });
    chosen.push({ element, picked: describe(element), box });
  };

  /** The hint and the crystal are ours, and go on working. */
  const isPage = (e: Event) => !isOurs(e.target) || [...panes.values()].includes(e.composedPath()[0] as HTMLElement);
  const onMove = (e: MouseEvent) => {
    const element = isPage(e) ? elementAt(e) : null;
    if (!element) return;
    const box = element.getBoundingClientRect();
    target.hidden = name.hidden = false;
    placeAt(target, box);
    const { tagName, id } = element;
    const component = componentOf(element);
    name.textContent = `${component ? `<${component}> ` : ''}${tagName.toLowerCase()}${id && `#${id}`} · ${Math.round(box.width)}×${Math.round(box.height)}`;
    name.style.left = `${Math.max(6, Math.min(box.left, innerWidth - name.offsetWidth - 6))}px`;
    name.style.top = `${Math.max(6, box.top - 24)}px`;
  };
  const onPress = (e: Event) => {
    if (!isPage(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    // No click comes from it.
    if (e.type === 'pointerup' && (e.composedPath()[0] as Element).closest?.(':disabled')) choose(e as MouseEvent);
  };
  const onClick = (e: MouseEvent) => {
    if (!isPage(e)) return;
    onPress(e);
    choose(e);
  };
  const choose = (e: MouseEvent) => {
    const element = elementAt(e);
    if (!element) return;
    const known = chosen.findIndex((c) => c.element === element);
    if (!(isMac ? e.metaKey : e.ctrlKey)) {
      if (known === -1) add(element);
      return finish();
    }
    if (known === -1) add(element);
    else chosen.splice(known, 1)[0]!.box.remove();
    place();
    say();
  };

  const finish = () => end(chosen.length > 0 ? chosen.map((c) => c.picked) : null);
  const freeKeys = takeKeys({ Escape: () => end(null), Enter: () => chosen.length > 0 && finish() });
  let isOver = false;
  const end = (picked: Picked[] | null): void => {
    if (isOver) return;
    isOver = true;
    freeKeys();
    clearInterval(timer);
    cursor.remove();
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('scroll', place, true);
    for (const press of PRESSES) window.removeEventListener(press, onPress, true);
    for (const element of [target, name, ...chosen.map((c) => c.box), ...panes.values()]) element.remove();
    hint.remove();
    done(picked);
  };

  cursor.set('html, html * { cursor: crosshair !important; }');
  // A frame may come or grow.
  const timer = setInterval(place, 300);
  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('scroll', place, true);
  for (const press of PRESSES) window.addEventListener(press, onPress, true);
  place();
  say();
  return () => end(null);
}
