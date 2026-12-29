/** What the agent asks, in a frame that no script of the page can reach. See `openAsking`. No React. */
import { askedOf, type Line } from '../base/asked.ts';
import { EMPTY, replay, type Chat } from '../base/chat.ts';

const { token } = (window as unknown as { __ASK__: { token: string } }).__ASK__;
const id = new URLSearchParams(location.search).get('chat') ?? '';
/** In a window of its own. A page can put a frame where nobody sees it, and a window it cannot. */
const isOwnWindow = window.parent === window;
/** Whether the browser can tell that something covers the question, or that it is invisible. Chromium does. */
const canTell = 'isVisible' in IntersectionObserverEntry.prototype;
/** A click counts only on something the user has been able to see for a moment. A window may open under a click that was meant for the page. */
const SEEN_MS = isOwnWindow ? 1_000 : 500;
let chat: Chat = EMPTY;
let shown = '';
/** Since when a question was to be seen as a whole. */
const seen = new WeakMap<Element, number>();

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, css: string, text = ''): HTMLElementTagNameMap[K] => {
  const element = document.createElement(tag);
  element.style.cssText = css;
  element.textContent = text;
  return element;
};

const answer = (rpc: string | number, option: string) =>
  fetch('/call', { method: 'POST', headers: { 'x-token': token }, body: JSON.stringify({ action: 'chats.answer', args: { chat: id, rpc, option } }) });

// As the panel around it.
const light = matchMedia('(prefers-color-scheme: light)');
const paint = () => void (document.documentElement.dataset.mode = light.matches ? 'light' : 'dark');
light.addEventListener('change', paint);
paint();
document.documentElement.style.height = document.body.style.height = 'auto';
if (isOwnWindow) document.body.style.padding = '12px';

/** What runs, or changes, has to be readable, in the few lines there are. */
function linesOf(ask: Chat['asks'][number]): Line[] {
  return askedOf(ask, chat.folder).flatMap((asked): Line[] => {
    if (asked.type !== 'change') return [{ text: asked.type === 'about' ? `description: ${asked.text}` : asked.text }];
    const count = (kind: string) => asked.lines.filter((l) => l.kind === kind).length;
    // Without colours, too, it has to be clear what comes and what goes.
    return [{ text: `${asked.path} +${count('add')} −${count('remove')}` }, ...asked.lines.map(({ kind, text }) => ({ kind, text: `${{ add: '+', remove: '-', place: '…' }[kind!] ?? ' '} ${text}` }))];
  });
}
const COLORS = { add: 'color:var(--success)', remove: 'color:var(--danger)', place: 'color:var(--text-muted)' };

function boxOf(ask: Chat['asks'][number]): HTMLElement {
  // It is small enough to be seen as a whole in a small panel: nobody could answer it otherwise.
  const box = make('section', 'margin:0 0 8px;padding:8px 10px;border:1px solid var(--warning-border);border-radius:var(--radius-sm);background:var(--warning-bg)');
  const lines = linesOf(ask);
  const words = lines.map((l) => l.text).join('\n');
  // Often the title is the beginning of what follows.
  const isRepeated = words.replace(/\s+/g, ' ').includes(ask.title.replace(/\s+/g, ' '));
  const long = 'overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere';
  const title = make('b', `display:block;font-weight:550;${isRepeated ? 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' : `max-height:60px;${long}`}`, ask.title);
  const text = words && make('pre', `margin:6px 0 0;max-height:${isOwnWindow ? '50vh' : '100px'};${long};font:var(--font-size-xs)/var(--leading-xs) var(--font-mono)`);
  if (text) text.append(...lines.map((l) => make('span', `display:block;${l.kind ? COLORS[l.kind] : ''}`, l.text || ' ')));
  const parts = [isRepeated ? null : title, text || null].filter((p) => p !== null);
  box.append(title, ...(text ? [text] : []));

  // What is cut off is not seen, and the end of a command matters as much as its beginning.
  const read = new Set<Element>();
  const isRead = () => parts.every((p) => read.has(p) || p.scrollHeight <= p.clientHeight + 1);
  const hint = make('small', 'display:block;margin-top:6px;color:var(--text-secondary)', 'Scroll to its end to allow it');
  const allows: HTMLButtonElement[] = [];
  const look = () => {
    for (const p of parts) if (p.scrollTop + p.clientHeight >= p.scrollHeight - 2) read.add(p);
    const may = isRead();
    hint.hidden = may || allows.length === 0;
    for (const button of allows) button.disabled = !may;
  };

  const row = make('div', 'display:flex;flex-wrap:wrap;gap:6px;margin-top:8px');
  const add = (name: string, isAllow: boolean, run: () => void) => {
    const button = make('button', '', name);
    button.className = `ds-btn ds-btn-sm ds-btn-${isAllow ? 'primary' : 'outline'}`;
    button.onclick = (e) => void (e.isTrusted && run());
    row.append(button);
    return button;
  };
  const isSeen = () => Date.now() - (seen.get(box) ?? Infinity) > SEEN_MS;
  for (const option of ask.options) {
    const isNo = option.kind?.startsWith('reject') ?? false;
    if (!isNo && !canTell && !isOwnWindow) continue;
    const button = add(option.name, !isNo && (option.kind?.startsWith('allow') ?? false), () => isSeen() && (isNo || isRead()) && void answer(ask.rpc, option.id));
    if (!isNo) allows.push(button);
  }
  // Here a page could have the user click on what they do not see, and nobody would notice.
  if (!canTell && !isOwnWindow) row.prepend(add('Open to answer…', true, () => void window.open(location.href, 'vibeness-ask', 'popup,width=480,height=420')));
  box.append(hint, row);
  for (const p of parts) p.addEventListener('scroll', look);
  sizes.observe(box);
  looks.set(box, look);
  return box;
}

const looks = new WeakMap<Element, () => void>();
/** The panel may be folded while a question comes, and then nothing has a size yet. */
const sizes = new ResizeObserver((changes) => {
  for (const { target } of changes) looks.get(target)?.();
  if (!isOwnWindow) parent.postMessage({ vibeness: { askHeight: chat.asks.length > 0 ? document.body.offsetHeight : 0 } }, '*');
});
sizes.observe(document.body);

function draw(): void {
  const now = JSON.stringify(chat.asks);
  if (now === shown) return;
  shown = now;
  watcher.disconnect();
  // There was one, and it has its answer.
  if (isOwnWindow && chat.asks.length === 0 && document.querySelector('section')) window.close();
  document.body.replaceChildren(...chat.asks.map(boxOf));
  for (const box of document.body.children) watcher.observe(box);
}

// A page could show only the button, in an advert of its own. So the whole question has to be there, words and all, and nothing
// over it.
const watcher = new IntersectionObserver(
  (entries) => {
    for (const entry of entries as Array<IntersectionObserverEntry & { isVisible?: boolean }>) {
      if (entry.intersectionRatio < 0.99 || (canTell && !isOwnWindow && entry.isVisible !== true)) seen.delete(entry.target);
      else if (!seen.has(entry.target)) seen.set(entry.target, Date.now());
    }
  },
  { threshold: [0, 0.5, 0.99, 1], ...({ trackVisibility: true, delay: 100 } as object) },
);

new EventSource(`/journal?chat=${encodeURIComponent(id)}&token=${token}`).onmessage = ({ data }) => {
  chat = replay(chat, JSON.parse(data));
  draw();
};
