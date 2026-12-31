import { Markdown, piecesOf } from '@vibeness/markdown';
import { Button } from '@vibeness/ui';
import { ListChecks, MessageSquarePlus, Pencil, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLive, type PlanToReview, type WindowApi } from '@vibeness/sdk/window/internal';

interface Comment {
  /** The piece of the plan, by its number, and what of it is meant. */
  piece: number;
  quote: string;
  text: string;
}
interface Kept {
  /** Of the plan that is on screen: another one has other pieces. */
  plan: string;
  comments: Comment[];
  /** The pieces of the plan that was commented on last, to show what is new in the next. */
  before: string[];
}
const NONE: Kept = { plan: '', comments: [], before: [] };
const MOST_QUOTED = 300;
const MOST_CHATS = 20;

const isFence = (piece: string) => /^\s*(```|~~~)/.test(piece);
/** Notes and addresses that stand elsewhere are not drawn at all, so such a piece is shown as it was written. */
const HIDES = /^\s*\[[^\]]+\]:|<!--|\]\[/m;
/** Whoever allows a plan sees where its links lead. */
const withAddresses = (piece: string) =>
  piece.replace(/(`+)[\s\S]*?\1|\[([^\]]+)\]\(([^)\s]+)[^)]*\)/g, (whole, ticks: string | undefined, name: string, address: string) => {
    if (ticks) return whole;
    const place = address.replace(/^file:\/\//, '');
    return place === name || place.endsWith(`/${name.replaceAll('`', '')}`) ? whole : `${whole} (\`${place}\`)`;
  });

/** As the agent gets them. */
export const commentsText = (comments: Comment[]): string =>
  `My comments on the plan:\n\n${comments.map(({ quote, text }) => `${quote.split('\n').map((line) => `> ${line}`).join('\n')}\n\n${text}`).join('\n\n')}\n\nChange the plan accordingly, and show it to me again before you begin.`;

function Field({ initial, onSave, onClose }: { initial: string; onSave(text: string): void; onClose(): void }) {
  const [text, setText] = useState(initial);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.setSelectionRange(initial.length, initial.length);
  }, [initial]);
  const save = () => (text.trim() ? onSave(text.trim()) : onClose());
  return (
    <div className="feed-plan-field">
      <textarea
        ref={field} rows={2} aria-label="Comment" placeholder="What should be different here?" value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            save();
          } else if (e.key === 'Escape') {
            // It would stop the agent.
            e.preventDefault();
            e.stopPropagation();
            onClose();
          }
        }}
      />
      <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
      <Button size="sm" variant="outline" disabled={!text.trim()} onClick={save}>Comment</Button>
    </div>
  );
}

export function planReview(v: WindowApi) {
  const kept = v.kept<Record<string, Kept>>('plan-comments', {}, { own: true });
  const keep = (chat: string, next: Kept) => {
    const others = Object.entries(kept.get()).filter(([id]) => id !== chat).slice(1 - MOST_CHATS);
    kept.set({ ...Object.fromEntries(others), [chat]: next });
  };

  return function PlanReview({ chat, text, title, answers, onComments, children }: PlanToReview & { children?: ReactNode }) {
    const own = useLive(kept)[chat] ?? NONE;
    const comments = own.plan === text ? own.comments : [];
    const pieces = useMemo(() => piecesOf(text), [text]);
    const known = useMemo(() => new Set(own.before), [own.before]);
    const [open, setOpen] = useState<{ piece: number; quote: string; at: number | null } | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const set = (next: Comment[]) => keep(chat, { ...own, plan: text, comments: next });
    // The one before is what the user has read, so everything else in this one is new.
    const isNew = (piece: string) => own.before.length > 0 && !known.has(piece);
    const changed = pieces.filter(isNew).length;

    const begin = (piece: number, element: HTMLElement | null) => {
      const selection = getSelection();
      const isInside = selection && !selection.isCollapsed && element?.contains(selection.anchorNode) && element.contains(selection.focusNode);
      const quote = (isInside ? selection.toString() : pieces[piece]!).trim();
      setOpen({ piece, quote: quote.length > MOST_QUOTED ? `${quote.slice(0, MOST_QUOTED)}…` : quote, at: null });
    };
    const save = (words: string) => {
      const { piece, quote, at } = open!;
      set(at === null ? [...comments, { piece, quote, text: words }] : comments.map((c, i) => (i === at ? { ...c, text: words } : c)));
      setOpen(null);
    };
    const act = async (what: () => unknown) => {
      setBusy(true);
      setError(null);
      try {
        await what();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    };
    const usual = answers.findIndex((a) => a.kind === 'allow');
    const send = () => act(async () => {
      const inOrder = [...comments].sort((a, b) => a.piece - b.piece);
      await onComments(commentsText(inOrder));
      keep(chat, { plan: '', comments: [], before: pieces });
    });
    return (
      <section className="feed-plan" aria-label={title}>
        <header>
          <ListChecks size={15} />
          <strong>{title}</strong>
          {changed > 0 && <span>{changed === 1 ? '1 change' : `${changed} changes`} since your comments</span>}
        </header>
        <div className="feed-plan-text">
          {pieces.map((piece, i) => (
            <div key={i} className="feed-plan-piece" data-new={isNew(piece) || undefined} data-commented={comments.some((c) => c.piece === i) || undefined}>
              <div className="feed-plan-said">
                {HIDES.test(piece) && !isFence(piece) ? <pre className="dt-perm-pre">{piece}</pre> : <Markdown text={isFence(piece) ? piece : withAddresses(piece)} />}
              </div>
              {/* What is selected stays selected until it is asked for. */}
              <button type="button" className="code-button" aria-label={`Comment on ${i + 1}`} title="Comment" disabled={busy} onMouseDown={(e) => e.preventDefault()} onClick={(e) => begin(i, e.currentTarget.parentElement)}><MessageSquarePlus size={14} /></button>
              {comments.map((c, at) => c.piece === i && (open?.at === at ? <Field key={at} initial={c.text} onSave={save} onClose={() => setOpen(null)} /> : (
                <div key={at} className="feed-plan-comment">
                  <p>{c.quote !== piece && !c.quote.endsWith('…') && <q>{c.quote}</q>}{c.text}</p>
                  <button type="button" className="code-button" aria-label="Change the comment" title="Change" disabled={busy} onClick={() => setOpen({ piece: i, quote: c.quote, at })}><Pencil size={12} /></button>
                  <button type="button" className="code-button" aria-label="Delete the comment" title="Delete" disabled={busy} onClick={() => { setOpen(null); set(comments.filter((_, n) => n !== at)); }}><X size={13} /></button>
                </div>
              )))}
              {open?.piece === i && open.at === null && <Field initial="" onSave={save} onClose={() => setOpen(null)} />}
            </div>
          ))}
        </div>
        {children}
        {error && <p role="alert" className="feed-trouble">{error}</p>}
        <footer>
          {comments.length > 0 && <Button size="sm" variant="primary" disabled={busy || open !== null} onClick={() => void send()}>Send {comments.length === 1 ? '1 comment' : `${comments.length} comments`}</Button>}
          {answers.map(({ name, kind, run }, i) => (
            // Whoever has comments wants them heard first. And what goes further than a yes is never the button that stands out.
            <Button key={i} size="sm" variant={i === usual && comments.length === 0 ? 'primary' : kind === 'reject' ? 'ghost' : 'outline'} disabled={busy} onClick={() => void act(run)}>{name}</Button>
          ))}
        </footer>
      </section>
    );
  };
}
