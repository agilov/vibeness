import {
  Check,
  ChevronDown,
  ChevronRight,
  Link2,
  ListFilter,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Server,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { OpenSession, ThreadSummary } from '../../server/types';
import { localApiFetch } from '../api';

export interface MultiHostThreadSummary extends ThreadSummary {
  hostId?: string;
  hostName?: string;
  hostColor?: string;
  /** For a chat in the working copy of a task: the folder of its project. */
  project?: string;
}

export type GroupByOption = 'folder' | 'host' | 'date' | 'status' | 'harness' | 'none';
export type SortByOption = 'updated' | 'created' | 'name';
export type ActivityFilterOption = 'all' | 'today' | '7d' | '30d';

export interface SidebarPrefs {
  groupBy: GroupByOption;
  sortBy: SortByOption;
  lastActivity: ActivityFilterOption;
  show: {
    harness: boolean;
    time: boolean;
    folder: boolean;
  };
}

const DEFAULT_PREFS: SidebarPrefs = {
  groupBy: 'none',
  sortBy: 'updated',
  lastActivity: 'all',
  show: {
    harness: false,
    time: false,
    folder: false,
  },
};

const STORAGE_KEY = 'vibeness:sidebar-prefs:v2';

function loadPrefs(): SidebarPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<SidebarPrefs>;
    return {
      groupBy: parsed.groupBy ?? DEFAULT_PREFS.groupBy,
      sortBy: parsed.sortBy ?? DEFAULT_PREFS.sortBy,
      lastActivity: parsed.lastActivity ?? DEFAULT_PREFS.lastActivity,
      show: {
        harness: Boolean(parsed.show?.harness),
        time: Boolean(parsed.show?.time),
        folder: Boolean(parsed.show?.folder),
      },
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function folderBasename(p: string): string {
  if (!p) return 'workspace';
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

function formatShortTime(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d`;
  return `${Math.floor(days / 30)}mo`;
}

function dateBucket(ts: number): { key: string; label: string; order: number } {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const startOf7d = startOfToday - 7 * 86_400_000;
  const startOf30d = startOfToday - 30 * 86_400_000;
  if (ts >= startOfToday) return { key: 'today', label: 'Today', order: 0 };
  if (ts >= startOfYesterday) return { key: 'yesterday', label: 'Yesterday', order: 1 };
  if (ts >= startOf7d) return { key: '7d', label: 'Previous 7 days', order: 2 };
  if (ts >= startOf30d) return { key: '30d', label: 'Previous 30 days', order: 3 };
  return { key: 'older', label: 'Older', order: 4 };
}

function statusBucket(t: ThreadSummary): { key: string; label: string; order: number } {
  if (t.isRunning) return { key: 'running', label: 'Running', order: 0 };
  if (t.pendingPermissionCount > 0 || t.status === 'waiting_permission') {
    return { key: 'waiting', label: 'Waiting for approval', order: 1 };
  }
  if (t.status === 'error') return { key: 'error', label: 'Needs attention', order: 2 };
  return { key: 'idle', label: 'Idle', order: 3 };
}

const GROUP_LABELS: Record<GroupByOption, string> = {
  folder: 'Folder',
  host: 'Host',
  date: 'Date',
  status: 'Status',
  harness: 'Harness',
  none: 'None',
};

const SORT_LABELS: Record<SortByOption, string> = {
  updated: 'Last updated',
  created: 'Created',
  name: 'Name',
};

const ACTIVITY_LABELS: Record<ActivityFilterOption, string> = {
  all: 'All',
  today: 'Today',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
};

interface SidebarThreadsProps {
  threads: MultiHostThreadSummary[];
  activeThreadId: string | null;
  activeHostId?: string;
  focusedPageActive: boolean;
  /** Open in Claude Code, not a chat here yet. */
  openSessions?: OpenSession[];
  onOpenSession?: (sessionId: string) => void;
  onSelectThread: (thread: MultiHostThreadSummary) => void;
  onCreateThread: (cwd?: string, hostId?: string) => void;
  onRenameThread?: (threadId: string, title: string, hostId?: string) => void;
  onDeleteThread: (
    threadId: string,
    opts?: { deleteFromHarness?: boolean; hostId?: string },
  ) => void;
}

const HARNESS_NAMES: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  agy: 'Antigravity',
};

type SubmenuKey = 'groupBy' | 'sortBy' | 'lastActivity' | 'show' | null;

export function SidebarThreads({
  threads,
  activeThreadId,
  activeHostId = 'local',
  focusedPageActive,
  openSessions = [],
  onOpenSession,
  onSelectThread,
  onCreateThread,
  onRenameThread,
  onDeleteThread,
}: SidebarThreadsProps) {
  const [prefs, setPrefs] = useState<SidebarPrefs>(loadPrefs);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [menuAnchorGroup, setMenuAnchorGroup] = useState<string | null>(null);
  const [openSubmenu, setOpenSubmenu] = useState<SubmenuKey>('groupBy');
  const [threadMenu, setThreadMenu] = useState<{
    thread: MultiHostThreadSummary;
    top: number;
    left: number;
  } | null>(null);
  const [confirmDeleteThread, setConfirmDeleteThread] = useState<MultiHostThreadSummary | null>(null);
  const [alsoDeleteFromHarness, setAlsoDeleteFromHarness] = useState(true);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const menuRef = useRef<HTMLDivElement | null>(null);
  const threadMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // ignore storage errors
    }
  }, [prefs]);

  useEffect(() => {
    if (!menuAnchorGroup && !threadMenu && !confirmDeleteThread) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuAnchorGroup && menuRef.current && !menuRef.current.contains(target)) {
        setMenuAnchorGroup(null);
      }
      if (threadMenu && threadMenuRef.current && !threadMenuRef.current.contains(target)) {
        setThreadMenu(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuAnchorGroup(null);
        setThreadMenu(null);
        setConfirmDeleteThread(null);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuAnchorGroup, threadMenu, confirmDeleteThread]);

  const commitRename = (threadId: string, hostId?: string) => {
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (trimmed && onRenameThread) {
      onRenameThread(threadId, trimmed, hostId);
    }
  };

  const isDefaultPrefs =
    prefs.groupBy === DEFAULT_PREFS.groupBy &&
    prefs.sortBy === DEFAULT_PREFS.sortBy &&
    prefs.lastActivity === DEFAULT_PREFS.lastActivity &&
    !prefs.show.harness &&
    !prefs.show.time &&
    !prefs.show.folder;

  const startedThreads = useMemo(
    () => threads.filter((t) => t.messageCount > 0),
    [threads],
  );
  const showOrganizeControls = startedThreads.length >= 10;

  const filteredAndSorted = useMemo(() => {
    const now = Date.now();
    const cutoff =
      showOrganizeControls && prefs.lastActivity === 'today'
        ? now - 86_400_000
        : showOrganizeControls && prefs.lastActivity === '7d'
          ? now - 7 * 86_400_000
          : showOrganizeControls && prefs.lastActivity === '30d'
            ? now - 30 * 86_400_000
            : 0;
    const q = showOrganizeControls ? searchQuery.trim().toLowerCase() : '';

    const list = startedThreads.filter((t) => {
      if (cutoff && t.updatedAt < cutoff && !t.isRunning && t.id !== activeThreadId) return false;
      if (q) {
        const hay = `${t.title} ${t.cwd || ''} ${t.hostName || ''} ${t.providerId || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sortBy = showOrganizeControls ? prefs.sortBy : 'updated';
    return [...list].sort((a, b) => {
      if (sortBy === 'name') return a.title.localeCompare(b.title);
      if (sortBy === 'created') return (b.createdAt ?? b.updatedAt) - (a.createdAt ?? a.updatedAt);
      return b.updatedAt - a.updatedAt;
    });
  }, [startedThreads, showOrganizeControls, prefs.lastActivity, prefs.sortBy, searchQuery, activeThreadId]);

  const groups = useMemo(() => {
    if (!showOrganizeControls || prefs.groupBy === 'none') {
      return [
        {
          key: '__all__',
          label: '',
          cwd: undefined as string | undefined,
          order: 0,
          items: filteredAndSorted,
        },
      ];
    }

    const map = new Map<
      string,
      {
        key: string;
        label: string;
        cwd?: string;
        hostId?: string;
        order: number;
        latest: number;
        items: MultiHostThreadSummary[];
      }
    >();

    for (const t of filteredAndSorted) {
      let key = '';
      let label = '';
      let cwd: string | undefined;
      let hostId: string | undefined;
      let order = 0;

      if (prefs.groupBy === 'folder') {
        const dir = t.project || t.cwd || 'workspace';
        key = `folder:${t.hostId || 'local'}:${dir}`;
        label =
          t.hostId && t.hostId !== 'local' && t.hostName
            ? `${folderBasename(dir)} · ${t.hostName}`
            : folderBasename(dir);
        cwd = t.project || t.cwd;
        hostId = t.hostId;
      } else if (prefs.groupBy === 'host') {
        const hid = t.hostId || 'local';
        key = `host:${hid}`;
        label = hid === 'local' ? 'This Machine' : t.hostName || hid;
        hostId = hid;
        order = hid === 'local' ? 0 : 1;
      } else if (prefs.groupBy === 'date') {
        const b = dateBucket(t.updatedAt);
        key = `date:${b.key}`;
        label = b.label;
        order = b.order;
      } else if (prefs.groupBy === 'status') {
        const b = statusBucket(t);
        key = `status:${b.key}`;
        label = b.label;
        order = b.order;
      } else if (prefs.groupBy === 'harness') {
        const p = t.providerId || 'claude';
        key = `harness:${p}`;
        label = p === 'agy' ? 'Antigravity' : p.charAt(0).toUpperCase() + p.slice(1);
      }

      let g = map.get(key);
      if (!g) {
        g = { key, label, cwd, hostId, order, latest: t.updatedAt, items: [] };
        map.set(key, g);
      }
      if (t.updatedAt > g.latest) g.latest = t.updatedAt;
      g.items.push(t);
    }

    return Array.from(map.values()).sort((a, b) => {
      if (prefs.groupBy === 'date' || prefs.groupBy === 'status' || prefs.groupBy === 'host') {
        return a.order - b.order || b.latest - a.latest;
      }
      return b.latest - a.latest;
    });
  }, [filteredAndSorted, prefs.groupBy]);

  // The mark says nothing when all chats have one harness, or when groups already name it.
  const markHarness =
    !(showOrganizeControls && prefs.groupBy === 'harness') &&
    new Set(startedThreads.map((t) => t.providerId)).size > 1;

  const renderFilterMenu = () => (
    <div
      className="vn-org-popover"
      ref={menuRef}
      role="menu"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="vn-org-col">
        <button
          type="button"
          className="vn-org-item"
          data-active={openSubmenu === 'groupBy'}
          onMouseEnter={() => setOpenSubmenu('groupBy')}
          onClick={() => setOpenSubmenu('groupBy')}
        >
          <span>Group by</span>
          <span className="vn-org-val">
            {GROUP_LABELS[prefs.groupBy]} <ChevronRight size={12} />
          </span>
        </button>

        <button
          type="button"
          className="vn-org-item"
          data-active={openSubmenu === 'sortBy'}
          onMouseEnter={() => setOpenSubmenu('sortBy')}
          onClick={() => setOpenSubmenu('sortBy')}
        >
          <span>Sort by</span>
          <span className="vn-org-val">
            {SORT_LABELS[prefs.sortBy]} <ChevronRight size={12} />
          </span>
        </button>

        <button
          type="button"
          className="vn-org-item"
          data-active={openSubmenu === 'lastActivity'}
          onMouseEnter={() => setOpenSubmenu('lastActivity')}
          onClick={() => setOpenSubmenu('lastActivity')}
        >
          <span>Last activity</span>
          <span className="vn-org-val">
            {ACTIVITY_LABELS[prefs.lastActivity]} <ChevronRight size={12} />
          </span>
        </button>

        <button
          type="button"
          className="vn-org-item"
          data-active={openSubmenu === 'show'}
          onMouseEnter={() => setOpenSubmenu('show')}
          onClick={() => setOpenSubmenu('show')}
        >
          <span>Show</span>
          <span className="vn-org-val">
            <ChevronRight size={12} />
          </span>
        </button>

        <div className="vn-org-divider" />

        <button
          type="button"
          className="vn-org-item"
          disabled={isDefaultPrefs}
          onClick={() => {
            setPrefs(DEFAULT_PREFS);
            setMenuAnchorGroup(null);
          }}
        >
          <span>Reset to defaults</span>
          <RotateCcw size={11} className="vn-org-muted-icon" />
        </button>
      </div>

      {openSubmenu && (
        <div className="vn-org-subcol">
          {openSubmenu === 'groupBy' && (
            <>
              {(['date', 'status', 'folder', 'harness'] as GroupByOption[]).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  className="vn-org-item"
                  onClick={() => setPrefs((p) => ({ ...p, groupBy: opt }))}
                >
                  <span>{GROUP_LABELS[opt]}</span>
                  {prefs.groupBy === opt && <Check size={12} className="vn-org-check" />}
                </button>
              ))}
              <div className="vn-org-divider" />
              <button
                type="button"
                className="vn-org-item"
                onClick={() => setPrefs((p) => ({ ...p, groupBy: 'none' }))}
              >
                <span>None</span>
                {prefs.groupBy === 'none' && <Check size={12} className="vn-org-check" />}
              </button>
            </>
          )}

          {openSubmenu === 'sortBy' &&
            (['updated', 'created', 'name'] as SortByOption[]).map((opt) => (
              <button
                key={opt}
                type="button"
                className="vn-org-item"
                onClick={() => setPrefs((p) => ({ ...p, sortBy: opt }))}
              >
                <span>{SORT_LABELS[opt]}</span>
                {prefs.sortBy === opt && <Check size={12} className="vn-org-check" />}
              </button>
            ))}

          {openSubmenu === 'lastActivity' &&
            (['all', 'today', '7d', '30d'] as ActivityFilterOption[]).map((opt) => (
              <button
                key={opt}
                type="button"
                className="vn-org-item"
                onClick={() => setPrefs((p) => ({ ...p, lastActivity: opt }))}
              >
                <span>{ACTIVITY_LABELS[opt]}</span>
                {prefs.lastActivity === opt && <Check size={12} className="vn-org-check" />}
              </button>
            ))}

          {openSubmenu === 'show' && (
            <>
              {(
                [
                  ['harness', 'Harness'],
                  ['time', 'Updated time'],
                  ['folder', 'Folder name'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className="vn-org-item"
                  onClick={() =>
                    setPrefs((p) => ({
                      ...p,
                      show: { ...p.show, [key]: !p.show[key] },
                    }))
                  }
                >
                  <span>{label}</span>
                  {prefs.show[key] && <Check size={12} className="vn-org-check" />}
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );

  if (startedThreads.length === 0) {
    return <div className="vn-threads-section" />;
  }

  return (
    <div className="vn-threads-section">
      {showOrganizeControls && (
        <div className="vn-sidebar-toolbar">
          <div className="vn-sidebar-search">
            <Search size={12} className="vn-sidebar-search-icon" />
            <input
              type="text"
              className="vn-sidebar-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search chats…"
              aria-label="Search chats"
            />
            {searchQuery && (
              <button
                type="button"
                className="vn-sidebar-search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
              >
                <X size={11} />
              </button>
            )}
          </div>
          <div className="vn-org-anchor">
            <button
              type="button"
              className="vn-group-action-btn vn-sidebar-filter-btn"
              data-active={menuAnchorGroup === '__top__' || !isDefaultPrefs}
              title="Group, sort & display"
              onClick={() => {
                setOpenSubmenu('groupBy');
                setMenuAnchorGroup((cur) => (cur === '__top__' ? null : '__top__'));
              }}
            >
              <ListFilter size={13} />
            </button>
            {menuAnchorGroup === '__top__' && renderFilterMenu()}
          </div>
        </div>
      )}

      {/* Grouped threads list */}
      <div className="vn-threads-list">
        {openSessions.length > 0 && (
          <section className="vn-open-sessions" aria-label="Open in Claude Code">
            <h3>Open in Claude Code</h3>
            {openSessions.map((s) => (
              <button
                key={s.sessionId}
                type="button"
                title={`${s.title} · ${s.cwd}`}
                onClick={() => onOpenSession?.(s.sessionId)}
              >
                {s.busy && <span className="vn-thread-live-dot" title="Running" />}
                <span className="vn-thread-title">{s.title}</span>
                <Plus size={13} />
              </button>
            ))}
          </section>
        )}
        {groups.map((group, gIdx) => {
          const isCollapsed = Boolean(collapsedGroups[group.key]);

          return (
            <div key={group.key} className="vn-thread-group">
              {group.label && (
                <div
                  className="vn-group-head"
                  data-first={gIdx === 0}
                  onClick={() =>
                    setCollapsedGroups((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                  }
                >
                  <span className="vn-group-title" title={group.cwd || group.label}>
                    <span>{group.label}</span>
                    {isCollapsed ? (
                      <ChevronRight size={12} className="vn-group-chev" />
                    ) : (
                      <ChevronDown size={12} className="vn-group-chev" />
                    )}
                  </span>

                  {group.cwd && (
                    <div
                      className="vn-group-actions"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="vn-group-action-btn"
                        title={`New session in ${group.label}`}
                        onClick={() => onCreateThread(group.cwd, (group as { hostId?: string }).hostId)}
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {!isCollapsed &&
                group.items.map((t) => {
                  const tHostId = t.hostId || 'local';
                  const compositeKey = `${tHostId}:${t.id}`;
                  const isActive =
                    t.id === activeThreadId && tHostId === activeHostId && !focusedPageActive;
                  const isMenuTarget =
                    threadMenu?.thread.id === t.id &&
                    (threadMenu?.thread.hostId || 'local') === tHostId;
                  const isRenaming = renamingId === compositeKey;
                  const isRemote = tHostId !== 'local';
                  const metaParts: string[] = [];
                  if (prefs.show.harness && t.providerId) metaParts.push(t.providerId);
                  if (prefs.show.folder && prefs.groupBy !== 'folder' && t.cwd) {
                    metaParts.push(folderBasename(t.cwd));
                  }
                  if (prefs.show.time) metaParts.push(formatShortTime(t.updatedAt));

                  return (
                    <div
                      key={compositeKey}
                      className="vn-thread-item"
                      data-active={isActive}
                      data-menu-open={isMenuTarget}
                      data-remote={isRemote}
                      data-harness={markHarness ? t.providerId : undefined}
                      onClick={() => {
                        if (!isRenaming) onSelectThread(t);
                      }}
                    >
                      {t.isRunning && <span className="vn-thread-live-dot" title="Running" />}
                      {!t.isRunning && t.pendingPermissionCount > 0 && (
                        <span className="vn-thread-warn-dot" title="Waiting for approval" />
                      )}
                      <div className="vn-thread-main">
                        {isRenaming ? (
                          <input
                            type="text"
                            className="vn-thread-rename-input"
                            value={renameDraft}
                            autoFocus
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onBlur={() => commitRename(t.id, tHostId)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitRename(t.id, tHostId);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setRenamingId(null);
                              }
                            }}
                          />
                        ) : (
                          <>
                            <span
                              className="vn-thread-title"
                              title={`${t.title} · ${HARNESS_NAMES[t.providerId] ?? t.providerId}`}
                            >
                              {t.title}
                            </span>
                            {metaParts.length > 0 && (
                              <span className="vn-thread-meta">{metaParts.join(' · ')}</span>
                            )}
                          </>
                        )}
                      </div>
                      {!isRenaming && (
                        <div className="vn-thread-right-slot">
                          {t.live && (
                            <span className="vn-thread-remote-icon" title="Also open in Claude Code">
                              <Link2 size={13} />
                            </span>
                          )}
                          {isRemote && (
                            <span
                              className="vn-thread-remote-icon"
                              title={`Remote host: ${t.hostName || tHostId}`}
                            >
                              <Server size={13} />
                            </span>
                          )}
                          <button
                            type="button"
                            className="vn-thread-more-btn"
                            data-open={isMenuTarget}
                            aria-label="Session options"
                            title={isRemote ? `${t.hostName || tHostId} · More options` : 'More options'}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isMenuTarget) {
                                setThreadMenu(null);
                                return;
                              }
                              const rect = e.currentTarget.getBoundingClientRect();
                              const menuW = 164;
                              const menuH = 96;
                              const left = Math.min(rect.left, window.innerWidth - menuW - 10);
                              const top =
                                rect.bottom + menuH + 12 > window.innerHeight
                                  ? Math.max(8, rect.top - menuH - 4)
                                  : rect.bottom + 4;
                              setThreadMenu({ thread: t, top, left });
                            }}
                          >
                            <MoreHorizontal size={13} />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          );
        })}
      </div>

      {/* Claude-style floating thread action menu */}
      {threadMenu && (
        <div
          ref={threadMenuRef}
          className="vn-thread-menu"
          style={{ top: threadMenu.top, left: threadMenu.left }}
          role="menu"
          onClick={(e) => e.stopPropagation()}
        >
          {onRenameThread && (
            <button
              type="button"
              className="vn-thread-menu-item"
              onClick={() => {
                const target = threadMenu.thread;
                setThreadMenu(null);
                setRenameDraft(target.title);
                setRenamingId(`${target.hostId || 'local'}:${target.id}`);
              }}
            >
              <Pencil size={12} />
              <span>Rename</span>
            </button>
          )}
          {threadMenu.thread.link && (threadMenu.thread.hostId ?? 'local') === 'local' && (
            <button
              type="button"
              className="vn-thread-menu-item"
              title="Paste it into Web DevTools to continue this chat there"
              onClick={() => {
                void navigator.clipboard.writeText(threadMenu.thread.link!);
                void localApiFetch('/threads/release', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ threadId: threadMenu.thread.id }),
                });
                setThreadMenu(null);
              }}
            >
              <Link2 size={12} />
              <span>Copy link</span>
            </button>
          )}
          <button
            type="button"
            className="vn-thread-menu-item vn-thread-menu-item-danger"
            onClick={() => {
              const target = threadMenu.thread;
              setThreadMenu(null);
              setAlsoDeleteFromHarness(true);
              setConfirmDeleteThread(target);
            }}
          >
            <Trash2 size={12} />
            <span>Delete</span>
          </button>
        </div>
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
