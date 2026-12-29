import type { Frame, Page } from 'playwright';

export interface Seen {
  text: string;
  /** Of the numbers in the text, what is there. */
  things: Array<{ label: string; tag: string; inAsk: boolean; inTerminal: boolean; frame: Frame }>;
}
type Thing = Omit<Seen['things'][number], 'frame'>;

/**
 * What a person would see, as text: only what is on the screen and not covered. Things that can be pressed have a number, which is
 * put on them for the hands. A button with nothing but an icon is told as that, or nobody would notice that it cannot be understood.
 */
export async function look(page: Page): Promise<Seen> {
  const seen: Seen = { text: '', things: [] };
  for (const frame of page.frames()) {
    const box = frame === page.mainFrame() ? { width: 1e4, height: 1e4 } : await (await frame.frameElement().catch(() => null))?.boundingBox();
    if (!box || box.width < 40 || box.height < 20) continue;
    const { text, things } = await lookInto(frame, seen.things.length).catch(() => ({ text: '', things: [] as Thing[] }));
    if (text) seen.text += `${seen.text ? '\n\n=== In a frame on top of that:\n' : ''}${text}`;
    seen.things.push(...things.map((thing) => ({ ...thing, frame })));
  }
  return seen;
}

function lookInto(frame: Frame, first: number): Promise<{ text: string; things: Thing[] }> {
  return frame.evaluate((first) => {
    for (const old of document.querySelectorAll('[data-eye]')) old.removeAttribute('data-eye');
    const things: Thing[] = [];
    const lines: string[] = [];
    let words = '';
    const [W, H] = [innerWidth, innerHeight];
    const flush = () => {
      const text = words.replace(/\s+/g, ' ').trim();
      if (text) lines.push(text.length > 700 ? `${text.slice(0, 500)} […${text.length - 600} more characters…] ${text.slice(-100)}` : text);
      words = '';
    };
    const PRESSED = 'button, a[href], input, textarea, select, summary, [contenteditable=true], [role=button], [role=switch], [role=checkbox], [role=radio], [role=tab], [role=option], [role=treeitem], [role=combobox], [role=slider], [role^=menuitem]';
    const isThere = (e: Element) => {
      const box = e.getBoundingClientRect();
      if (box.width < 1 || box.height < 1 || box.bottom < 1 || box.right < 1 || box.top > H - 1 || box.left > W - 1) return false;
      const style = getComputedStyle(e);
      return style.visibility !== 'hidden' && Number(style.opacity) > 0.05;
    };
    /** Whether a click would reach it. */
    const isOnTop = (e: Element) => {
      const box = e.getBoundingClientRect();
      const [x, y] = [Math.min(W - 1, Math.max(0, (Math.max(0, box.left) + Math.min(W, box.right)) / 2)), Math.min(H - 1, Math.max(0, (Math.max(0, box.top) + Math.min(H, box.bottom)) / 2))];
      const hit = document.elementFromPoint(x, y);
      return !hit || e.contains(hit) || hit.contains(e);
    };
    const walk = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent ?? '';
        if (!text.trim()) return void (words += ' ');
        const range = document.createRange();
        range.selectNodeContents(node);
        const box = range.getBoundingClientRect();
        if (box.bottom < 1 || box.top > H - 1 || box.right < 1 || box.left > W - 1) return;
        const of = node.parentElement!;
        words += text + (of.scrollWidth > of.clientWidth + 1 && getComputedStyle(of).textOverflow === 'ellipsis' ? ' (cut off)' : '');
        return;
      }
      if (!(node instanceof Element) || node.getAttribute('aria-hidden') === 'true' && !node.querySelector(PRESSED)) return;
      if (node instanceof SVGElement || ['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(node.tagName) || !(isThere(node) || getComputedStyle(node).display === 'contents')) return;
      if (node.matches(PRESSED)) {
        flush();
        if (!isOnTop(node)) return;
        const field = node.matches('input, textarea, [contenteditable=true]');
        const shown = (node as HTMLElement).innerText?.replace(/\s+/g, ' ').trim() ?? '';
        const hidden = node.getAttribute('aria-label') ?? node.getAttribute('title') ?? '';
        const kind = node.getAttribute('role') ?? (node.matches('input') ? (node as HTMLInputElement).type : node.tagName === 'A' ? 'link' : node.tagName === 'SUMMARY' ? 'foldable' : field ? 'field' : 'button');
        const value = field ? ((node as HTMLInputElement).value ?? shown) : '';
        const label = field
          ? `${hidden || node.getAttribute('placeholder') || (node as HTMLInputElement).labels?.[0]?.innerText || 'field'}, ${value ? `has “${value.slice(0, 300)}”` : `empty${node.getAttribute('placeholder') || node.getAttribute('data-placeholder') ? `, says “${node.getAttribute('placeholder') ?? node.getAttribute('data-placeholder')}”` : ''}`}`
          : shown ? `“${shown.slice(0, 160)}”` : `only an icon${hidden ? ` (its tooltip: ${hidden})` : ', without any name'}`;
        const states = [
          document.activeElement === node && 'has the keyboard', (node as HTMLButtonElement).disabled && 'greyed out', node.getAttribute('aria-expanded') === 'true' && 'open', (node.getAttribute('aria-checked') === 'true' || (node as HTMLInputElement).checked) && 'on',
          node.getAttribute('aria-checked') === 'false' && 'off', (node.getAttribute('aria-selected') === 'true' || node.getAttribute('aria-pressed') === 'true' || node.getAttribute('aria-current')) && 'chosen',
        ].filter(Boolean);
        node.setAttribute('data-eye', String(first + things.length));
        lines.push(`[${first + things.length}] ${kind} ${label}${states.length ? ` (${states.join(', ')})` : ''}`);
        things.push({ label: shown || hidden || label, tag: kind, inAsk: node.closest('.dt-perm-card') !== null || '__ASK__' in window, inTerminal: node.closest('.term, .xterm') !== null });
        // A row may have buttons of its own.
        if (!field) for (const inner of node.querySelectorAll(PRESSED)) walk(inner);
        return;
      }
      if (node.matches('.xterm')) {
        flush();
        lines.push(`terminal: ${(node.querySelector('.xterm-rows') as HTMLElement | null)?.innerText.replace(/\n\s*\n+/g, '\n').slice(-900) ?? ''}`);
        node.querySelector('textarea')?.setAttribute('data-eye', String(first + things.length));
        lines.push(`[${first + things.length}] the terminal, to type into${node.contains(document.activeElement) ? ' (has the keyboard)' : ''}`);
        things.push({ label: 'terminal', tag: 'terminal', inAsk: false, inTerminal: true });
        return;
      }
      const isBlock = !['inline', 'contents'].includes(getComputedStyle(node).display);
      if (isBlock) flush();
      const heading = /^H[1-4]$/.test(node.tagName);
      if (heading) words += '# ';
      const role = node.getAttribute('role');
      if (role && ['dialog', 'alertdialog', 'alert', 'menu', 'status', 'listbox'].includes(role)) lines.push(`--- ${role} ${node.getAttribute('aria-label') ?? ''}`);
      const image = node instanceof HTMLImageElement ? `(picture ${node.alt}) ` : '';
      words += image;
      for (const child of node.childNodes) walk(child);
      if (isBlock) flush();
      const style = getComputedStyle(node);
      if (/(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 4) {
        const [above, below] = [Math.round(node.scrollTop), Math.round(node.scrollHeight - node.clientHeight - node.scrollTop)];
        node.setAttribute('data-eye', String(first + things.length));
        lines.push(`[${first + things.length}] this area scrolls: ${above} above, ${below} below`);
        things.push({ label: 'area', tag: 'scroll', inAsk: false, inTerminal: false });
      }
    };
    walk(document.body);
    flush();
    return { text: lines.filter((l, i) => l !== lines[i - 1]).join('\n'), things };
  }, first);
}

/** Nothing has changed for a moment. */
export async function settled(page: Page, most = 2_500): Promise<void> {
  await page.waitForTimeout(120);
  await page
    .evaluate(
      (ms) =>
        new Promise<void>((done) => {
          let timer = setTimeout(end, 250);
          const watcher = new MutationObserver(() => {
            clearTimeout(timer);
            timer = setTimeout(end, 250);
          });
          const latest = setTimeout(end, ms);
          function end() {
            watcher.disconnect();
            clearTimeout(latest);
            clearTimeout(timer);
            done();
          }
          watcher.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true, attributeFilter: ['class', 'style', 'hidden', 'aria-expanded', 'data-state'] });
        }),
      most,
    )
    .catch(() => {});
}
