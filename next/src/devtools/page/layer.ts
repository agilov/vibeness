import { STYLES } from './styles.ts';

/**
 * Everything that Vibeness puts on the page is in here: beside the body, so that a page that crashes takes nothing along, and
 * behind a shadow root, so that the styles of the one do not touch the other.
 */
const host = document.createElement('vibeness-devtools');
// Without a size: something that lies over a question of the agent makes its buttons dead, however transparent it is.
host.style.cssText = 'all: initial !important; position: fixed !important; top: 0 !important; left: 0 !important; width: 0 !important; height: 0 !important; z-index: 2147483647 !important; pointer-events: none !important;';
const layer = host.attachShadow({ mode: 'open' });

export function openLayer(): void {
  // Not a style element: the policy of the page may forbid it.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(STYLES);
  layer.adoptedStyleSheets = [sheet];
  document.documentElement.append(host);
  // A framework that owns the whole document clears away what it does not know.
  new MutationObserver(() => host.isConnected || document.documentElement.append(host)).observe(document.documentElement, { childList: true });
}

/** An element of our own. In the styles it is `.<kind>`. */
export function make<K extends keyof HTMLElementTagNameMap = 'div'>(kind: string, { tag = 'div' as K, text = '', at = layer as ParentNode }: { tag?: K; text?: string; at?: ParentNode | null } = {}): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = kind;
  element.textContent = text;
  at?.append(element);
  return element;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}
export function placeAt(element: HTMLElement, { left, top, width, height }: Box): void {
  Object.assign(element.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
}

/** Tools that others put on the page: they do not belong to it either. */
const TOOLS = '#vite-devtools-dock, [data-vite-devtools], #devframes-edge-panel, #devframes-anchor, vite-error-overlay';
export const isOurs = (node: unknown): boolean =>
  !(node instanceof Element) || node === host || node.tagName.startsWith('DEVFRAMES') || node.closest(TOOLS) !== null;
export const toolsIn = (element: Element): Element[] => [...element.querySelectorAll('*')].filter((e) => e === host || e.tagName.startsWith('DEVFRAMES') || e.matches(TOOLS));

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

/** The pill at the top of the page that says what to do. */
export function makeHint(cancel: () => void) {
  const hint = make('hint');
  const button = (kind: string, text: string, run: () => void) => {
    const made = make(kind, { tag: 'button', text, at: null });
    made.onclick = run;
    return made;
  };
  return {
    show: (text: string, done?: { text: string; run(): void }) =>
      hint.replaceChildren(make('hint-text', { tag: 'span', text, at: null }), ...(done ? [button('hint-done', done.text, done.run)] : []), button('hint-cancel', 'Esc', cancel)),
    remove: () => hint.remove(),
  };
}

/** Until the end that is returned, these keys are ours and the page does not get them. */
export function takeKeys(keys: Record<string, () => boolean | void>): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (!keys[e.key] || keys[e.key]!() === false) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener('keydown', onKey, true);
  return () => window.removeEventListener('keydown', onKey, true);
}
