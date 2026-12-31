import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { wordsOf, type Message } from '@vibeness/sdk/window/internal';

/** As it is read, and not as it is written: without the signs of Markdown. */
const read = (message: Message) => wordsOf(message).replace(/[*_`~]/g, '').toLowerCase();
const FOUND = 'feed-find';
const CURRENT = 'feed-find-current';

/** Every place of the words in this element, also where they go over several pieces of text. */
function placesIn(element: Element, wanted: string): Range[] {
  const nodes: Array<{ node: Text; from: number }> = [];
  let text = '';
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, (node) => (node.parentElement?.closest('.feed-actions, button:not(.code-file)') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    nodes.push({ node, from: text.length });
    text += node.data;
  }
  const lower = text.toLowerCase();
  // Some letters have another length in lower case, and then no place would be right.
  if (lower.length !== text.length) return [];
  const pointAt = (at: number, isEnd: boolean) => {
    const found = nodes.findLast(({ from }) => (isEnd ? from < at : from <= at))!;
    return [found.node, at - found.from] as const;
  };
  const places: Range[] = [];
  for (let at = lower.indexOf(wanted); at !== -1; at = lower.indexOf(wanted, at + wanted.length)) {
    const range = document.createRange();
    range.setStart(...pointAt(at, false));
    range.setEnd(...pointAt(at + wanted.length, true));
    places.push(range);
  }
  return places;
}

interface FindProps {
  messages: Message[];
  viewport: RefObject<HTMLDivElement | null>;
  /** Draws the message if it is not there yet. */
  onShow(message: Message): void;
  /** Changes when more was drawn. */
  drawn: unknown;
  /** Asked for once more while it is open. */
  wish: number;
  onClose(): void;
}

/** Looks for words in the chat, from its end to its beginning. */
export function Find({ messages, viewport, onShow, drawn, wish, onClose }: FindProps) {
  const [query, setQuery] = useState('');
  const [back, setBack] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const wanted = query.trim().toLowerCase();
  const found = useMemo(() => (wanted ? messages.filter((m) => read(m).includes(wanted)) : []), [messages, wanted]);
  const at = found.length === 0 ? -1 : found.length - 1 - (((back % found.length) + found.length) % found.length);
  const current = found[at];
  const [before] = useState(() => document.activeElement);

  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, [wish]);
  useEffect(() => () => {
    CSS.highlights?.delete(FOUND);
    CSS.highlights?.delete(CURRENT);
    if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
  }, [before]);

  useEffect(() => current && onShow(current), [current?.id, back]);
  const shown = useRef('');
  useEffect(() => {
    const view = viewport.current;
    if (!view) return;
    const articles = wanted ? [...view.querySelectorAll<HTMLElement>('article[data-message]')] : [];
    const own = articles.find((a) => a.dataset.message === current?.id);
    const here = own ? placesIn(own, wanted) : [];
    if (typeof Highlight !== 'undefined' && CSS.highlights) {
      CSS.highlights.set(FOUND, new Highlight(...articles.filter((a) => a !== own).flatMap((a) => placesIn(a, wanted))));
      CSS.highlights.set(CURRENT, new Highlight(...here));
    }
    const place = `${wanted} ${current?.id} ${back}`;
    if (!own || shown.current === place) return;
    shown.current = place;
    const box = (here[0] ?? own).getBoundingClientRect();
    const { top, height } = view.getBoundingClientRect();
    if (box.top < top + 60 || box.top > top + height - 60) view.scrollTop += box.top - top - height / 3;
  }, [wanted, current, back, drawn, viewport]);

  const step = (by: number) => setBack(back + by);
  return (
    <div
      className="feed-find" role="search" aria-label="Find in this chat"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Escape') onClose();
        else if (e.key === 'Enter' && e.target === field.current) step(e.shiftKey ? -1 : 1);
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <input ref={field} aria-label="Find in this chat" placeholder="Find in this chat" spellCheck={false} value={query} onChange={(e) => { setQuery(e.target.value); setBack(0); }} />
      <span role="status">{wanted === '' ? '' : found.length === 0 ? 'Not found' : `${at + 1} of ${found.length}`}</span>
      <button type="button" className="code-button" aria-label="The message before" title="The message before (Enter)" disabled={found.length < 2} onClick={() => step(1)}><ChevronUp size={14} /></button>
      <button type="button" className="code-button" aria-label="The next message" title="The next message (Shift Enter)" disabled={found.length < 2} onClick={() => step(-1)}><ChevronDown size={14} /></button>
      <button type="button" className="code-button" aria-label="Close" title="Close (Esc)" onClick={onClose}><X size={14} /></button>
    </div>
  );
}
