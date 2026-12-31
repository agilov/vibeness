import { make, placeAt, sleep } from './layer.ts';

const ARROW = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><defs><linearGradient id="arrow" x1="0%" y1="0%" x2="100%" y2="100%"><stop stop-color="#41d1ff"/><stop offset="100%" stop-color="#5fa38e"/></linearGradient></defs><path d="M4 2L20 11.5L12.6 13.4L9.2 21L4 2Z" fill="url(#arrow)" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
const STAYS_MS = 2_200;

/** The cursor of the agent: the user sees where it is and what it does. */
export class Cursor {
  private readonly frame = make('agent-frame');
  private readonly ring = make('agent-ring');
  private readonly arrow = make('agent-cursor');
  private readonly doing: HTMLElement;
  private hovered: Element | null = null;
  private leaving: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.arrow.innerHTML = ARROW;
    this.doing = make('agent-doing', { tag: 'span', at: this.arrow });
    this.moveTo(Math.round(innerWidth / 2), Math.round(innerHeight / 2));
  }

  private moveTo(x: number, y: number, scale = 1): void {
    this.arrow.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
  }

  private show(isHere: boolean): void {
    for (const element of [this.frame, this.ring, this.arrow]) element.dataset.here = String(isHere);
  }

  /** Glides to the middle of an element. The page notices it like a mouse. */
  async goTo(target: Element, doing: string): Promise<{ x: number; y: number }> {
    clearTimeout(this.leaving);
    this.doing.textContent = doing;
    this.frame.dataset.here = 'true';
    await scrolled((behavior) => target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior }), () => target.getBoundingClientRect().top + target.getBoundingClientRect().left);
    const box = target.getBoundingClientRect();
    const [x, y] = [Math.round(box.left + box.width / 2), Math.round(box.top + box.height / 2)];
    this.show(true);
    this.moveTo(x, y);
    placeAt(this.ring, { left: box.left - 3, top: box.top - 3, width: box.width + 6, height: box.height + 6 });
    await sleep(170);
    this.hover(target, x, y);
    this.leaving = setTimeout(() => this.show(false), STAYS_MS);
    return { x, y };
  }

  private hover(target: Element, x: number, y: number): void {
    const before = this.hovered;
    if (before?.isConnected && before !== target) {
      mouse(before, ['pointerout', 'mouseout'], x, y);
      mouse(before, ['pointerleave', 'mouseleave'], x, y, false);
    }
    mouse(target, ['pointerover', 'mouseover'], x, y);
    mouse(target, ['pointerenter', 'mouseenter'], x, y, false);
    mouse(target, ['pointermove', 'mousemove'], x, y);
    this.hovered = target;
  }

  /** The whole press, as many menus open before the click. */
  press(target: HTMLElement, x: number, y: number): void {
    const ripple = make('agent-ripple');
    Object.assign(ripple.style, { left: `${x}px`, top: `${y}px` });
    setTimeout(() => ripple.remove(), 460);
    this.moveTo(x, y, 0.86);
    setTimeout(() => this.moveTo(x, y), 120);
    mouse(target, ['pointerdown', 'mousedown'], x, y);
    target.focus?.({ preventScroll: true });
    mouse(target, ['pointerup', 'mouseup'], x, y);
    if (target.click) target.click();
    else mouse(target, ['click'], x, y);
  }
}

function mouse(target: Element, names: string[], clientX: number, clientY: number, bubbles = true): void {
  for (const name of names) {
    const options = { bubbles, cancelable: bubbles, composed: true, clientX, clientY, view: window, button: 0, buttons: /down$/.test(name) ? 1 : 0 };
    target.dispatchEvent(name.startsWith('pointer') ? new PointerEvent(name, { ...options, pointerId: 1, pointerType: 'mouse', isPrimary: true }) : new MouseEvent(name, options));
  }
}

/**
 * Scrolls so that it can be seen, and is there in the end. A page that is busy has not begun to scroll when it seems to stand still already, and
 * in a tab in the background it never does.
 */
export async function scrolled(go: (behavior: ScrollBehavior) => void, where: () => number): Promise<void> {
  go('smooth');
  await standsStill(where);
  go('instant');
}

async function standsStill(where: () => number): Promise<void> {
  let before = where();
  for (let still = 0, i = 0; still < 3 && i < 30; i++) {
    await sleep(40);
    const now = where();
    still = now === before ? still + 1 : 0;
    before = now;
  }
}
