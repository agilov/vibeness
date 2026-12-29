import { ArrowDown, ArrowUp, Check, ChevronLeft, Folder, FolderInput, FolderPlus, Pencil, Pin, PinOff, Trash2 } from 'lucide-react';
import { useEffect, useRef, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { canMove, editGroup, find, isGroup, listOf, MAX_DEPTH, move, pin, removeGroup, step, unpin, type GroupItem, type Place, type SidebarItem, type SidebarLayout } from './layout.ts';
import type { Change } from './order.ts';

export interface OpenMenu {
  /** A chat or a group; null for what the lines show. */
  id: string | null;
  panel: 'main' | 'move' | 'show';
  left: number;
  top: number;
}

/** What a line says next to the title. */
export interface Shown {
  agent: boolean;
  time: boolean;
  folder: boolean;
}
const SHOWN = { agent: 'Agent', time: 'Last activity', folder: 'Folder name' };

/** Keeps the menu inside the window, whatever is in it. */
function fit(el: HTMLElement): () => void {
  const place = () => {
    el.style.translate = '';
    const box = el.getBoundingClientRect();
    const x = Math.min(0, document.body.getBoundingClientRect().right - 8 - box.right);
    const y = Math.max(8 - box.top, Math.min(0, window.innerHeight - 8 - box.bottom));
    if (x || y) el.style.translate = `${Math.round(x)}px ${Math.round(y)}px`;
  };
  place();
  const observer = new ResizeObserver(place);
  observer.observe(el);
  return () => observer.disconnect();
}

function Item({ icon, label, onPick, off, danger, title, hint }: { icon: ReactNode; label: string; onPick(): void; off?: boolean; danger?: boolean; title?: string; hint?: string }) {
  return (
    <button type="button" role="menuitem" className={`vn-thread-menu-item${danger ? ' vn-thread-menu-item-danger' : ''}`} disabled={off} title={title} onClick={onPick}>
      {icon}
      <span>{label}</span>
      {hint && <kbd aria-hidden="true">{hint}</kbd>}
    </button>
  );
}

interface Props {
  menu: OpenMenu;
  setMenu(menu: OpenMenu | null): void;
  layout: SidebarLayout;
  change: Change;
  shown: Shown;
  setShown(shown: Shown): void;
  onRename(id: string): void;
  /** Around `inside`, if it is given. */
  onNewGroup(place: Place, inside?: string): void;
  onRemoveChat(id: string): void;
  /** Closed without a choice from outside, or with one. */
  /** What other features can do with this chat. */
  more(id: string): Array<{ key: string; title: string; about?: string; icon: ComponentType<{ size?: number }>; run(chat: string): void }>;
  onClosed(id: string | null): void;
}

export function Menu({ menu, setMenu, layout, change, shown, setShown, onRename, onNewGroup, onRemoveChat, more, onClosed }: Props) {
  const at = useRef<HTMLDivElement>(null);
  const { id, panel } = menu;
  const close = useRef(() => {});
  close.current = () => {
    setMenu(null);
    onClosed(id);
  };
  const pick = (run: () => void) => () => {
    close.current();
    run();
  };

  useEffect(() => fit(at.current!), [menu]);
  useEffect(() => at.current!.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true }), [id, panel]);
  useEffect(() => {
    const onDown = (e: MouseEvent) => at.current?.contains(e.target as Node) || setMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close.current();
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const entries = [...at.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')];
        const now = entries.indexOf(document.activeElement as HTMLElement);
        entries[(now + (e.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length]?.focus();
      } else return;
      e.preventDefault();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [setMenu]);

  const show = () =>
    (Object.keys(SHOWN) as Array<keyof Shown>).map((key) => (
      <button key={key} type="button" role="menuitemcheckbox" aria-checked={shown[key]} className="vn-thread-menu-item" onClick={() => setShown({ ...shown, [key]: !shown[key] })}>
        {shown[key] ? <Check size={12} /> : <span className="vn-thread-menu-gap" />}
        <span>{SHOWN[key]}</span>
      </button>
    ));

  const target = id === null ? null : find(layout, id);

  const moveTo = () => {
    if (!target || id === null) return null;
    const { area, item, group, index } = target;
    const groups: Array<{ item: GroupItem; depth: number }> = [];
    const walk = (items: SidebarItem[], depth: number) => items.forEach((i) => isGroup(i) && (groups.push({ item: i, depth }), walk(i.items, depth + 1)));
    walk(layout[area], 0);
    const alt = /Mac/i.test(navigator.platform) ? '⌥' : 'Alt+';
    return (
      <>
        <Item icon={<ChevronLeft size={12} />} label="Back" onPick={() => setMenu({ ...menu, panel: 'main' })} />
        <div className="vn-thread-menu-line" />
        <Item icon={<ArrowUp size={12} />} label="Up" off={index === 0} hint={`${alt}↑`} onPick={() => change((now) => step(now, id, -1))} />
        <Item icon={<ArrowDown size={12} />} label="Down" off={index >= listOf(layout, target).length - 1} hint={`${alt}↓`} onPick={() => change((now) => step(now, id, 1))} />
        <div className="vn-thread-menu-line" />
        {group !== null && (
          <Item icon={<FolderInput size={12} />} label={area === 'pinned' ? 'Out of the group' : 'Out of all groups'} onPick={pick(() => change((now) => move(now, id, { area, group: null, index: 0 })))} />
        )}
        <div className="vn-thread-menu-groups" role="group" aria-label="Groups">
          {groups
            .filter(({ item: g }) => canMove(layout, id, { area, group: g.group, index: 0 }))
            .map(({ item: g, depth }) => (
              <button
                key={g.group}
                type="button"
                role="menuitem"
                className="vn-thread-menu-item"
                style={{ paddingLeft: 8 + depth * 12 }}
                disabled={g.group === group}
                onClick={pick(() => change((now) => move(now, id, { area, group: g.group, index: g.items.length })))}
              >
                <Folder size={12} />
                <span>{g.name}</span>
                {g.group === group && <Check size={12} />}
              </button>
            ))}
        </div>
        {!isGroup(item) && target.depth < MAX_DEPTH && (
          <Item icon={<FolderPlus size={12} />} label="New group" onPick={pick(() => onNewGroup({ area, group, index }, id))} />
        )}
      </>
    );
  };

  const main = () => {
    if (!target || id === null) return null;
    const { area, item } = target;
    return (
      <>
        <Item icon={<Pencil size={12} />} label="Rename" onPick={pick(() => onRename(id))} />
        {area === 'pinned' ? (
          <Item icon={<PinOff size={12} />} label="Unpin" onPick={pick(() => change((now) => unpin(now, id)))} />
        ) : (
          <Item icon={<Pin size={12} />} label="Pin" onPick={pick(() => change((now) => pin(now, id)))} />
        )}
        <Item icon={<FolderInput size={12} />} label="Move to…" onPick={() => setMenu({ ...menu, panel: 'move' })} />
        {isGroup(item) && target.depth + 1 < MAX_DEPTH && (
          <Item
            icon={<FolderPlus size={12} />}
            label="New group inside"
            onPick={pick(() => {
              change((now) => editGroup(now, id, { folded: false }));
              onNewGroup({ area, group: id, index: 0 });
            })}
          />
        )}
        {!isGroup(item) && more(id).map(({ key, title, about, icon: Icon, run }) => <Item key={key} icon={<Icon size={12} />} label={title} title={about} onPick={pick(() => run(id))} />)}
        {isGroup(item) ? (
          <Item icon={<Trash2 size={12} />} label="Remove group" danger title="The chats in it stay" onPick={pick(() => change((now) => removeGroup(now, id)))} />
        ) : (
          <Item icon={<Trash2 size={12} />} label="Remove" danger onPick={pick(() => onRemoveChat(id))} />
        )}
      </>
    );
  };

  return createPortal(
    <div ref={at} className="vn-thread-menu" style={{ top: menu.top, left: menu.left }} role="menu">
      {panel === 'show' ? show() : panel === 'move' ? moveTo() : main()}
    </div>,
    document.body,
  );
}
