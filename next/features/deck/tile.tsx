import { Button } from '@vibeness/ui';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronUp, FolderGit2, GripVertical, MoreHorizontal, Pencil, Pin, Trash2, User } from 'lucide-react';
import { Component, useEffect, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { usePopover, type FeatureInfo } from '@vibeness/sdk/window';
import type { CardPlace } from '@features/panel';

export type Place = CardPlace | 'none';

/** What is wrong, and what can be done about it. */
export function Wrong({ error, onFix, onRetry, onClose }: { error: string; onFix?(): void; onRetry?(): void; onClose?(): void }) {
  return (
    <div className="deck-wrong" role="alert">
      <pre>{error}</pre>
      {(onFix || onRetry || onClose) && (
        <p>
          {onClose && <Button size="sm" variant="ghost" onClick={onClose}>OK</Button>}
          {onRetry && <Button size="sm" variant="ghost" onClick={onRetry}>Try again</Button>}
          {onFix && <Button size="sm" variant="primary" onClick={onFix}>Fix with the agent</Button>}
        </p>
      )}
    </div>
  );
}

/**
 * What was said, and in which functions of the tool. The rest of a stack is React and the panel, the numbers of lines are those of
 * what was built, and the address of a script has the key of the panel in it.
 */
export function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const own = (error.stack ?? '').split('\n').filter((line) => /\/built\/\w+\/ui\.js/.test(line));
  const names = own.flatMap((line) => /^\s*at (?:async )?([\w$.]+) \(/.exec(line)?.[1] ?? /^([\w$.]+)@/.exec(line)?.[1] ?? []);
  return [error.message, ...names.slice(0, 5).map((name) => `    in ${name} (ui.tsx)`)].join('\n');
}

interface TrialProps {
  /** Another version of the tool gets another chance. */
  version: string | null;
  onFailed(error: string): void;
  onFix?(): void;
  children: ReactNode;
}
/** A tool that fails is alone with it. */
export class Trial extends Component<TrialProps, { error: string | null }> {
  override state = { error: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  override componentDidCatch(error: unknown) {
    this.props.onFailed(describe(error));
  }
  override componentDidUpdate(before: TrialProps) {
    if (before.version !== this.props.version && this.state.error !== null) this.setState({ error: null });
  }
  override render() {
    return this.state.error === null ? this.props.children : <Wrong error={this.state.error} onFix={this.props.onFix} onRetry={() => this.setState({ error: null })} />;
  }
}

const PLACES: Array<{ id: Place; title: string; about: string }> = [
  { id: 'none', title: 'Only here', about: 'Not beside the chat' },
  { id: 'chip', title: 'Button', about: 'Next to Tools, opens the tool' },
  { id: 'above', title: 'Above the message', about: 'Always to be seen' },
  { id: 'menu', title: 'In the + menu', about: 'With what can be added' },
];

function PinMenu({ title, place, onPin }: { title: string; place: Place; onPin(place: Place): void }) {
  const { ref, isOpen, setOpen, close } = usePopover();
  return (
    <div className="deck-pop" ref={ref}>
      <button type="button" className="deck-icon" data-on={place !== 'none'} aria-label={`Where to show ${title}`} title="Where to show it" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}><Pin size={13} /></button>
      {isOpen && (
        <div className="deck-menu" role="menu" aria-label={`Where to show ${title}`}>
          {PLACES.map((p) => (
            <button key={p.id} type="button" role="menuitemradio" aria-checked={p.id === place} onClick={() => { close(); onPin(p.id); }}>
              <span><b>{p.title}</b><small>{p.about}</small></span>{p.id === place && <Check size={13} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** So high a tool is until all of it is wanted. */
const MOST_HEIGHT = 132;

/** With an error, all of it is there: the button that helps comes last, and the text scrolls by itself. */
function Body({ children }: { children: ReactNode }) {
  const inside = useRef<HTMLDivElement>(null);
  const [isAll, setAll] = useState(false);
  const [isLong, setLong] = useState(false);
  useEffect(() => {
    const observer = new ResizeObserver(() => setLong(inside.current!.scrollHeight > MOST_HEIGHT + 24 && !inside.current!.querySelector('.deck-wrong')));
    observer.observe(inside.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <>
      <div className="deck-body" data-cut={isLong && !isAll} style={isLong && !isAll ? { maxHeight: MOST_HEIGHT } : undefined}><div ref={inside}>{children}</div></div>
      {isLong && <button type="button" className="deck-all" aria-expanded={isAll} onClick={() => setAll(!isAll)}>{isAll ? 'Show less' : 'Show all'} {isAll ? <ChevronUp size={12} /> : <ChevronDown size={12} />}</button>}
    </>
  );
}

export interface TileProps {
  id: string;
  title: string;
  about?: string;
  /** Of the project; null for a tool that came with Vibeness. */
  own: FeatureInfo | null;
  place: Place | null;
  isFresh: boolean;
  drag: { from: string | null; over: string | null; onFrom(id: string | null): void; onOver(id: string | null): void; onDrop(to: string): void };
  onPin(place: Place): void;
  /** By so many places; null at the end. */
  onMove: { up: (() => void) | null; down: (() => void) | null };
  onEdit(): void;
  onShare(): void;
  onDelete(): void;
  children: ReactNode;
}

export function Tile({ id, title, about, own, place, isFresh, drag, onPin, onMove, onEdit, onShare, onDelete, children }: TileProps) {
  const at = useRef<HTMLElement>(null);
  const { ref, isOpen, setOpen, close } = usePopover();
  /** Only at its handle: in the tool itself, there may be something to select or to drag. */
  const [isHeld, setHeld] = useState(false);
  useEffect(() => {
    if (isFresh) at.current!.scrollIntoView({ block: 'nearest' });
  }, [isFresh]);
  const isShared = own?.at?.startsWith('.vibeness/features/');
  const item = (icon: ReactNode, text: string, run: (() => void) | null, danger = false) => run && <button type="button" role="menuitem" data-danger={danger || undefined} onClick={() => { close(); run(); }}>{icon}<span>{text}</span></button>;
  return (
    <section
      ref={at} className="deck-tile" aria-label={title} data-fresh={isFresh} data-from={drag.from === id} data-over={drag.over === id && drag.from !== id}
      draggable={isHeld}
      onDragStart={(e: DragEvent) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', title); drag.onFrom(id); }}
      onDragOver={(e: DragEvent) => { if (drag.from === null) return; e.preventDefault(); drag.onOver(id); }}
      onDrop={(e: DragEvent) => { if (drag.from === null) return; e.preventDefault(); drag.onDrop(id); }}
      onDragEnd={() => { setHeld(false); drag.onFrom(null); }}
    >
      <header>
        <span className="deck-grip" title="Drag to another place" onPointerDown={() => setHeld(true)} onPointerUp={() => setHeld(false)}><GripVertical size={12} /></span>
        <h3 title={about}>{title}</h3>
        {own && <small title={own.at ?? undefined}>{isShared ? 'shared' : 'local'}</small>}
        {place !== null && <PinMenu title={title} place={place} onPin={onPin} />}
        <div className="deck-pop" ref={ref}>
          <button type="button" className="deck-icon" aria-label={`More for ${title}`} title="More" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}><MoreHorizontal size={14} /></button>
          {isOpen && (
            <div className="deck-menu" role="menu" aria-label={`More for ${title}`}>
              {about && <p>{about}</p>}
              {own && item(<Pencil size={13} />, 'Change with the agent', onEdit)}
              {item(<ArrowUp size={13} />, 'Move up', onMove.up)}
              {item(<ArrowDown size={13} />, 'Move down', onMove.down)}
              {own && item(isShared ? <User size={13} /> : <FolderGit2 size={13} />, isShared ? 'Keep it for me alone' : 'Share with the project', onShare)}
              {own && item(<Trash2 size={13} />, 'Delete', onDelete, true)}
            </div>
          )}
        </div>
      </header>
      <Body>{children}</Body>
    </section>
  );
}
