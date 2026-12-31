import { FileCode, MessageSquare } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { roomFor, type AgentCommand } from '@vibeness/sdk/window/internal';

export interface Suggestion {
  key: string;
  label: string;
  /** Beside the label. */
  detail?: string;
  /** In a pane of its own, for the one that is chosen. */
  about?: string;
  usage?: string;
  isFile: boolean;
  /** Something else that can be named, from this source. */
  source?: number;
}

/** The best matches first: by the beginning of the name, by the name, by what is said about it. */
export function matching(commands: AgentCommand[], query: string): AgentCommand[] {
  const wanted = query.toLowerCase();
  const rank = ({ name, about = '' }: AgentCommand) =>
    name.toLowerCase().startsWith(wanted) ? 0 : name.toLowerCase().includes(wanted) ? 1 : about.toLowerCase().includes(wanted) ? 2 : 3;
  return commands.map((c) => ({ c, rank: rank(c) })).filter((f) => f.rank < 3).sort((a, b) => a.rank - b.rank).map((f) => f.c);
}

interface SuggestProps {
  title: string;
  items: Suggestion[];
  empty: string;
  chosen: number;
  onChoose(index: number): void;
  onTake(index: number): void;
}

/** What fits to the word that is being typed. The keys belong to the field. */
export function Suggest({ title, items, empty, chosen, onChoose, onTake }: SuggestProps) {
  const shell = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ dir: 'up', height: 240 });
  useLayoutEffect(() => {
    const look = () => {
      const { top, bottom } = shell.current!.parentElement!.getBoundingClientRect();
      // The bar of the window is above it, and whatever else cuts it off.
      const [above, below] = [top - roomFor(shell.current!).top - 8, window.innerHeight - bottom - 10];
      const dir = above >= 150 || above >= below ? 'up' : 'down';
      setPlace({ dir, height: Math.max(110, Math.floor(dir === 'up' ? above : below)) });
    };
    look();
    window.addEventListener('resize', look);
    return () => window.removeEventListener('resize', look);
  }, []);
  useEffect(() => {
    shell.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [chosen]);
  const { about, usage } = items[chosen] ?? {};
  const maxHeight = Math.min(place.height, 320);
  return (
    <div ref={shell} className="dt-slash-shell" data-dir={place.dir} style={{ maxHeight }} onMouseDown={(e) => e.preventDefault()}>
      <div className={`dt-slash-popover ${items[0]?.isFile ? 'dt-mention-popover' : ''}`} role="listbox" aria-label={title} style={{ maxHeight }}>
        <div className="dt-slash-header"><span>{title}</span></div>
        {items.length === 0 && <div className="dt-slash-empty">{empty}</div>}
        <div className="dt-slash-list">
          {items.map((item, i) => (
            <button key={`${item.source} ${item.key}`} type="button" role="option" aria-selected={i === chosen} data-active={i === chosen} className={`dt-slash-item ${item.isFile ? 'dt-mention-item' : ''}`} title={item.source === undefined ? item.key : item.label} onMouseMove={() => i !== chosen && onChoose(i)} onClick={() => onTake(i)}>
              {item.isFile && (item.source === undefined ? <FileCode size={13} className="dt-mention-icon" /> : <MessageSquare size={13} className="dt-mention-icon" />)}
              <span className={item.isFile ? 'dt-mention-name' : 'dt-slash-name'}>{item.label}</span>
              {item.detail && <span className="dt-mention-dir">{item.detail}</span>}
            </button>
          ))}
        </div>
      </div>
      {(about || usage) && (
        <div className="dt-slash-side-pane dt-slash-desc-pane" style={{ maxHeight }}>
          {usage && <div className="dt-slash-usage">{usage}</div>}
          {about && <div>{about}</div>}
        </div>
      )}
    </div>
  );
}
