/** What the agent asks, in a frame that no script of the page can reach. See `openAsking`. No React. */
import { EMPTY, replay, type Chat } from '../base/chat.ts';

const { token } = (window as unknown as { __ASK__: { token: string } }).__ASK__;
const id = new URLSearchParams(location.search).get('chat') ?? '';
/** A click counts only on something the user has been able to see for a moment. */
const SEEN_MS = 500;
let chat: Chat = EMPTY;
let shown = '';
let seenSince = 0;

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, css: string, text = ''): HTMLElementTagNameMap[K] => {
  const element = document.createElement(tag);
  element.style.cssText = css;
  element.textContent = text;
  return element;
};

const answer = (rpc: string | number, option: string) =>
  fetch('/call', { method: 'POST', headers: { 'x-token': token }, body: JSON.stringify({ action: 'chats.answer', args: { chat: id, rpc, option } }) });

document.documentElement.style.height = document.body.style.height = 'auto';

function draw(): void {
  const now = JSON.stringify(chat.asks);
  if (now === shown) return;
  shown = now;
  seenSince = 0;
  document.body.replaceChildren(
    ...chat.asks.map((ask) => {
      const box = make('section', 'margin:0 0 8px;padding:8px 10px;border:1px solid var(--warning-border);border-radius:var(--radius-sm);background:var(--warning-bg)');
      box.append(make('b', 'display:block;font-weight:550;overflow-wrap:anywhere', ask.title));
      if (ask.input !== undefined) {
        const input = typeof ask.input === 'string' ? ask.input : JSON.stringify(ask.input, null, 2);
        box.append(make('pre', 'margin:6px 0 0;max-height:120px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--font-size-xs)/var(--leading-xs) var(--font-mono)', input));
      }
      const row = make('div', 'display:flex;flex-wrap:wrap;gap:6px;margin-top:8px');
      for (const option of ask.options) {
        const button = make('button', '', option.name);
        button.className = `ds-btn ds-btn-sm ds-btn-${option.kind?.startsWith('allow') ? 'primary' : 'outline'}`;
        button.onclick = (e) => {
          if (e.isTrusted && seenSince > 0 && Date.now() - seenSince > SEEN_MS) void answer(ask.rpc, option.id);
        };
        row.append(button);
      }
      box.append(row);
      return box;
    }),
  );
  parent.postMessage({ vibeness: { askHeight: chat.asks.length > 0 ? document.body.offsetHeight : 0 } }, '*');
  if (document.body.firstElementChild) watcher.observe(document.body.lastElementChild!);
}

// Where the browser can tell, being covered by something else counts as not seen.
const watcher = new IntersectionObserver(
  (entries) => {
    const last = entries.at(-1)! as IntersectionObserverEntry & { isVisible?: boolean };
    const seen = last.isIntersecting && last.isVisible !== false;
    seenSince = seen ? seenSince || Date.now() : 0;
  },
  { threshold: [0, 0.99], ...({ trackVisibility: true, delay: 100 } as object) },
);

new EventSource(`/journal?chat=${encodeURIComponent(id)}&token=${token}`).onmessage = ({ data }) => {
  chat = replay(chat, JSON.parse(data));
  draw();
};
