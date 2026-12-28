import { STYLES } from './styles.ts';

/**
 * Everything that Vibeness puts on the page is in here: beside the body, so that a page that crashes takes nothing along, and
 * behind a shadow root, so that the styles of the one do not touch the other.
 */
const host = document.createElement('vibeness-devtools');
// Without a size: something that lies over a question of the agent makes its buttons dead, however transparent it is.
host.style.cssText = 'all: initial !important; position: fixed !important; top: 0 !important; left: 0 !important; width: 0 !important; height: 0 !important; z-index: 2147483647 !important; pointer-events: none !important;';
const layer = host.attachShadow({ mode: 'open' });

/** What is listened to for good. `document.open` takes it all away, also from our own elements, so it is put back with the layer. */
const listeners: Array<() => void> = [];
export function hear<K extends keyof WindowEventMap>(name: K, on: (event: WindowEventMap[K]) => void, { capture = false, at = window as EventTarget } = {}): void {
  const add = () => at.addEventListener(name, on as (event: Event) => void, capture);
  listeners.push(add);
  add();
}

/** For the page itself, and yet nothing is written into it: a framework compares its elements with what the server has sent. */
export function pageStyles() {
  const sheet = new CSSStyleSheet();
  const others = () => document.adoptedStyleSheets.filter((s) => s !== sheet);
  return {
    set(css: string) {
      sheet.replaceSync(css);
      document.adoptedStyleSheets = [...others(), sheet];
    },
    isSet: () => document.adoptedStyleSheets.includes(sheet),
    remove: () => void (document.adoptedStyleSheets = others()),
  };
}

/** How much larger the page has made everything in it with `zoom`. */
export function zoomOf(element: Element): number {
  let zoom = 1;
  for (let at: Element | null = element; at; at = at.parentElement ?? ((at.getRootNode() as ShadowRoot).host || null)) zoom *= Number(getComputedStyle(at).zoom) || 1;
  return zoom;
}

/** Modal dialogs of the page, the last one on top. Everything outside of it is dead for the user. */
let modals: HTMLDialogElement[] = [];
export const openModal = (): HTMLDialogElement | null => (modals = modals.filter((m) => m.isConnected && m.matches(':modal'))).at(-1) ?? null;

interface Owner {
  /** It may be somewhere else now. */
  onMoved(): void;
  /** A modal dialog is open, and we cannot get into it. */
  onBlocked(isBlocked: boolean): void;
}

/** What happens to our elements is none of the business of the page: a menu would close, because somebody has clicked elsewhere. */
const EVENTS = ['pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'mousemove', 'click', 'dblclick', 'contextmenu', 'touchstart', 'touchend', 'keydown', 'keyup', 'focusin', 'focusout'] as const;

export function openLayer({ onMoved, onBlocked }: Owner): void {
  // Not a style element: the policy of the page may forbid it.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(STYLES);
  layer.adoptedStyleSheets = [sheet];
  for (const name of EVENTS) hear(name, (e) => e.stopPropagation(), { at: host });

  /** Moving it without this would load the frame again. */
  const canMove = 'moveBefore' in host;
  const place = () => {
    const root = document.documentElement;
    if (!root) return;
    const modal = openModal();
    const to = modal && canMove ? modal : root;
    const isElsewhere = host.parentNode !== to;
    if (isElsewhere) {
      if (host.isConnected && canMove) (to as unknown as { moveBefore(node: Node, before: null): void }).moveBefore(host, null);
      else to.append(host);
      // The dialog may cut off or move what is in it. Up here it cannot.
      host.popover = null;
      if (to !== root) {
        host.popover = 'manual';
        host.showPopover();
      }
    }
    host.style.setProperty('zoom', String(1 / zoomOf(to)), 'important');
    onBlocked(modal !== null && !canMove);
    if (isElsewhere) onMoved();
  };

  // Its attribute changes too late, and in somebody's shadow root nobody would hear of it.
  const { showModal } = HTMLDialogElement.prototype;
  HTMLDialogElement.prototype.showModal = function () {
    showModal.call(this);
    opened(this);
  };
  const opened = (dialog: HTMLDialogElement) => {
    modals = [...modals.filter((m) => m !== dialog), dialog];
    place();
    // It may also be taken out of the page without a word.
    const timer = setInterval(() => {
      if (dialog.isConnected && dialog.matches(':modal')) return;
      clearInterval(timer);
      place();
    }, 100);
    dialog.addEventListener('close', place, { once: true });
  };

  const watcher = new MutationObserver(() => {
    const { documentElement: root } = document;
    if (!root) return;
    watch();
    if (!host.isConnected) for (const add of listeners) add();
    place();
  });
  /** The page may bring another root, or write itself anew. */
  const watch = () => {
    watcher.disconnect();
    watcher.observe(document, { childList: true });
    watcher.observe(document.documentElement, { childList: true, attributeFilter: ['style', 'class'] });
  };
  watch();
  place();
  document.querySelectorAll<HTMLDialogElement>('dialog:modal').forEach(opened);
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

/**
 * Until the end that is returned, these keys are ours and the page does not get them. It may listen before us and swallow them
 * all, so the keyboard is in an empty frame in the meantime.
 */
export function takeKeys(keys: Record<string, () => boolean | void>): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (!keys[e.key] || keys[e.key]!() === false) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const frame = make('keys', { tag: 'iframe' });
  frame.tabIndex = -1;
  const listen = () => frame.contentWindow?.addEventListener('keydown', onKey);
  // Some browsers put another document into it a moment later.
  frame.addEventListener('load', listen);
  listen();
  frame.contentWindow?.focus();
  window.addEventListener('keydown', onKey, true);
  return () => {
    window.removeEventListener('keydown', onKey, true);
    frame.remove();
  };
}
