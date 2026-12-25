import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Folder,
  FolderInput,
  FolderPlus,
  Link2,
  ListFilter,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Server,
  Trash2,
  X,
} from 'lucide-react';
import {
  Fragment,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  addGroup,
  type Area,
  canMove,
  chatsIn,
  editGroup,
  find,
  type GroupItem,
  isGroup,
  listOf,
  MAX_DEPTH,
  move,
  pin,
  type Place,
  placeNew,
  removeGroup,
  type SidebarItem,
  type SidebarLayout,
  step,
  unpin,
} from '../../server/sidebar';
import type { Subagent } from '@vibeness/agent-core';
import type { ThreadSummary } from '../../server/types';
import { type Drop, dropAt, type PlacedRow, type Row } from '../sidebar-drop';
import { useUnread } from '../use-unread';

export interface MultiHostThreadSummary extends ThreadSummary {
  hostId?: string;
  hostName?: string;
  hostColor?: string;
  /** For a chat in the working copy of a task: the folder of its project. */
  project?: string;
}

/** What a line says next to the title. */
interface Shown {
  harness: boolean;
  time: boolean;
  folder: boolean;
}

const STORAGE_KEY = 'vibeness:sidebar-prefs:v2';

function loadShown(): Shown {
  let show: Partial<Shown> | undefined;
  try {
    show = (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as { show?: Partial<Shown> }).show;
  } catch {
    // Nothing chosen.
  }
  return { harness: Boolean(show?.harness), time: Boolean(show?.time), folder: Boolean(show?.folder) };
}

function folderBasename(p: string): string {
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

function formatShortTime(ts: number): string {
  const mins = Math.floor(Math.max(0, Date.now() - ts) / 60_000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  return days < 30 ? `${days}d` : `${Math.floor(days / 30)}mo`;
}

const HARNESS_NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity' };
const keyOf = (t: MultiHostThreadSummary) => `${t.hostId || 'local'}:${t.id}`;
const newGroupId = () => `g_${crypto.randomUUID().slice(0, 8)}`;

/** The most urgent of what a line has to say. */
type State = 'waiting' | 'running' | 'unread' | null;
const STATE_TITLES = { waiting: 'Waiting for approval', running: 'Running', unread: 'Finished, not read yet' };
const STATE_CLASSES = { waiting: 'vn-thread-warn-dot', running: 'vn-thread-live-dot', unread: 'vn-thread-new-dot' };

const SUBAGENT_STATES: Record<Subagent['state'], string> = {
  running: 'Running',
  waiting: 'Waiting for approval',
  done: 'Finished',
  failed: 'Failed',
  stopped: 'Stopped',
};

/** To the next line of the list, whatever it is. */
function focusLine(from: HTMLElement, by: 1 | -1): void {
  const lines = [...(from.closest('.vn-threads-list')?.querySelectorAll<HTMLElement>('[role=treeitem]') ?? [])];
  lines[lines.indexOf(from) + by]?.focus();
}

interface SidebarThreadsProps {
  threads: MultiHostThreadSummary[];
  /** The user's order; null until it is known. */
  layout: SidebarLayout | null;
  onArrange: (by: (layout: SidebarLayout) => SidebarLayout) => void;
  activeThreadId: string | null;
  /** The subagent of the active chat that is open. */
  activeSubagentId?: string | null;
  onOpenSubagent: (thread: MultiHostThreadSummary, id: string) => void;
  activeHostId?: string;
  hideSelection: boolean;
  onSelectThread: (thread: MultiHostThreadSummary) => void;
  onMoveThread: (thread: MultiHostThreadSummary) => void;
  onRenameThread?: (threadId: string, title: string, hostId?: string) => void;
  onDeleteThread: (threadId: string, opts?: { deleteFromHarness?: boolean; hostId?: string }) => void;
}

interface OpenMenu {
  /** A chat or a group; null for the options of the list. */
  id: string | null;
  panel: 'main' | 'move' | 'show';
  left: number;
  top: number;
}

const DRAG_START = 5;
const INDENT = 14;
const UNFOLD_MS = 650;

/** Keeps a menu inside the window, whatever is in it. */
function fitMenu(el: HTMLElement | null): (() => void) | undefined {
  if (!el) return;
  const fit = () => {
    el.style.translate = '';
    const box = el.getBoundingClientRect();
    const x = Math.min(0, window.innerWidth - 8 - box.right);
    const y = Math.max(8 - box.top, Math.min(0, window.innerHeight - 8 - box.bottom));
    if (x || y) el.style.translate = `${Math.round(x)}px ${Math.round(y)}px`;
  };
  fit();
  const observer = new ResizeObserver(fit);
  observer.observe(el);
  return () => observer.disconnect();
}

export function SidebarThreads({
  threads,
  layout,
  onArrange,
  activeThreadId,
  activeSubagentId = null,
  onOpenSubagent,
  activeHostId = 'local',
  hideSelection,
  onSelectThread,
  onMoveThread,
  onRenameThread,
  onDeleteThread,
}: SidebarThreadsProps) {
  const [shown, setShown] = useState<Shown>(loadShown);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const [confirmDeleteThread, setConfirmDeleteThread] = useState<MultiHostThreadSummary | null>(null);
  const [alsoDeleteFromHarness, setAlsoDeleteFromHarness] = useState(true);
  const [renaming, setRenaming] = useState<{ id: string; draft: string } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ show: shown }));
  }, [shown]);

  // ─── What there is, in the user's order ───
  const started = useMemo(() => threads.filter((t) => t.messageCount > 0), [threads]);
  const byKey = useMemo(() => new Map(started.map((t) => [keyOf(t), t])), [started]);
  const placed = useMemo(() => {
    if (!layout) return null;
    const newestFirst = [...started].sort((a, b) => b.updatedAt - a.updatedAt).map(keyOf);
    return placeNew(layout, newestFirst, [...new Set(threads.map((t) => t.hostId || 'local'))]);
  }, [layout, started, threads]);
  useEffect(() => {
    if (placed && placed !== layout) onArrange(() => placed);
  }, [placed, layout, onArrange]);

  const activeKey = activeThreadId && !hideSelection ? `${activeHostId}:${activeThreadId}` : null;
  const unread = useUnread(
    useMemo(() => started.map((t) => ({ id: keyOf(t), at: t.updatedAt })), [started]),
    activeKey,
  );
  const stateOf = (t: MultiHostThreadSummary): State =>
    t.isRunning && t.pendingPermissionCount === 0 ? 'running' : t.pendingPermissionCount > 0 ? 'waiting' : unread.has(keyOf(t)) ? 'unread' : null;
  const stateOfGroup = (items: SidebarItem[]): State => {
    const states = chatsIn(items).flatMap((id) => {
      const thread = byKey.get(id);
      const working = thread?.subagents?.some((a) => a.state === 'running');
      return thread ? [stateOf(thread), working ? ('running' as const) : null] : [];
    });
    return (['waiting', 'running', 'unread'] as const).find((s) => states.includes(s)) ?? null;
  };

  // The mark says nothing when all chats have one harness.
  const markHarness = new Set(started.map((t) => t.providerId)).size > 1;

  // ─── Dragging ───
  const [drag, setDrag] = useState<{ id: string; title: string; x: number; y: number; drop: Drop | null } | null>(null);
  /** Folded groups that are open only as long as something is dragged over them. */
  const [peeked, setPeeked] = useState<ReadonlySet<string>>(new Set());

  const rowsOf = useCallback(
    (area: Area): Row[] => {
      const rows: Row[] = [];
      const walk = (items: SidebarItem[], parent: string | null, depth: number) =>
        items.forEach((item, index) => {
          if (!isGroup(item)) {
            if (byKey.has(item.chat)) rows.push({ id: item.chat, area, parent, index, depth, group: false, open: false, size: 0 });
            return;
          }
          // A dragged group moves as a whole, so nothing can land in it.
          const open = (!item.folded || peeked.has(item.group)) && item.group !== drag?.id;
          rows.push({ id: item.group, area, parent, index, depth, group: true, open, size: item.items.length });
          if (open) walk(item.items, item.group, depth + 1);
        });
      if (placed) walk(placed[area], null, 0);
      return rows;
    },
    [placed, byKey, peeked, drag?.id],
  );
  const areas = useMemo(() => ({ pinned: rowsOf('pinned'), items: rowsOf('items') }), [rowsOf]);
  const latest = useRef({ areas, placed, drag });
  latest.current = { areas, placed, drag };

  const dropFor = (id: string, x: number, y: number): Drop | null => {
    const { areas: now, placed: order } = latest.current;
    const at = order && find(order, id);
    const list = listRef.current;
    if (!at || !list) return null;
    const elements = new Map([...list.querySelectorAll<HTMLElement>('[data-row]')].map((el) => [el.dataset.row!, el]));
    const rows = now[at.area].flatMap((row): PlacedRow[] => {
      const box = elements.get(row.id)?.getBoundingClientRect();
      // The subagents below a chat belong to it.
      const under = [...list.querySelectorAll(`[data-under="${CSS.escape(row.id)}"]`)].at(-1)?.getBoundingClientRect();
      return box ? [{ ...row, top: box.top, bottom: under?.bottom ?? box.bottom }] : [];
    });
    if (rows.length === 0) return null;
    // Over the other area nothing is offered.
    const bounds = list.getBoundingClientRect();
    const out = 24;
    if (x < bounds.left - 60 || x > bounds.right + 60 || y < rows[0].top - out) return null;
    if (at.area === 'pinned' && y > rows[rows.length - 1].bottom + out / 2) return null;
    const level = Math.floor((x - bounds.left - 8) / INDENT);
    return dropAt(rows, y, level, (place) => canMove(order, id, place));
  };

  const startDrag = (e: ReactPointerEvent, id: string, title: string) => {
    if (e.button !== 0 || e.pointerType === 'touch' || (e.target as Element).closest('button, input')) return;
    const from = { x: e.clientX, y: e.clientY };
    let pointer = from;
    let active = false;
    let frame = 0;
    let over: { id: string; since: number } | null = null;

    const follow = () => {
      const drop = dropFor(id, pointer.x, pointer.y);
      setDrag({ id, title, ...pointer, drop });
      const into = drop && 'into' in drop ? drop.into : null;
      if (into !== over?.id) over = into ? { id: into, since: Date.now() } : null;
      else if (over && Date.now() - over.since > UNFOLD_MS) {
        const group = over.id;
        setPeeked((now) => new Set([...now, group]));
        over = null;
      }
      const list = listRef.current;
      if (list) {
        const box = list.getBoundingClientRect();
        const edge = 28;
        if (pointer.y < box.top + edge) list.scrollTop -= 6;
        else if (pointer.y > box.bottom - edge) list.scrollTop += 6;
      }
      frame = requestAnimationFrame(follow);
    };
    const end = (done: boolean) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onCancel);
      window.removeEventListener('keydown', onKey, true);
      if (!active) return;
      cancelAnimationFrame(frame);
      delete document.body.dataset.dragging;
      // The button goes up over some line, but this was no click on it.
      const swallow = (click: MouseEvent) => {
        click.stopPropagation();
        click.preventDefault();
      };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      const drop = done ? dropFor(id, pointer.x, pointer.y) : null;
      if (drop) {
        onArrange((now) => {
          const moved = move(now, id, drop.place);
          // It would vanish into a folded group.
          return drop.place.group && !('into' in drop) ? editGroup(moved, drop.place.group, { folded: false }) : moved;
        });
      }
      setDrag(null);
      setPeeked(new Set());
    };
    const onMove = (ev: PointerEvent) => {
      pointer = { x: ev.clientX, y: ev.clientY };
      if (active || Math.hypot(pointer.x - from.x, pointer.y - from.y) < DRAG_START) return;
      active = true;
      setMenu(null);
      document.body.dataset.dragging = 'true';
      follow();
    };
    const onUp = () => end(true);
    const onCancel = () => end(false);
    const onKey = (ev: KeyboardEvent) => {
      if (!active || ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      end(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onCancel);
    window.addEventListener('keydown', onKey, true);
  };

  // ─── The menu ───
  const closeMenu = useCallback((focusRow = false) => {
    setMenu((open) => {
      if (focusRow && open?.id) requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(open.id!)}"]`)?.focus());
      return null;
    });
  }, []);
  useEffect(() => {
    if (!menu && !confirmDeleteThread) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) closeMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeMenu(true);
        setConfirmDeleteThread(null);
      } else if (menuRef.current && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        e.preventDefault();
        const entries = [...menuRef.current.querySelectorAll<HTMLElement>('button:not(:disabled)')];
        const at = entries.indexOf(document.activeElement as HTMLElement);
        entries[(at + (e.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length]?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu, confirmDeleteThread, closeMenu]);
  useEffect(() => {
    if (menu) menuRef.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [menu?.id, menu?.panel]); // eslint-disable-line react-hooks/exhaustive-deps

  const openMenuAt = (id: string, e: ReactMouseEvent | null, element: HTMLElement) => {
    const box = element.getBoundingClientRect();
    const place = e && (e.clientX || e.clientY) ? { left: e.clientX, top: e.clientY } : { left: box.left + 24, top: box.bottom };
    setMenu({ id, panel: 'main', ...place });
  };
  const moreButton = (id: string, label: string, title: string) => (
    <button
      type="button"
      className="vn-thread-more-btn"
      data-open={menu?.id === id}
      aria-label={label}
      title={title}
      tabIndex={-1}
      onClick={(e) => {
        e.stopPropagation();
        if (menu?.id === id) return closeMenu();
        const box = e.currentTarget.getBoundingClientRect();
        setMenu({ id, panel: 'main', left: box.left, top: box.bottom + 4 });
      }}
    >
      <MoreHorizontal size={13} />
    </button>
  );

  const createGroup = (place: Place, withItem?: string) => {
    const group = newGroupId();
    onArrange((now) => {
      const next = addGroup(now, group, 'New group', place);
      return withItem ? move(next, withItem, { area: place.area, group, index: 0 }) : next;
    });
    setRenaming({ id: group, draft: 'New group' });
  };

  const commitRename = () => {
    if (!renaming) return;
    const { id, draft } = renaming;
    const name = draft.replace(/\s+/g, ' ').trim();
    setRenaming(null);
    if (!name) return;
    const thread = byKey.get(id);
    if (!thread) onArrange((now) => editGroup(now, id, { name }));
    else if (name !== thread.title) onRenameThread?.(thread.id, name, thread.hostId || 'local');
  };

  const target = menu?.id && placed ? find(placed, menu.id) : null;
  const menuItem = (icon: ReactNode, label: string, run: () => void, opts: { disabled?: boolean; danger?: boolean; title?: string; keep?: boolean; hint?: string } = {}) => (
    <button
      type="button"
      className={`vn-thread-menu-item${opts.danger ? ' vn-thread-menu-item-danger' : ''}`}
      disabled={opts.disabled}
      title={opts.title}
      onClick={() => {
        if (!opts.keep) setMenu(null);
        run();
      }}
    >
      {icon}
      <span>{label}</span>
      {opts.hint && <kbd aria-hidden="true">{opts.hint}</kbd>}
    </button>
  );

  const renderMenu = () => {
    if (!menu) return null;
    if (menu.panel === 'show') {
      return (['harness', 'time', 'folder'] as const).map((key) => (
        <button
          key={key}
          type="button"
          role="menuitemcheckbox"
          aria-checked={shown[key]}
          className="vn-thread-menu-item"
          onClick={() => setShown((s) => ({ ...s, [key]: !s[key] }))}
        >
          {shown[key] ? <Check size={12} /> : <span className="vn-thread-menu-gap" />}
          <span>{{ harness: 'Harness', time: 'Last activity', folder: 'Folder name' }[key]}</span>
        </button>
      ));
    }
    if (!target || !placed || !menu.id) return null;
    const { id } = menu;
    const { area, item } = target;

    if (menu.panel === 'move') {
      const groups: Array<{ item: GroupItem; depth: number }> = [];
      const walk = (items: SidebarItem[], depth: number) =>
        items.forEach((i) => isGroup(i) && (groups.push({ item: i, depth }), walk(i.items, depth + 1)));
      walk(placed[area], 0);
      const possible = groups.filter(({ item: g }) => canMove(placed, id, { area, group: g.group, index: 0 }));
      const siblings = listOf(placed, target).length;
      const mod = /Mac/i.test(navigator.platform) ? '⌥' : 'Alt+';
      return (
        <>
          {menuItem(<ChevronLeft size={12} />, 'Back', () => setMenu({ ...menu, panel: 'main' }), { keep: true })}
          <div className="vn-thread-menu-line" />
          {menuItem(<ArrowUp size={12} />, 'Up', () => onArrange((now) => step(now, id, -1)), { disabled: target.index === 0, keep: true, hint: `${mod}↑` })}
          {menuItem(<ArrowDown size={12} />, 'Down', () => onArrange((now) => step(now, id, 1)), { disabled: target.index >= siblings - 1, keep: true, hint: `${mod}↓` })}
          <div className="vn-thread-menu-line" />
          {target.group !== null &&
            menuItem(<FolderInput size={12} />, area === 'pinned' ? 'Out of the group' : 'Out of all groups', () => onArrange((now) => move(now, id, { area, group: null, index: 0 })))}
          <div className="vn-thread-menu-groups" role="group" aria-label="Groups">
            {possible.map(({ item: g, depth }) => (
              <button
                key={g.group}
                type="button"
                className="vn-thread-menu-item"
                style={{ paddingLeft: 8 + depth * 12 }}
                disabled={g.group === target.group}
                onClick={() => {
                  setMenu(null);
                  onArrange((now) => move(now, id, { area, group: g.group, index: g.items.length }));
                }}
              >
                <Folder size={12} />
                <span>{g.name}</span>
                {g.group === target.group && <Check size={12} />}
              </button>
            ))}
          </div>
          {!isGroup(item) && target.depth < MAX_DEPTH &&
            menuItem(<FolderPlus size={12} />, 'New group', () => createGroup({ area, group: target.group, index: target.index }, id))}
        </>
      );
    }

    const pinItem = area === 'pinned'
      ? menuItem(<PinOff size={12} />, 'Unpin', () => onArrange((now) => unpin(now, id)))
      : menuItem(<Pin size={12} />, 'Pin', () => onArrange((now) => pin(now, id)));
    const moveItem = menuItem(<FolderInput size={12} />, 'Move to…', () => setMenu({ ...menu, panel: 'move' }), { keep: true });

    if (isGroup(item)) {
      return (
        <>
          {menuItem(<Pencil size={12} />, 'Rename', () => setRenaming({ id, draft: item.name }))}
          {pinItem}
          {moveItem}
          {target.depth + 1 < MAX_DEPTH &&
            menuItem(<FolderPlus size={12} />, 'New group inside', () => {
              onArrange((now) => editGroup(now, id, { folded: false }));
              createGroup({ area, group: id, index: 0 });
            })}
          {menuItem(<Trash2 size={12} />, 'Delete group', () => onArrange((now) => removeGroup(now, id)), { danger: true, title: 'The chats in it stay' })}
        </>
      );
    }
    const thread = byKey.get(id);
    if (!thread) return null;
    return (
      <>
        {menuItem(<Pencil size={12} />, 'Rename', () => setRenaming({ id, draft: thread.title }))}
        {pinItem}
        {moveItem}
        {/* Web DevTools runs on this machine, so it can only reach chats that are here, too. */}
        {thread.movable && (thread.hostId ?? 'local') === 'local' &&
          menuItem(<Link2 size={12} />, 'Move to Web DevTools', () => onMoveThread(thread), {
            title: 'Copies a link. Paste it into Web DevTools, and the chat moves there.',
          })}
        {menuItem(<Trash2 size={12} />, 'Delete', () => {
          // The session of a copy without a message is the original.
          setAlsoDeleteFromHarness(!thread.copy?.pending);
          setConfirmDeleteThread(thread);
        }, { danger: true })}
      </>
    );
  };

  // ─── Subagents ───
  /** Chats whose finished subagents are unfolded. */
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const renderSubagents = (row: Row, thread: MultiHostThreadSummary) => {
    const all = thread.subagents ?? [];
    if (all.length === 0) return null;
    const works = (a: Subagent) => a.state === 'running' || a.state === 'waiting';
    const isOpen = (a: Subagent) => row.id === activeKey && a.id === activeSubagentId;
    // One that has finished stays in sight while something below it works, or while it is open.
    const inSight = (a: Subagent): boolean => works(a) || isOpen(a) || all.some((b) => b.parent === a.id && inSight(b));
    const line = (a: Subagent, level: number): ReactNode[] => [
      <div
        key={a.id}
        className="vn-subagent-item"
        data-under={row.id}
        data-active={isOpen(a)}
        data-state={a.state}
        role="treeitem"
        aria-level={row.depth + 1 + level}
        aria-selected={isOpen(a)}
        aria-label={`Subagent ${a.number}: ${a.title}, ${SUBAGENT_STATES[a.state].toLowerCase()}`}
        title={`${a.title} · ${SUBAGENT_STATES[a.state]}`}
        tabIndex={-1}
        style={{ marginLeft: row.depth * INDENT + 8 + level * 12 }}
        onClick={() => onOpenSubagent(thread, a.id)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') onOpenSubagent(thread, a.id);
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') focusLine(e.currentTarget, e.key === 'ArrowUp' ? -1 : 1);
          else return;
          e.preventDefault();
        }}
      >
        {works(a) && <span className={STATE_CLASSES[a.state === 'waiting' ? 'waiting' : 'running']} />}
        {a.state === 'failed' && <X size={10} />}
        <span className="vn-subagent-number">{a.number}</span>
        <span className="vn-thread-title">{a.title}</span>
      </div>,
      // No deeper than two: below that they stand beside each other.
      ...all.filter((b) => b.parent === a.id && shownNow(b)).flatMap((b) => line(b, Math.min(level + 1, 2))),
    ];
    const open = unfolded.has(row.id);
    const shownNow = (a: Subagent) => open || inSight(a);
    const hidden = all.filter((a) => !inSight(a)).length;
    return (
      <Fragment key={`${row.id}:subagents`}>
        {all.filter((a) => (!a.parent || !all.some((b) => b.id === a.parent)) && shownNow(a)).flatMap((a) => line(a, 1))}
        {hidden > 0 && (
          <button
            type="button"
            className="vn-subagent-item vn-subagent-more"
            data-under={row.id}
            aria-expanded={open}
            style={{ marginLeft: row.depth * INDENT + 20 }}
            onClick={() =>
              setUnfolded((now) => {
                const next = new Set(now);
                if (!next.delete(row.id)) next.add(row.id);
                return next;
              })
            }
          >
            {open ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
            {hidden} finished
          </button>
        )}
      </Fragment>
    );
  };

  // ─── The keyboard ───
  const visible = [...areas.pinned, ...areas.items];
  const [cursor, setCursor] = useState<string | null>(null);
  const tabStop = [cursor, activeKey, visible[0]?.id].find((id) => id && visible.some((r) => r.id === id));
  const onRowKey = (e: ReactKeyboardEvent<HTMLElement>, row: Row) => {
    // The field for the name has its own keys.
    if (e.target !== e.currentTarget) return;
    const focusRow = (id: string | undefined | null) =>
      id && listRef.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`)?.focus();
    const thread = byKey.get(row.id);
    const fold = (folded: boolean) => onArrange((now) => editGroup(now, row.id, { folded }));
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      onArrange((now) => step(now, row.id, e.key === 'ArrowUp' ? -1 : 1));
      requestAnimationFrame(() => focusRow(row.id));
    } else if (e.altKey || e.metaKey || e.ctrlKey) return;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') focusLine(e.currentTarget, e.key === 'ArrowUp' ? -1 : 1);
    else if (e.key === 'ArrowRight' && row.group && !row.open) fold(false);
    else if (e.key === 'ArrowLeft' && row.group && row.open) fold(true);
    else if (e.key === 'ArrowLeft') focusRow(row.parent);
    else if (e.key === 'Enter' || e.key === ' ') thread ? onSelectThread(thread) : fold(row.open);
    else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) openMenuAt(row.id, null, e.currentTarget);
    else if (e.key === 'F2') setRenaming({ id: row.id, draft: thread?.title ?? (find(placed!, row.id)?.item as GroupItem).name });
    else return;
    e.preventDefault();
  };

  if (started.length === 0 || !placed) return <div className="vn-threads-section" />;

  const renderRow = (row: Row) => {
    const thread = byKey.get(row.id);
    const group = thread ? null : (find(placed, row.id)?.item as GroupItem);
    const title = thread?.title ?? group!.name;
    const state = thread ? stateOf(thread) : row.open ? null : stateOfGroup(group!.items);
    const isRenaming = renaming?.id === row.id;
    const isRemote = Boolean(thread?.hostId && thread.hostId !== 'local');
    const holdsActive = Boolean(group && !row.open && activeKey && chatsIn(group.items).includes(activeKey));
    const meta = thread
      ? [
          shown.harness && (HARNESS_NAMES[thread.providerId] ?? thread.providerId),
          shown.folder && thread.cwd && folderBasename(thread.cwd),
          shown.time && formatShortTime(thread.updatedAt),
        ].filter(Boolean)
      : [];
    const hostName = thread?.hostName || thread?.hostId;

    return (
      <div
        key={row.id}
        className={thread ? 'vn-thread-item' : 'vn-group-item'}
        data-row={row.id}
        style={{ marginLeft: row.depth * INDENT }}
        role="treeitem"
        aria-level={row.depth + 1}
        aria-expanded={group ? row.open : undefined}
        aria-selected={row.id === activeKey && !activeSubagentId}
        aria-label={state ? `${title}, ${STATE_TITLES[state].toLowerCase()}` : title}
        tabIndex={row.id === tabStop ? 0 : -1}
        data-active={row.id === activeKey && !activeSubagentId}
        data-holds-active={holdsActive || undefined}
        data-menu-open={menu?.id === row.id}
        data-dragged={drag?.id === row.id || undefined}
        data-into={(drag?.drop && 'into' in drag.drop && drag.drop.into === row.id) || undefined}
        data-state={state ?? undefined}
        data-harness={thread && markHarness ? thread.providerId : undefined}
        onFocus={(e) => e.target === e.currentTarget && setCursor(row.id)}
        onKeyDown={(e) => onRowKey(e, row)}
        onPointerDown={(e) => !isRenaming && startDrag(e, row.id, title)}
        onClick={() => {
          if (isRenaming) return;
          if (thread) onSelectThread(thread);
          else onArrange((now) => editGroup(now, row.id, { folded: row.open }));
        }}
        onContextMenu={(e) => {
          // The field for the name keeps its own menu, with Paste in it.
          if (isRenaming) return;
          e.preventDefault();
          openMenuAt(row.id, e, e.currentTarget);
        }}
      >
        {group && (row.open ? <ChevronDown size={12} className="vn-group-chev" /> : <ChevronRight size={12} className="vn-group-chev" />)}
        {state && <span className={STATE_CLASSES[state]} title={STATE_TITLES[state]} />}
        <div className="vn-thread-main">
          {isRenaming ? (
            <input
              type="text"
              className="vn-thread-rename-input"
              aria-label="Name"
              value={renaming.draft}
              autoFocus
              onFocus={(e) => e.currentTarget.select()}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setRenaming({ id: row.id, draft: e.target.value })}
              onBlur={commitRename}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitRename();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setRenaming(null);
                }
              }}
            />
          ) : (
            <>
              <span className="vn-thread-title" title={thread ? `${title} · ${HARNESS_NAMES[thread.providerId] ?? thread.providerId}` : title}>
                {title}
              </span>
              {meta.length > 0 && <span className="vn-thread-meta">{meta.join(' · ')}</span>}
            </>
          )}
        </div>
        {!isRenaming && (
          <div className="vn-thread-right-slot">
            {isRemote && (
              <span className="vn-thread-remote-icon" title={`Remote host: ${hostName}`}>
                <Server size={13} />
              </span>
            )}
            {thread
              ? moreButton(row.id, 'Session options', isRemote ? `${hostName} · More options` : 'More options')
              : moreButton(row.id, 'Group options', 'Group options')}
          </div>
        )}
      </div>
    );
  };

  const renderLines = (row: Row) => {
    const thread = byKey.get(row.id);
    return [renderRow(row), thread && renderSubagents(row, thread)];
  };

  const line = drag?.drop && 'line' in drag.drop ? drag.drop.line : null;
  const list = listRef.current;

  return (
    <div className="vn-threads-section">
      <div className="vn-threads-list" ref={listRef} data-dragging={drag ? true : undefined}>
        {areas.pinned.length > 0 && (
          <>
            <div className="vn-sidebar-toolbar"><span className="vn-sidebar-toolbar-title">Pinned</span></div>
            <div role="tree" aria-label="Pinned" className="vn-threads-tree">{areas.pinned.map(renderLines)}</div>
          </>
        )}
        <div className="vn-sidebar-toolbar">
          <span className="vn-sidebar-toolbar-title">Chats</span>
          <button
            type="button"
            className="vn-group-action-btn"
            title="New group"
            aria-label="New group"
            onClick={() => createGroup({ area: 'items', group: null, index: 0 })}
          >
            <FolderPlus size={13} />
          </button>
          <button
            type="button"
            className="vn-group-action-btn"
            data-active={menu?.panel === 'show' || Object.values(shown).some(Boolean)}
            title="What the lines show"
            aria-label="What the lines show"
            onClick={(e) => {
              if (menu?.panel === 'show') return closeMenu();
              const box = e.currentTarget.getBoundingClientRect();
              setMenu({ id: null, panel: 'show', left: box.left, top: box.bottom + 4 });
            }}
          >
            <ListFilter size={13} />
          </button>
        </div>
        <div role="tree" aria-label="Chats" className="vn-threads-tree">{areas.items.map(renderLines)}</div>
        {line && list && (
          <div
            className="vn-drop-line"
            style={{
              top: line.y - list.getBoundingClientRect().top + list.scrollTop,
              left: 8 + line.depth * INDENT,
            }}
          />
        )}
      </div>

      {drag &&
        createPortal(
          <div className="vn-drag-ghost" data-allowed={drag.drop !== null} style={{ left: drag.x + 12, top: drag.y + 8 }}>
            {drag.title}
          </div>,
          document.body,
        )}

      {menu &&
        createPortal(
          <div
            ref={(el) => {
              menuRef.current = el;
              return fitMenu(el);
            }}
            className="vn-thread-menu"
            style={{ top: menu.top, left: menu.left }}
            role="menu"
          >
            {renderMenu()}
          </div>,
          document.body,
        )}

      {/* Full-window Claude Desktop-style delete confirmation dialog */}
      {confirmDeleteThread &&
        createPortal(
          <div
            className="vn-modal-backdrop"
            role="presentation"
            onClick={() => setConfirmDeleteThread(null)}
          >
            <div
              className="vn-confirm-dialog"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="vn-del-title"
              aria-describedby="vn-del-desc"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 id="vn-del-title" className="vn-confirm-title">
                Delete chat?
              </h2>
              <p id="vn-del-desc" className="vn-confirm-desc">
                Are you sure you want to delete <strong>“{confirmDeleteThread.title}”</strong>?
              </p>
              {confirmDeleteThread.copy?.pending ? (
                <p className="vn-confirm-note">The original stays where it is.</p>
              ) : (
              <label className="vn-confirm-checkbox">
                <input
                  type="checkbox"
                  checked={alsoDeleteFromHarness}
                  onChange={(e) => setAlsoDeleteFromHarness(e.target.checked)}
                />
                <span>
                  Also delete local{' '}
                  {confirmDeleteThread.providerId === 'claude'
                    ? 'Claude'
                    : confirmDeleteThread.providerId === 'codex'
                      ? 'Codex'
                      : confirmDeleteThread.providerId === 'pi'
                        ? 'Pi'
                        : 'harness'}{' '}
                  session file
                </span>
              </label>
              )}
              {alsoDeleteFromHarness &&
                (confirmDeleteThread.providerId === 'claude' ||
                  confirmDeleteThread.providerId === 'codex') && (
                  <p className="vn-confirm-note">
                    Desktop apps cache their sidebar separately — the entry may still appear there until removed inside the desktop app.
                  </p>
                )}
              <div className="vn-confirm-actions">
                <button
                  type="button"
                  className="vn-confirm-cancel"
                  onClick={() => setConfirmDeleteThread(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="vn-confirm-delete"
                  autoFocus
                  onClick={() => {
                    const id = confirmDeleteThread.id;
                    const hostId = confirmDeleteThread.hostId || 'local';
                    const delHarness = alsoDeleteFromHarness;
                    setConfirmDeleteThread(null);
                    onDeleteThread(id, { deleteFromHarness: delHarness, hostId });
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
