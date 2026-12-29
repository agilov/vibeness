import { errorsSince, logs, type Logged } from './console.ts';
import { Cursor, standsStill } from './cursor.ts';
import { componentOf, everywhere, filesOf, htmlOf, INTO, oneLine, selectorOf, stacksOf, textOf } from './element.ts';
import { isOurs, openModal, sleep } from './layer.ts';
import { take } from './picture.ts';

type Args = Record<string, unknown>;
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const number = (value: unknown, otherwise: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : otherwise);
const shown = ({ level, text, at }: Logged) => ({ level, text, at: new Date(at).toISOString() });
/** What the user can use. A dialog may be anywhere beside the root of the application. */
const main = (): HTMLElement => openModal() ?? document.body;

const CLICKABLE = 'button, a, [role="button"], [role^="menuitem"], [role="tab"], [role="option"], [role="checkbox"], [role="switch"], summary, label, input[type="submit"], input[type="button"]';
const FIELDS = `${CLICKABLE}, input, textarea, select, [contenteditable="true"]`;

function bySelector(selector: string): HTMLElement {
  let found: HTMLElement | null = null;
  let root: Document | ShadowRoot | null | undefined = document;
  for (const part of selector.split(INTO)) {
    found = root?.querySelector<HTMLElement>(part) ?? null;
    root = found?.shadowRoot;
  }
  if (!found || isOurs(found)) throw new Error(`There is no element for the selector ${selector}`);
  return found;
}

/** By its selector, or by words in it. Of several that have them, the one with the least around them. */
function find({ selector, text: words }: Args, among: string): HTMLElement {
  const wanted = text(selector);
  const needle = text(words)?.toLowerCase();
  if (wanted) {
    try {
      return bySelector(wanted);
    } catch (error) {
      // The words may still tell which one was meant.
      if (!needle) throw error;
    }
  }
  if (!needle) throw new Error('Say which element: `selector` or `text`');
  const found = [...everywhere(main(), among)]
    .filter((e) => !isOurs(e) && e.getClientRects().length > 0)
    .map((element) => ({ element, said: (element.innerText || element.getAttribute('aria-label') || (element as HTMLInputElement).value || '').trim().toLowerCase() }))
    .filter(({ said }) => typeof said === 'string' && said.includes(needle))
    .sort((a, b) => a.said.length - b.said.length)[0];
  if (!found) throw new Error(`There is no element to be seen with the text ${JSON.stringify(words)}`);
  return found.element;
}

let cursor: Cursor | null = null;

const TOOLS: Record<string, (args: Args) => unknown> = {
  get_state() {
    const elements = [...everywhere(main(), FIELDS)].filter((e) => !isOurs(e) && e.getClientRects().length > 0);
    return {
      url: location.href,
      title: document.title,
      ...(openModal() && { dialog: 'A modal dialog is open. Only what is in it can be used.' }),
      viewport: { width: innerWidth, height: innerHeight },
      scroll: { y: Math.round(scrollY), height: document.documentElement.scrollHeight },
      text: textOf(main(), 1_500),
      elements: elements.slice(0, 40).map((e) => {
        const { left, top, width, height } = e.getBoundingClientRect();
        // A password that the user has typed is none of the agent's business.
        const value = (e as HTMLInputElement).type === 'password' ? '' : (e as HTMLInputElement).value;
        return {
          tag: e.tagName.toLowerCase(),
          selector: selectorOf(e),
          component: componentOf(e),
          text: oneLine(e.innerText || String(value ?? '') || e.getAttribute('aria-label') || e.getAttribute('placeholder') || '', 80),
          box: { x: Math.round(left), y: Math.round(top), width: Math.round(width), height: Math.round(height) },
        };
      }),
      moreElements: Math.max(0, elements.length - 40) || undefined,
      consoleErrors: logs('error').length,
    };
  },

  get_console_logs({ level, limit }) {
    const all = logs(text(level) ?? 'all');
    return { count: all.length, logs: all.slice(-Math.max(1, number(limit, 50))).map(shown) };
  },

  /** What the core asks after it has waited for the files. */
  async get_update({ since }) {
    // Modules that have just been replaced are drawn in the next moments.
    await sleep(350);
    const overlay = document.querySelector('vite-error-overlay');
    const from = number(since, 0);
    const errors = errorsSince(from);
    return {
      ok: !overlay && errors.length === 0,
      url: location.href,
      loadedAgain: performance.timeOrigin >= from,
      buildError: overlay ? oneLine(overlay.shadowRoot?.querySelector('.message')?.textContent ?? '', 1_500) || 'Vite shows an error' : undefined,
      newConsoleErrors: errors.map(shown),
    };
  },

  get_dom({ selector, max_length }) {
    const wanted = text(selector);
    const element = wanted ? bySelector(wanted) : main();
    const { left, top, width, height } = element.getBoundingClientRect();
    return {
      selector: wanted ?? selectorOf(element),
      component: componentOf(element),
      box: { x: Math.round(left), y: Math.round(top), width: Math.round(width), height: Math.round(height) },
      html: htmlOf(element, Math.min(50_000, Math.max(1, number(max_length, 8_000)))),
      stacks: stacksOf(element),
      files: filesOf(element),
    };
  },

  async hover(args) {
    const target = find(args, 'button, a, [role], article, section, div, h1, h2, h3, h4, p, span, li, td, label, img');
    const position = await (cursor ??= new Cursor()).goTo(target, 'Hovering');
    return { hovered: selectorOf(target), text: textOf(target, 120), position };
  },

  async click(args) {
    const target = find(args, CLICKABLE);
    if (target.matches(':disabled')) throw new Error(`${selectorOf(target)} is disabled`);
    const words = textOf(target, 120);
    const clicked = selectorOf(target);
    const { x, y } = await (cursor ??= new Cursor()).goTo(target, words ? `Clicking ${words.slice(0, 18)}` : 'Clicking');
    const before = Date.now();
    cursor.press(target, x, y);
    await sleep(60);
    return { clicked, text: words, url: location.href, newConsoleErrors: errorsSince(before).map(shown) };
  },

  async type({ selector, value }) {
    const target = bySelector(text(selector) ?? '');
    const { x, y } = await (cursor ??= new Cursor()).goTo(target, 'Typing');
    cursor.press(target, x, y);
    const said = String(value ?? '');
    if (target.isContentEditable) target.textContent = said;
    else if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
      // React listens at the element itself, and would not notice.
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value')!.set!.call(target, said);
    } else throw new Error(`${selectorOf(target)} is not a field to write in`);
    target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: said }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
    return { typedInto: selectorOf(target), value: (target as HTMLInputElement).value ?? target.textContent };
  },

  async scroll({ direction, amount, selector, scroll_to }) {
    const behavior = 'smooth';
    const goal = text(scroll_to);
    if (goal) {
      const target = bySelector(goal);
      target.scrollIntoView({ behavior, block: 'center' });
      await standsStill(() => target.getBoundingClientRect().top);
    }
    const wanted = text(selector);
    const container = wanted ? bySelector(wanted) : (document.scrollingElement as HTMLElement);
    if (!goal) {
      const step = number(amount, Math.round(container.clientHeight * 0.75));
      if (direction === 'top') container.scrollTo({ top: 0, behavior });
      else if (direction === 'bottom') container.scrollTo({ top: container.scrollHeight, behavior });
      else container.scrollBy({ top: direction === 'up' ? -step : step, behavior });
      await standsStill(() => container.scrollTop);
    }
    const { scrollTop, scrollHeight, clientHeight } = container;
    return { y: Math.round(scrollTop), height: scrollHeight, visible: clientHeight, atBottom: scrollTop + clientHeight >= scrollHeight - 2 };
  },

  async screenshot({ selector, full, room }) {
    const wanted = text(selector);
    if (wanted) return { ...(await take(bySelector(wanted).getBoundingClientRect(), 'image/png', 1_600)), url: location.href };
    if (full !== true) return { ...(await take(room as DOMRect, 'image/png', 1_600)), url: location.href };
    const { left, top } = document.documentElement.getBoundingClientRect();
    return { ...(await take({ left, top, width: innerWidth, height: document.documentElement.scrollHeight }, 'image/png', 4_000)), url: location.href };
  },
};

export async function runTool(tool: string, args: Args): Promise<unknown> {
  if (!Object.hasOwn(TOOLS, tool)) throw new Error(`This page knows no tool ${tool}`);
  return TOOLS[tool]!(args);
}
