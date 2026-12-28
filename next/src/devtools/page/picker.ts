import type { Picked } from '../messages.ts';
import { componentOf, describe } from './element.ts';
import { isMac, isOurs, make, makeHint, placeAt, takeKeys } from './layer.ts';

const MORE = isMac ? '⌘+Click' : 'Ctrl+Click';
/** A menu that opens with the press and not with the click must not open either. */
const PRESSES = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'dblclick', 'contextmenu'];

/** Lets the user choose elements of the page. Hands over what was chosen, or null. Returns how to end it. */
export function pick(done: (picked: Picked[] | null) => void): () => void {
  const root = document.documentElement;
  const cursor = root.style.cursor;
  const target = make('target');
  const name = make('name');
  target.hidden = name.hidden = true;
  const chosen: Array<{ element: Element; picked: Picked; box: HTMLElement }> = [];
  const hint = makeHint(() => end(null));

  const say = () => {
    if (chosen.length === 0) hint.show(`Pick element: Click to attach · ${MORE} for multi-select · Esc to cancel`);
    else hint.show(`${chosen.length} selected · ${MORE} to add more · Click / Enter to insert`, { text: `Insert (${chosen.length})`, run: finish });
  };
  const place = () => {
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

  const onMove = ({ target: element }: Event) => {
    if (isOurs(element)) return;
    const box = (element as Element).getBoundingClientRect();
    target.hidden = name.hidden = false;
    placeAt(target, box);
    const { tagName, id } = element as Element;
    const component = componentOf(element as Element);
    name.textContent = `${component ? `<${component}> ` : ''}${tagName.toLowerCase()}${id && `#${id}`} · ${Math.round(box.width)}×${Math.round(box.height)}`;
    name.style.left = `${Math.max(6, Math.min(box.left, innerWidth - name.offsetWidth - 6))}px`;
    name.style.top = `${Math.max(6, box.top - 24)}px`;
  };
  const onPress = (e: Event) => {
    if (isOurs(e.target)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const onClick = (e: MouseEvent) => {
    if (isOurs(e.target)) return;
    onPress(e);
    const element = e.target as Element;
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
    root.style.cursor = cursor;
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('scroll', place, true);
    for (const press of PRESSES) window.removeEventListener(press, onPress, true);
    for (const element of [target, name, ...chosen.map((c) => c.box)]) element.remove();
    hint.remove();
    done(picked);
  };

  root.style.cursor = 'crosshair';
  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('scroll', place, true);
  for (const press of PRESSES) window.addEventListener(press, onPress, true);
  say();
  return () => end(null);
}
