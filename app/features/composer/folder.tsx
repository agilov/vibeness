import { Check, ChevronDown, ChevronLeft, Folder, FolderOpen, GitBranch } from 'lucide-react';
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
  list(at: string): Promise<Listing>;
}

/** Where the agent works, and where the next one will. */
export function FolderPicker({ folder, recent, onChoose, list }: FolderProps) {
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
  if (!onChoose)
    return (
      <span className="vn-footer-cwd" title={folder}><Folder size={12} /><span className="dt-footer-folder">{nameOf(folder)}</span></span>
    );
  const choose = (path: string) => {
    close();
    setAt(null);
    onChoose(path);
  };
  return (
    <div className="dt-dropdown-wrap" ref={ref}>
      <button type="button" className="dt-meta-trigger vn-env-part" data-open={isOpen} aria-expanded={isOpen} aria-label={`Folder: ${folder}`} title={folder} onClick={() => { setAt(null); setOpen(!isOpen); }}>
        <span className="dt-footer-folder">{nameOf(folder)}</span><ChevronDown size={11} className="dt-meta-caret" />
      </button>
      {isOpen && (
        <div ref={keepInView} className={`dt-custom-popover dt-popover-left vn-folder-popover ${at ? 'is-browsing' : ''}`} data-dir="up" role="menu">
          {!at ? (
            <>
              {recent.length > 0 && <div className="vn-folder-pop-header">Recent</div>}
              {recent.map((path) => (
                <button key={path} type="button" role="menuitem" className="dt-menu-item vn-folder-recent-item" title={path} onClick={() => choose(path)}>
                  <span className="vn-folder-recent-col"><span className="dt-menu-label">{nameOf(path)}</span><span className="vn-folder-recent-path">{above(path)}</span></span>
                  {path === folder && <Check size={13} className="dt-menu-check" />}
                </button>
              ))}
              <button type="button" role="menuitem" className="dt-menu-item" onClick={() => look(folder)}><FolderOpen size={13} className="dt-menu-icon" /><span className="dt-menu-label">Browse…</span></button>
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
  /** There is no such folder any more, as with the copy of a task that is closed. */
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
