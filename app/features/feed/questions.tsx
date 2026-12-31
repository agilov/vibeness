import { useEffect, useRef, useState, type RefObject } from 'react';
import { wordsOf, type Message } from '@vibeness/sdk/window/internal';

/** With fewer, scrolling is quicker. */
const LEAST = 3;
/** So many strokes fit beside the chat. */
const MOST_STROKES = 24;

/** What the user has asked, beside a long chat: one click goes there. */
export function Questions({ messages, viewport, onShow }: { messages: Message[]; viewport: RefObject<HTMLDivElement | null>; onShow(message: Message): void }) {
  const asked = messages.filter((m) => m.role === 'user');
  const [current, setCurrent] = useState<string | null>(null);
  const [isOpen, setOpen] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const count = asked.length;
  useEffect(() => {
    const view = viewport.current;
    if (!view || count < LEAST) return;
    let frame = 0;
    const look = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const edge = view.getBoundingClientRect().top + 80;
        const own = [...view.querySelectorAll<HTMLElement>('article[data-role=user][data-message]')];
        setCurrent((own.findLast((a) => a.getBoundingClientRect().top <= edge) ?? own[0])?.dataset.message ?? null);
      });
    };
    look();
    view.addEventListener('scroll', look, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      view.removeEventListener('scroll', look);
    };
  }, [viewport, count]);
  useEffect(() => {
    if (isOpen) list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }, [isOpen]);
  if (count < LEAST) return null;
  const at = Math.max(0, asked.findIndex((m) => m.id === current));
  // Of very many, those around the one that is being read.
  const from = Math.max(0, Math.min(at - MOST_STROKES / 2, count - MOST_STROKES));
  return (
    <nav
      className="feed-questions" aria-label="Your messages" data-open={isOpen}
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)} onBlur={(e) => e.currentTarget.contains(e.relatedTarget) || setOpen(false)}
    >
      <button type="button" className="feed-strokes" aria-label="Your messages" aria-expanded={isOpen}>
        {asked.slice(from, from + MOST_STROKES).map((m) => <span key={m.id} data-current={m.id === current} />)}
      </button>
      {isOpen && (
        <div ref={list} className="feed-questions-list">
          {asked.map((m) => <button key={m.id} type="button" aria-current={m.id === current || undefined} onClick={() => onShow(m)}>{wordsOf(m).replace(/\s+/g, ' ').trim().slice(0, 160) || 'Message'}</button>)}
        </div>
      )}
    </nav>
  );
}
