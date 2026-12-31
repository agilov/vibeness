import { Check, ChevronDown, ChevronLeft, Folder, FolderOpen, FolderPlus, GitBranch, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { keepInView, usePopover } from '@vibeness/sdk/window/internal';

export interface Listing {
  folder: string;
  parent: string | null;
  folders: string[];
}

const nameOf = (folder: string) => folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;
const above = (folder: string) => folder.split(/[\\/]/).filter(Boolean).slice(-3, -1).join('/') || folder;

interface FolderProps {
  folder: string;
  recent: string[];
  /** Null: this chat has its folder. */
  onChoose: ((folder: string) => void) | null;
  /** Others in which the agent works, too. */
  others: string[];
  /** Null: not now, as the agent is at work. */
  onOthers: ((folders: string[]) => void) | null;
  list(at: string): Promise<Listing>;
  /** The dialog of the system. Null as an answer: closed. Without one, as in a browser and for a host, there is only our own list. */
  pick: ((at: string) => Promise<string | null>) | null;
}

/** Where the agent works, and where the next one will. */
export function FolderPicker({ folder, recent, onChoose, others, onOthers, list, pick }: FolderProps) {
  const { ref, isOpen, setOpen, close } = usePopover();
  const [at, setAt] = useState<Listing | null>(null);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const look = (path: string) =>
    void list(path).then(
      (found) => {
        setAt(found);
        setTyped(found.folder);
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
  /** The folder that is looked for comes beside the first one, and not in its place. */
  const [adds, setAdds] = useState(false);
  const choose = (path: string, isMore = adds) => {
    close();
    setAt(null);
    if (!isMore) onChoose?.(path);
    else if (path !== folder) onOthers?.([...others.filter((o) => o !== path), path]);
  };
  /** Its dialog is open, perhaps behind another window. A click shows it anew. */
  const [isAsking, setAsking] = useState(false);
  const browse = async (isMore: boolean) => {
    setAdds(isMore);
    const start = isMore ? folder.replace(/[\\/][^\\/]+[\\/]?$/, '') || folder : folder;
    if (!pick) return look(start);
    close();
    setAsking(true);
    try {
      const chosen = await pick(start);
      if (chosen) choose(chosen, isMore);
    } catch {
      // The system has none to show.
      setOpen(true);
      look(start);
    }
    setAsking(false);
  };
  const title = [folder, ...others].join('\n');
  return (
    <div className="dt-dropdown-wrap" ref={ref}>
      <button type="button" className="dt-meta-trigger vn-env-part" data-open={isOpen || isAsking} aria-busy={isAsking} aria-expanded={isOpen} aria-label={`Folder: ${folder}${others.length > 0 ? ` and ${others.length} more` : ''}`} title={title} onClick={() => { setAt(null); setAdds(false); setOpen(!isOpen); }}>
        {!onChoose && <Folder size={12} />}<span className="dt-footer-folder">{nameOf(folder)}</span>{others.length > 0 && <span className="vn-folder-more">+{others.length}</span>}<ChevronDown size={11} className="dt-meta-caret" />
      </button>
      {isOpen && (
        <div ref={keepInView} className={`dt-custom-popover dt-popover-left vn-folder-popover ${at ? 'is-browsing' : ''}`} data-dir="up" role="menu">
          {!at ? (
            <>
              {onChoose && recent.length > 0 && <div className="vn-folder-pop-header">Recent</div>}
              {onChoose && recent.map((path) => (
                <button key={path} type="button" role="menuitem" className="dt-menu-item vn-folder-recent-item" title={path} onClick={() => choose(path)}>
                  <span className="vn-folder-recent-col"><span className="dt-menu-label">{nameOf(path)}</span><span className="vn-folder-recent-path">{above(path)}</span></span>
                  {path === folder && <Check size={13} className="dt-menu-check" />}
                </button>
              ))}
              {onChoose && <button type="button" role="menuitem" className="dt-menu-item" onClick={() => void browse(false)}><FolderOpen size={13} className="dt-menu-icon" /><span className="dt-menu-label">Browse…</span></button>}
              {(others.length > 0 || !onChoose) && <div className="vn-folder-pop-header">The agent works in</div>}
              {(others.length > 0 || !onChoose) && <div className="vn-folder-other" title={folder}><Folder size={12} /><span>{nameOf(folder)}</span></div>}
              {others.map((path) => (
                <div key={path} className="vn-folder-other" title={path}>
                  <Folder size={12} /><span>{nameOf(path)}</span>
                  <button type="button" aria-label={`Without ${nameOf(path)}`} title="The agent does not work there any more" disabled={!onOthers} onClick={() => onOthers?.(others.filter((o) => o !== path))}><X size={12} /></button>
                </div>
              ))}
              <button type="button" role="menuitem" className="dt-menu-item" disabled={!onOthers} title={onOthers ? undefined : 'Wait until the agent is done'} onClick={() => void browse(true)}><FolderPlus size={13} className="dt-menu-icon" /><span className="dt-menu-label">Add another folder…</span></button>
              {error && <div className="vn-folder-browser-err" role="alert">{error}</div>}
            </>
          ) : (
            <div className="vn-folder-browser">
              <div className="vn-folder-browser-top">
                <button type="button" className="vn-folder-browser-back" aria-label="Back to recent folders" onClick={() => setAt(null)}><ChevronLeft size={13} /></button>
                <input className="vn-folder-path-input" aria-label="Path" value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); look(typed); } }} />
                {at.parent && <button type="button" className="vn-folder-browser-up" aria-label="Up" onClick={() => look(at.parent!)}>..</button>}
              </div>
              {error && <div className="vn-folder-browser-err" role="alert">{error}</div>}
              <div className="vn-folder-browser-list">
                {at.folders.length === 0 && <div className="vn-folder-browser-empty">No folders in here</div>}
                {at.folders.map((name) => {
                  const path = `${at.folder.replace(/[\\/]$/, '')}/${name}`;
                  return (
                    <div key={name} className="vn-folder-browser-row">
                      <button type="button" className="vn-folder-browser-open" onClick={() => look(path)}><Folder size={12} /><span>{name}</span></button>
                      <button type="button" className="vn-folder-browser-pick" aria-label={`Select ${name}`} onClick={() => choose(path)}>Select</button>
                    </div>
                  );
                })}
              </div>
              <div className="vn-folder-browser-foot">
                <button type="button" className="vn-folder-use-current" onClick={() => choose(at.folder)}>Use {nameOf(at.folder)}</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Agents and terminals change it, so it is asked for again after them. */
export interface Place {
  branch: string | null;
  /** There is no such folder any more. */
  gone: boolean;
}

/** What is at the folder now. Null while nobody knows, and never that of the folder before. */
export function usePlace(folder: string, here: string | null, news: unknown, ask: (folder: string) => Promise<Place>): Place | null {
  const [found, setFound] = useState<{ of: string; place: Place } | null>(null);
  const of = `${here} ${folder}`;
  useEffect(() => {
    if (!folder) return;
    let late = false;
    const look = () => void ask(folder).then((place) => late || setFound({ of, place }), () => late || setFound(null));
    look();
    window.addEventListener('focus', look);
    return () => {
      late = true;
      window.removeEventListener('focus', look);
    };
  }, [of, folder, news, ask]);
  return found?.of === of ? found.place : null;
}

export const Branch = ({ name }: { name: string }) => (
  <>
    <span className="vn-env-sep" aria-hidden="true">/</span>
    <span className="vn-footer-cwd vn-footer-branch" title={`Git branch: ${name}`}><GitBranch size={11} /><span>{name}</span></span>
  </>
);
