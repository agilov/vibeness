import { ChevronDown, ChevronRight, FolderPlus, ListFilter, MoreHorizontal, Trash2 } from 'lucide-react';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentType, type KeyboardEvent, type MouseEvent } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { All, type AgentInfo, type ChatSummary, type Entry } from '@vibeness/sdk/window/internal';
import { INDENT, useDrag } from './drag.ts';
import type { Row } from './drop.ts';
import { addGroup, chatsIn, editGroup, find, move, step, type GroupItem, type Place, type SidebarItem, type SidebarLayout } from './layout.ts';
import { Menu, type OpenMenu, type Shown } from './menu.tsx';
import type { Change } from './order.ts';
import { focusLine, Subagents } from './subagents.tsx';
import { useUnread } from './unread.ts';

/** The most urgent of what a line has to say. */
const MARKS = {
  waiting: { title: 'Waiting for approval', dot: 'vn-thread-warn-dot' },
  running: { title: 'Running', dot: 'vn-thread-live-dot' },
  failed: { title: 'Failed', dot: 'vn-thread-failed-dot' },
  unread: { title: 'Finished, not read yet', dot: 'vn-thread-new-dot' },
};
type Mark = keyof typeof MARKS;
const SAYS: Record<ChatSummary['status'], Mark | null> = { asks: 'waiting', working: 'running', failed: 'failed', broken: 'failed', idle: null };

const SHOWN_AT = 'vibeness:sidebar';
function loadShown(): Shown {
  let shown: Partial<Shown> | null = null;
  try {
    shown = JSON.parse(localStorage.getItem(SHOWN_AT) ?? '{}');
  } catch {
    // Nothing chosen.
  }
  return { agent: Boolean(shown?.agent), time: Boolean(shown?.time), folder: Boolean(shown?.folder) };
}

const lastPart = (folder: string) => folder.replace(/[\\/]+$/, '').split(/[\\/]/).at(-1) || folder;
function shortTime(at: number): string {
  const minutes = Math.floor(Math.max(0, Date.now() - at) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return days < 30 ? `${days}d` : `${Math.floor(days / 30)}mo`;
}

interface Props {
  chats: ChatSummary[];
  agents: AgentInfo[];
  marks: Array<Entry<ComponentType<{ chat: ChatSummary }>>>;
  layout: SidebarLayout;
  change: Change;
  /** What is on screen; null while that is a page. */
  chat: string | null;
  subagent: string | null;
  onOpen(chat: string, subagent?: string): void;
  onRename(chat: string, title: string): void;
  more: ComponentProps<typeof Menu>['more'];
  onRemove(chat: string): void;
}

export function Threads({ chats, agents, marks, layout, change, chat: active, subagent, onOpen, onRename, onRemove, more }: Props) {
  const [shown, setShown] = useState<Shown>(loadShown);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; draft: string } | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const refocusing = useRef(0);
  useEffect(() => localStorage.setItem(SHOWN_AT, JSON.stringify(shown)), [shown]);

  const byId = useMemo(() => new Map(chats.map((c) => [c.id, c])), [chats]);
  const known = useCallback((id: string) => byId.has(id), [byId]);
  const closeMenu = useCallback(() => setMenu(null), []);
  const { drag, areas, start } = useDrag({ layout, known, list, change, onStart: closeMenu });

  const unread = useUnread(chats, active);
  const markOf = (c: ChatSummary) => SAYS[c.status] ?? (unread.has(c.id) ? 'unread' : null);
  const markOfGroup = (items: SidebarItem[]): Mark | null => {
    const marks = new Set(
      chatsIn(items).flatMap((id) => {
        const chat = byId.get(id);
        return chat ? [markOf(chat), chat.subagents.some((a) => a.state === 'running') ? ('running' as const) : null] : [];
      }),
    );
    return (Object.keys(MARKS) as Mark[]).find((m) => marks.has(m)) ?? null;
  };
  // The colour says nothing when all chats have one agent.
  const showAgents = new Set(chats.map((c) => c.agent)).size > 1;
  const agentOf = (c: ChatSummary) => agents.find((a) => a.id === c.agent)?.title ?? null;

  const focusRow = (id: string | null) => id && list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`)?.focus();
  /** The keyboard goes on where it was, unless something else has taken it. */
  const refocus = (id: string | null) => {
    cancelAnimationFrame(refocusing.current);
    refocusing.current = requestAnimationFrame(() => document.activeElement === document.body && focusRow(id));
  };

  const nameOf = (id: string) => byId.get(id)?.title ?? (find(layout, id)?.item as GroupItem | undefined)?.name ?? '';
  const rename = (id: string) => setRenaming({ id, draft: nameOf(id) });
  const commitRename = () => {
    if (!renaming) return;
    const { id, draft } = renaming;
    const name = draft.replace(/\s+/g, ' ').trim();
    setRenaming(null);
    if (!name || name === nameOf(id)) return;
    if (byId.has(id)) onRename(id, name);
    else change((now) => editGroup(now, id, { name }));
  };
  const newGroup = (place: Place, inside?: string) => {
    const group = `g_${crypto.randomUUID().slice(0, 8)}`;
    change((now) => {
      const next = addGroup(now, group, 'New group', place);
      return inside ? move(next, inside, { area: place.area, group, index: 0 }) : next;
    });
    setRenaming({ id: group, draft: 'New group' });
  };

  const openMenuAt = (id: string, e: MouseEvent | null, element: HTMLElement) => {
    const box = element.getBoundingClientRect();
    const place = e && (e.clientX || e.clientY) ? { left: e.clientX, top: e.clientY } : { left: box.left + 24, top: box.bottom };
    setMenu({ id, panel: 'main', ...place });
  };
  /** Below its button, which also closes it. */
  const toggleMenu = (e: MouseEvent, id: string | null, panel: OpenMenu['panel']) => {
    e.stopPropagation();
    const box = e.currentTarget.getBoundingClientRect();
    setMenu(menu && menu.id === id ? null : { id, panel, left: box.left, top: box.bottom + 4 });
  };
  // Pressing the button is outside the menu, and would close it before the click opens it again.
  const holdMenu = (e: MouseEvent) => e.nativeEvent.stopImmediatePropagation();

  const visible = [...areas.pinned, ...areas.items];
  const tabStop = [cursor, active, visible[0]?.id].find((id) => id && visible.some((r) => r.id === id));
  const onRowKey = (e: KeyboardEvent<HTMLElement>, row: Row) => {
    // The field for the name has its own keys.
    if (e.target !== e.currentTarget) return;
    const fold = (folded: boolean) => change((now) => editGroup(now, row.id, { folded }));
    const by = e.key === 'ArrowUp' ? -1 : 1;
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      // At once: a row that moves loses the focus, and the next key would go nowhere.
      flushSync(() => change((now) => step(now, row.id, by)));
      focusRow(row.id);
    } else if (e.altKey || e.metaKey || e.ctrlKey) return;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') focusLine(e.currentTarget, by);
    else if (e.key === 'ArrowRight' && row.group && !row.open) fold(false);
    else if (e.key === 'ArrowLeft' && row.group && row.open) fold(true);
    else if (e.key === 'ArrowLeft') focusRow(row.parent);
    else if (e.key === 'Enter' || e.key === ' ') row.group ? fold(row.open) : onOpen(row.id);
    else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) openMenuAt(row.id, null, e.currentTarget);
    else if (e.key === 'F2') rename(row.id);
    else return;
    e.preventDefault();
  };

  const nameField = (id: string, draft: string) => (
    <input
      type="text"
      className="vn-thread-rename-input"
      aria-label="Name"
      value={draft}
      autoFocus
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setRenaming({ id, draft: e.target.value })}
      onBlur={commitRename}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
        e.preventDefault();
        if (e.key === 'Enter') commitRename();
        else setRenaming(null);
        refocus(id);
      }}
    />
  );

  const line = (row: Row) => {
    const chat = byId.get(row.id);
    const group = chat ? null : (find(layout, row.id)?.item as GroupItem);
    const title = nameOf(row.id);
    const mark = chat ? markOf(chat) : row.open ? null : markOfGroup(group!.items);
    const isRenaming = renaming?.id === row.id;
    const isActive = row.id === active && !subagent;
    const agent = chat && agentOf(chat);
    const meta = chat ? [shown.agent && agent, shown.folder && chat.folder && lastPart(chat.folder), shown.time && shortTime(chat.at)].filter(Boolean) : [];
    return (
      <div
        className={chat ? 'vn-thread-item' : 'vn-group-item'}
        data-row={row.id}
        style={{ marginLeft: row.depth * INDENT }}
        role="treeitem"
        aria-level={row.depth + 1}
        aria-expanded={group ? row.open : undefined}
        aria-selected={isActive}
        aria-label={mark ? `${title}, ${MARKS[mark].title.toLowerCase()}` : title}
        tabIndex={row.id === tabStop ? 0 : -1}
        data-active={isActive}
        data-holds-active={(group && !row.open && active && chatsIn(group.items).includes(active)) || undefined}
        data-menu-open={menu?.id === row.id}
        data-dragged={drag?.id === row.id || undefined}
        data-into={(drag?.drop && 'into' in drag.drop && drag.drop.into === row.id) || undefined}
        data-state={mark ?? undefined}
        data-agent={chat && showAgents ? (chat.agent ?? '') : undefined}
        onFocus={(e) => e.target === e.currentTarget && setCursor(row.id)}
        onKeyDown={(e) => onRowKey(e, row)}
        onPointerDown={(e) => !isRenaming && start(e, row.id, title)}
        onClick={() => {
          if (isRenaming) return;
          if (chat) onOpen(chat.id);
          else change((now) => editGroup(now, row.id, { folded: row.open }));
        }}
        onContextMenu={(e) => {
          // The field for the name keeps its own menu, with Paste in it.
          if (isRenaming) return;
          e.preventDefault();
          openMenuAt(row.id, e, e.currentTarget);
        }}
      >
        {group && (row.open ? <ChevronDown size={12} className="vn-group-chev" /> : <ChevronRight size={12} className="vn-group-chev" />)}
        {mark && <span className={MARKS[mark].dot} title={chat?.error ?? MARKS[mark].title} />}
        {chat && marks.length > 0 && <All entries={marks} props={{ chat }} />}
        <div className="vn-thread-main">
          {isRenaming ? (
            nameField(row.id, renaming.draft)
          ) : (
            <>
              {/* The line has the focus and the keys; this is what it does when it is pressed. */}
              <span className="vn-thread-title" title={agent ? `${title} · ${agent}` : title} {...(chat && { role: 'button', 'aria-label': `${chat.status} ${title}` })}>
                {title}
              </span>
              {meta.length > 0 && <span className="vn-thread-meta">{meta.join(' · ')}</span>}
            </>
          )}
        </div>
        {!isRenaming && (
          <div className="vn-thread-right-slot">
            {chat && (
              <button type="button" className="vn-thread-more-btn" aria-label={`Remove ${title}`} title="Remove" tabIndex={-1} onClick={(e) => { e.stopPropagation(); onRemove(chat.id); }}>
                <Trash2 size={13} />
              </button>
            )}
            <button
              type="button"
              className="vn-thread-more-btn"
              data-open={menu?.id === row.id}
              aria-label={chat ? 'More options' : 'Group options'}
              title={chat ? 'More options' : 'Group options'}
              tabIndex={-1}
              onMouseDown={holdMenu}
              onClick={(e) => toggleMenu(e, row.id, 'main')}
            >
              <MoreHorizontal size={13} />
            </button>
          </div>
        )}
      </div>
    );
  };
  const lines = (rows: Row[]) =>
    rows.map((row) => {
      const all = byId.get(row.id)?.subagents ?? [];
      return (
        <Fragment key={row.id}>
          {line(row)}
          {all.length > 0 && <Subagents chat={row.id} depth={row.depth} all={all} shown={row.id === active ? subagent : null} onOpen={(id) => onOpen(row.id, id)} />}
        </Fragment>
      );
    });

  const mark = drag?.drop && 'line' in drag.drop ? drag.drop.line : null;
  return (
    <div className="vn-threads-list" ref={list}>
      {areas.pinned.length > 0 && (
        <>
          <div className="vn-sidebar-toolbar"><span className="vn-sidebar-toolbar-title">Pinned</span></div>
          <div role="tree" aria-label="Pinned" className="vn-threads-tree">{lines(areas.pinned)}</div>
        </>
      )}
      <div className="vn-sidebar-toolbar">
        <span className="vn-sidebar-toolbar-title">Chats</span>
        <button type="button" className="vn-group-action-btn" title="New group" aria-label="New group" onClick={() => newGroup({ area: 'items', group: null, index: 0 })}>
          <FolderPlus size={13} />
        </button>
        <button
          type="button"
          className="vn-group-action-btn"
          data-active={menu?.panel === 'show' || Object.values(shown).some(Boolean)}
          title="What the lines show"
          aria-label="What the lines show"
          onMouseDown={holdMenu}
          onClick={(e) => toggleMenu(e, null, 'show')}
        >
          <ListFilter size={13} />
        </button>
      </div>
      <div role="tree" aria-label="Chats" className="vn-threads-tree">{lines(areas.items)}</div>
      {mark && list.current && (
        <div className="vn-drop-line" style={{ top: mark.y - list.current.getBoundingClientRect().top + list.current.scrollTop, left: 8 + mark.depth * INDENT }} />
      )}
      {drag &&
        createPortal(
          <div className="vn-drag-ghost" data-allowed={drag.drop !== null} style={{ left: drag.x + 12, top: drag.y + 8 }}>{drag.title}</div>,
          document.body,
        )}
      {menu && (
        <Menu menu={menu} setMenu={setMenu} layout={layout} change={change} shown={shown} setShown={setShown} onRename={rename} onNewGroup={newGroup} onRemoveChat={onRemove} more={more} onClosed={refocus} />
      )}
    </div>
  );
}
