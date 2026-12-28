/** What the agent asks, in a frame that no script of the page can reach. See `openAsking`. No React. */
import { EMPTY, replay, type Chat } from '../base/chat.ts';

const { token } = (window as unknown as { __ASK__: { token: string } }).__ASK__;
const id = new URLSearchParams(location.search).get('chat') ?? '';
/** A click counts only on something the user has been able to see for a moment. */
const SEEN_MS = 500;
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
document.documentElement.dataset.mode = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
document.documentElement.style.height = document.body.style.height = 'auto';

function draw(): void {
  const now = JSON.stringify(chat.asks);
  if (now === shown) return;
  shown = now;
  watcher.disconnect();
  document.body.replaceChildren(
    // Each is small enough to be seen as a whole in a small panel: nobody could answer it otherwise.
    ...chat.asks.map((ask) => {
      const box = make('section', 'margin:0 0 8px;padding:8px 10px;border:1px solid var(--warning-border);border-radius:var(--radius-sm);background:var(--warning-bg)');
      box.append(make('b', 'display:block;max-height:60px;overflow:auto;font-weight:550;white-space:pre-wrap;overflow-wrap:anywhere', ask.title));
      if (ask.input !== undefined) {
        const input = typeof ask.input === 'string' ? ask.input : JSON.stringify(ask.input, null, 2);
        box.append(make('pre', 'margin:6px 0 0;max-height:100px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--font-size-xs)/var(--leading-xs) var(--font-mono)', input));
      }
      const row = make('div', 'display:flex;flex-wrap:wrap;gap:6px;margin-top:8px');
      for (const option of ask.options) {
        const button = make('button', '', option.name);
        button.className = `ds-btn ds-btn-sm ds-btn-${option.kind?.startsWith('allow') ? 'primary' : 'outline'}`;
        button.onclick = (e) => {
          if (e.isTrusted && Date.now() - (seen.get(box) ?? Infinity) > SEEN_MS) void answer(ask.rpc, option.id);
        };
        row.append(button);
      }
      box.append(row);
      return box;
    }),
  );
  parent.postMessage({ vibeness: { askHeight: chat.asks.length > 0 ? document.body.offsetHeight : 0 } }, '*');
  for (const box of document.body.children) watcher.observe(box);
}

// A page could show only the button, in an advert of its own. So the whole question has to be there, words and all. Where the
// browser can tell, being covered by something else counts as not seen.
const watcher = new IntersectionObserver(
  (entries) => {
    for (const entry of entries as Array<IntersectionObserverEntry & { isVisible?: boolean }>) {
      if (entry.intersectionRatio < 0.99 || entry.isVisible === false) seen.delete(entry.target);
      else if (!seen.has(entry.target)) seen.set(entry.target, Date.now());
    }
  },
  { threshold: [0, 0.5, 0.99, 1], ...({ trackVisibility: true, delay: 100 } as object) },
);

new EventSource(`/journal?chat=${encodeURIComponent(id)}&token=${token}`).onmessage = ({ data }) => {
  chat = replay(chat, JSON.parse(data));
  draw();
};
