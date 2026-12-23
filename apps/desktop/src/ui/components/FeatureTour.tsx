import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@vibeness/ui/primitives';

export interface TourStop {
  /** CSS selector of the element to light up; the stop is left out when nothing matches. */
  target: string;
  title: string;
  body: string;
}

export const FEATURE_TOUR: TourStop[] = [
  {
    target: '.vn-sidebar',
    title: 'Your chats',
    body: 'Every chat lives here, grouped by project folder. Bring over sessions from the terminal in Customize → Import Sessions.',
  },
  {
    target: '.vn-topbar-new-btn',
    title: 'New chat',
    body: 'Start a fresh session whenever you switch to another task. Older chats keep their history and agent.',
  },
  {
    target: '.dt-composer-box',
    title: 'Tell the agent what to do',
    body: 'Describe the task in plain words. Type / for commands, + to attach files or a folder, or dictate with the mic.',
  },
  {
    target: '.dt-footer-right',
    title: 'Agent and model',
    body: 'Switch between Claude Code, Codex and Antigravity, pick the model and how much the agent may do without asking.',
  },
  {
    target: '.dt-footer-left',
    title: 'Project folder',
    body: 'The agent works in this folder. Switch to another project here, or to a remote machine you have paired.',
  },
  {
    target: '[aria-label="Toggle terminal"]',
    title: 'Built-in terminal',
    body: 'A real terminal next to the chat, already in your project folder. Open it from here in any chat, or press Ctrl+` anywhere.',
  },
  {
    target: '.vn-sidebar-footer',
    title: 'Tools and Customize',
    body: 'Tools are small panels the agent builds for your project. Customize reshapes Vibeness itself: design, hosts, agents.',
  },
];

const PAD = 6;
const CARD_W = 320;
const GAP = 14;

type Rect = { top: number; left: number; width: number; height: number };

function findVisible(selector: string): Element | null {
  for (const el of document.querySelectorAll(selector)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

function placeCard(r: Rect, cardH: number): { top: number; left: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clampX = (x: number) => Math.min(Math.max(12, x), vw - CARD_W - 12);
  const clampY = (y: number) => Math.min(Math.max(12, y), vh - cardH - 12);
  // Prefer the side with the most room: right, below, above, left.
  if (r.left + r.width + GAP + CARD_W < vw - 12 && r.height < vh * 0.9) {
    return { left: r.left + r.width + GAP, top: clampY(r.top + r.height / 2 - cardH / 2) };
  }
  if (r.top + r.height + GAP + cardH < vh - 12) {
    return { left: clampX(r.left + r.width / 2 - CARD_W / 2), top: r.top + r.height + GAP };
  }
  if (r.top - GAP - cardH > 12) {
    return { left: clampX(r.left + r.width / 2 - CARD_W / 2), top: r.top - GAP - cardH };
  }
  if (r.left - GAP - CARD_W > 12) {
    return { left: r.left - GAP - CARD_W, top: clampY(r.top + r.height / 2 - cardH / 2) };
  }
  return { left: clampX(vw / 2 - CARD_W / 2), top: clampY(vh / 2 - cardH / 2) };
}

export function FeatureTour({ stops = FEATURE_TOUR, onClose }: { stops?: TourStop[]; onClose: () => void }) {
  // Only the stops that are on screen right now, so the counter never lies.
  // Looked up after the commit: some controls appear together with the tour.
  const [available, setAvailable] = useState<TourStop[] | null>(null);
  useLayoutEffect(() => setAvailable(stops.filter((s) => findVisible(s.target))), [stops]);
  const total = available?.length ?? 0;
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardH, setCardH] = useState(180);
  const stop = available?.[index];
  const last = index === total - 1;

  const measure = useCallback(() => {
    const el = stop ? findVisible(stop.target) : null;
    if (!el) return setRect(null);
    const r = el.getBoundingClientRect();
    setRect({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 });
  }, [stop]);

  useLayoutEffect(measure, [measure]);
  useEffect(() => {
    window.addEventListener('resize', measure);
    const timer = setInterval(measure, 400);
    return () => {
      window.removeEventListener('resize', measure);
      clearInterval(timer);
    };
  }, [measure]);

  const next = useCallback(() => (last ? onClose() : setIndex((i) => i + 1)), [last, onClose]);
  const prev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' || e.key === 'Enter') next();
      else if (e.key === 'ArrowLeft') prev();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [next, prev, onClose]);

  useEffect(() => {
    if (available?.length === 0) onClose();
  }, [available, onClose]);
  if (!available || !stop || !rect) return null;

  const card = placeCard(rect, cardH);

  return createPortal(
    <div className="vn-tour" role="dialog" aria-modal="true" aria-labelledby="vn-tour-title">
      {/* Catches clicks so the highlighted controls stay a picture during the tour. */}
      <div className="vn-tour-blocker" />
      <div className="vn-tour-spot" style={rect} />
      <div
        className="vn-tour-card"
        style={{ ...card, width: CARD_W }}
        ref={(el) => {
          if (el && Math.abs(el.offsetHeight - cardH) > 1) setCardH(el.offsetHeight);
        }}
        key={index}
      >
        <div className="vn-tour-count">
          {index + 1} of {total}
        </div>
        <h2 id="vn-tour-title">{stop.title}</h2>
        <p>{stop.body}</p>
        <div className="vn-tour-progress" aria-hidden="true">
          {available.map((s, i) => (
            <span key={s.target} data-on={i <= index} />
          ))}
        </div>
        <div className="vn-tour-actions">
          <button type="button" className="vn-tour-skip" onClick={onClose}>
            {last ? 'Close' : 'Skip tour'}
          </button>
          <span className="vn-tour-nav">
            {index > 0 && (
              <Button variant="ghost" size="sm" onClick={prev}>
                Back
              </Button>
            )}
            <Button variant="primary" size="sm" onClick={next} autoFocus>
              {last ? 'Finish' : 'Next'}
            </Button>
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
