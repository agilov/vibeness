import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Folder,
  Import,
  Link2,
  Laptop,
  Loader2,
  Monitor,
  RefreshCw,
  Search,
  Server,
  Sparkles,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CliSessionSummary, CliSyncSettings, ThreadSummary } from '../../server/types';
import { hostApiFetch } from '../api';
import { Button, Switch } from '@vibeness/ui/primitives';

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((seg, i) => {
    if (seg.startsWith('`') && seg.endsWith('`') && seg.length > 2) {
      return (
        <code key={i} className="vn-import-preview-code">
          {seg.slice(1, -1)}
        </code>
      );
    }
    if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
      return <strong key={i}>{seg.slice(2, -2)}</strong>;
    }
    return <span key={i}>{seg}</span>;
  });
}

function PreviewAssistantText({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/).filter((b) => b.trim());
  return (
    <>
      {blocks.map((block, bIdx) => (
        <p key={bIdx}>{renderInlineMarkdown(block.replace(/^#{1,6}\s+/, ''))}</p>
      ))}
    </>
  );
}

function HarnessGlyph({ providerId, size = 14 }: { providerId: string; size?: number }) {
  if (providerId === 'claude') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className="vn-brand-glyph" aria-hidden="true">
        <path
          d="M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2"
          stroke="var(--harness-claude)"
          strokeWidth="1.55"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (providerId === 'codex') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className="vn-brand-glyph" aria-hidden="true">
        <circle cx="8" cy="8" r="5.5" stroke="var(--harness-codex)" strokeWidth="1.5" />
        <circle cx="8" cy="8" r="2" fill="var(--harness-codex)" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className="vn-brand-glyph" aria-hidden="true">
      <rect x="3" y="3" width="10" height="10" rx="2.5" stroke="currentColor" strokeWidth="1.4" opacity="0.7" />
      <circle cx="8" cy="8" r="1.8" fill="currentColor" opacity="0.7" />
    </svg>
  );
}

function providerLabel(id: string): string {
  if (id === 'claude') return 'Claude';
  if (id === 'codex') return 'Codex';
  if (id === 'pi') return 'Pi';
  return id.charAt(0).toUpperCase() + id.slice(1);
}

function folderBasename(p: string): string {
  if (!p) return 'workspace';
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

function formatRelTime(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

export interface ImportCliPageProps {
  profileName: string;
  hosts: Array<{ id: string; name: string; online: boolean }>;
  onImported: (opts: {
    hostId: string;
    threads: ThreadSummary[];
    activeThreadId?: string | null;
    closePage?: boolean;
  }) => void;
}

/** Lets a session stay open in Claude Code and in Vibeness at the same time. */
function LiveClaudeCard({ hostId }: { hostId: string }) {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  const request = useCallback(
    async (init?: RequestInit) => {
      const res = await hostApiFetch(hostId, '/live-sessions', init);
      const data = (await res.json()) as { enabled?: boolean; error?: string };
      if (res.ok) setEnabled(data.enabled ?? false);
      setError(res.ok ? null : (data.error ?? 'Something went wrong'));
    },
    [hostId],
  );
  useEffect(() => void request(), [request]);
  if (enabled === null) return null;

  return (
    <div className="vn-import-autosync-card">
      <div className="vn-import-autosync-text">
        <div className="vn-import-autosync-title">
          <Link2 size={13} className="vn-import-sparkle" />
          <span>Chat with open Claude Code sessions</span>
        </div>
        <div className="vn-import-autosync-desc">
          Sessions you have open in Claude Code show up in the sidebar. Open one to follow it here and
          write to it from both places. Adds a hook to the settings of Claude Code; turning this off
          removes it.
        </div>
        {error && (
          <div className="vn-import-autosync-error" role="alert">
            {error}
          </div>
        )}
      </div>
      <Switch
        checked={enabled}
        onCheckedChange={(value) =>
          void request({
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: value }),
          })
        }
        aria-label="Chat with open Claude Code sessions"
      />
    </div>
  );
}

export function ImportCliPage({ profileName, hosts, onImported }: ImportCliPageProps) {
  const onlineHosts = useMemo(
    () => hosts.filter((h) => h.id === 'local' || h.online),
    [hosts],
  );
  const hasMultipleHosts = onlineHosts.length > 1;

  // Step 1: Host (auto-selected only when there is a single host)
  const [selectedHostId, setSelectedHostId] = useState<string | null>(() =>
    onlineHosts.length === 1 ? onlineHosts[0].id : null,
  );
  // Step 2: Harness (auto-selected if only 1 harness has sessions on the selected host)
  const [selectedProvider, setSelectedProvider] = useState<string | null>(null);

  const [sessions, setSessions] = useState<CliSessionSummary[]>([]);
  const [settings, setSettings] = useState<CliSyncSettings>({
    autoImportNew: false,
    autoImportSince: Date.now(),
    dismissedSessionIds: [],
  });
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<'import' | 'delete' | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [search, setSearch] = useState('');
  const [originFilter, setOriginFilter] = useState<'all' | 'gui' | 'cli'>('all');
  const [hideImported, setHideImported] = useState(true);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());

  // Keep selectedHostId valid if hosts change
  useEffect(() => {
    if (onlineHosts.length === 1) {
      setSelectedHostId(onlineHosts[0].id);
    } else if (selectedHostId && !onlineHosts.some((h) => h.id === selectedHostId)) {
      setSelectedHostId(null);
    }
  }, [onlineHosts, selectedHostId]);

  const loadHostSessions = useCallback(async (hostId: string) => {
    setLoading(true);
    setSelectedKeys(new Set());
    setExpandedKeys(new Set());
    setConfirmDelete(false);
    setSearch('');
    setOriginFilter('all');
    try {
      const res = await hostApiFetch(hostId, '/cli-sessions');
      if (res.ok) {
        const data = (await res.json()) as {
          sessions: CliSessionSummary[];
          settings?: CliSyncSettings;
        };
        const list = (data.sessions || []).sort((a, b) => b.updatedAt - a.updatedAt);
        setSessions(list);
        if (data.settings) setSettings(data.settings);
        const providers = Array.from(new Set(list.map((s) => s.providerId)));
        setSelectedProvider(providers.length === 1 ? providers[0] : null);
      } else {
        setSessions([]);
        setSelectedProvider(null);
      }
    } catch {
      setSessions([]);
      setSelectedProvider(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedHostId) {
      setSessions([]);
      setSelectedProvider(null);
      return;
    }
    void loadHostSessions(selectedHostId);
  }, [selectedHostId, loadHostSessions]);

  const providersSummary = useMemo(() => {
    const map = new Map<string, { id: string; total: number; importable: number }>();
    for (const s of sessions) {
      let entry = map.get(s.providerId);
      if (!entry) {
        entry = { id: s.providerId, total: 0, importable: 0 };
        map.set(s.providerId, entry);
      }
      entry.total += 1;
      if (!s.alreadyImported) entry.importable += 1;
    }
    return Array.from(map.values());
  }, [sessions]);

  const providerSessions = useMemo(() => {
    if (!selectedProvider) return [];
    return sessions.filter((s) => s.providerId === selectedProvider);
  }, [sessions, selectedProvider]);

  const countsByOrigin = useMemo(() => {
    let gui = 0;
    let cli = 0;
    for (const s of providerSessions) {
      if (hideImported && s.alreadyImported) continue;
      if (s.origin === 'gui') gui++;
      else cli++;
    }
    return { gui, cli };
  }, [providerSessions, hideImported]);

  const filtered = useMemo(() => {
    if (!selectedProvider) return [];
    const q = search.trim().toLowerCase();
    return providerSessions.filter((s) => {
      if (hideImported && s.alreadyImported) return false;
      if (originFilter !== 'all' && (s.origin || 'cli') !== originFilter) return false;
      if (q) {
        const hay = `${s.title} ${s.cwd} ${s.origin || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [providerSessions, selectedProvider, hideImported, originFilter, search]);

  const rowKey = (s: CliSessionSummary) => `${s.providerId}:${s.externalSessionId}`;

  const toggleSelect = (s: CliSessionSummary) => {
    const k = rowKey(s);
    setConfirmDelete(false);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const toggleExpand = (s: CliSessionSummary) => {
    const k = rowKey(s);
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const handleToggleAutoImport = async (checked: boolean) => {
    if (!selectedHostId) return;
    setSettings((prev) => ({ ...prev, autoImportNew: checked }));
    const res = await hostApiFetch(selectedHostId, '/cli-sessions/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ autoImportNew: checked }),
    });
    if (res.ok) {
      const data = (await res.json()) as { settings: CliSyncSettings };
      if (data.settings) setSettings(data.settings);
    }
  };

  const runImport = async (items: CliSessionSummary[], activateFirst: boolean) => {
    if (!selectedHostId || items.length === 0) return;
    setBusyAction('import');
    setConfirmDelete(false);
    try {
      const res = await hostApiFetch(selectedHostId, '/cli-sessions/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: items.map((s) => ({
            providerId: s.providerId,
            filePath: s.filePath,
            externalSessionId: s.externalSessionId,
          })),
          activateFirst,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          threads: ThreadSummary[];
          activeThreadId?: string | null;
          sessions: CliSessionSummary[];
        };
        if (data.sessions) setSessions(data.sessions);
        setSelectedKeys(new Set());
        onImported({
          hostId: selectedHostId,
          threads: data.threads,
          activeThreadId: data.activeThreadId,
          closePage: activateFirst,
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const runDelete = async (items: CliSessionSummary[]) => {
    if (!selectedHostId || items.length === 0) return;
    setBusyAction('delete');
    try {
      const res = await hostApiFetch(selectedHostId, '/cli-sessions/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: items.map((s) => ({
            providerId: s.providerId,
            externalSessionId: s.externalSessionId,
            filePath: s.filePath,
            importedThreadId: s.importedThreadId,
          })),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          threads: ThreadSummary[];
          sessions: CliSessionSummary[];
        };
        if (data.sessions) setSessions(data.sessions);
        setSelectedKeys(new Set());
        setConfirmDelete(false);
        onImported({
          hostId: selectedHostId,
          threads: data.threads,
          closePage: false,
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const selectedItems = useMemo(
    () => providerSessions.filter((s) => selectedKeys.has(rowKey(s))),
    [providerSessions, selectedKeys],
  );
  const selectedUnimported = useMemo(
    () => selectedItems.filter((s) => !s.alreadyImported),
    [selectedItems],
  );
  const allFilteredSelected =
    filtered.length > 0 && filtered.every((s) => selectedKeys.has(rowKey(s)));

  const handleToggleSelectAll = () => {
    setConfirmDelete(false);
    if (allFilteredSelected) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(filtered.map(rowKey)));
    }
  };

  const selectedHost = onlineHosts.find((h) => h.id === selectedHostId) || null;

  return (
    <div className="vn-hosts-page vn-import-stepped">
      <div className="vn-hosts-header">
        <div>
          <h2 className="vn-hosts-title">Import Sessions</h2>
          <p className="vn-hosts-subtitle">
            Bring existing CLI &amp; Desktop sessions into <strong>{profileName}</strong>.
          </p>
        </div>
        {selectedHostId && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void loadHostSessions(selectedHostId)}
            disabled={loading}
          >
            <RefreshCw size={12} className={loading ? 'vn-hm-spin' : undefined} />
            <span>Refresh</span>
          </Button>
        )}
      </div>

      {/* Step 1: Select Host (only shown when profile has multiple hosts) */}
      {hasMultipleHosts && (
        <div className="vn-import-step-block">
          <div className="vn-import-step-label">1. Choose machine</div>
          <div className="vn-import-tile-grid">
            {onlineHosts.map((h) => {
              const active = selectedHostId === h.id;
              return (
                <button
                  key={h.id}
                  type="button"
                  className={`vn-import-step-tile ${active ? 'is-active' : ''}`}
                  onClick={() => {
                    if (selectedHostId !== h.id) {
                      setSelectedHostId(h.id);
                    }
                  }}
                >
                  {h.id === 'local' ? <Laptop size={15} /> : <Server size={15} />}
                  <span className="vn-import-tile-name">{h.name}</span>
                  {active && <Check size={13} className="vn-import-tile-check" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Step 2: Select Harness on chosen host */}
      {selectedHostId && (
        <div className="vn-import-step-block">
          <div className="vn-import-step-label">
            {hasMultipleHosts ? '2. Choose harness' : '1. Choose harness'}
          </div>
          {loading ? (
            <div className="vn-import-step-loading">
              <Loader2 size={14} className="vn-hm-spin" />
              <span>Scanning {selectedHost?.name || 'host'}…</span>
            </div>
          ) : providersSummary.length === 0 ? (
            <div className="vn-import-step-empty">
              No CLI or Desktop sessions found on <strong>{selectedHost?.name}</strong>.
            </div>
          ) : (
            <div className="vn-import-tile-grid">
              {providersSummary.map((p) => {
                const active = selectedProvider === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`vn-import-step-tile ${active ? 'is-active' : ''}`}
                    onClick={() => {
                      setSelectedProvider(p.id);
                      setSelectedKeys(new Set());
                      setConfirmDelete(false);
                      setOriginFilter('all');
                      setSearch('');
                    }}
                  >
                    <HarnessGlyph providerId={p.id} size={15} />
                    <span className="vn-import-tile-name">{providerLabel(p.id)}</span>
                    <span className="vn-import-tile-count">{p.importable}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Auto-sync toggle for the chosen host */}
      {selectedHostId && !loading && (
        <div className="vn-import-autosync-card">
          <div className="vn-import-autosync-text">
            <div className="vn-import-autosync-title">
              <Sparkles size={13} className="vn-import-sparkle" />
              <span>Auto-sync new sessions on {selectedHost?.name || 'this machine'}</span>
            </div>
            <div className="vn-import-autosync-desc">
              Automatically pick up new CLI &amp; Desktop sessions as you start them.
            </div>
          </div>
          <Switch
            checked={settings.autoImportNew}
            onCheckedChange={(v) => void handleToggleAutoImport(v)}
            aria-label="Auto-sync new CLI and Desktop sessions"
          />
        </div>
      )}

      {selectedHostId && !loading && <LiveClaudeCard hostId={selectedHostId} />}

      {/* Step 3: Search & Session List (only appears once both host and harness are chosen) */}
      {selectedHostId && selectedProvider && !loading && (
        <>
          <div className="vn-import-sticky-bar" data-has-selection={selectedItems.length > 0}>
            <div className="vn-import-search-wrap">
              <Search size={14} className="vn-import-search-icon" />
              <input
                type="text"
                className="vn-import-search"
                placeholder={
                  selectedItems.length > 0
                    ? 'Search to add more…'
                    : `Search ${providerLabel(selectedProvider)} sessions on ${selectedHost?.name}…`
                }
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            {selectedItems.length > 0 && (
              <div className="vn-import-sticky-actions">
                <span className="vn-import-sticky-sep" aria-hidden="true" />
                <span className="vn-import-batch-count">{selectedItems.length}</span>
                <button
                  type="button"
                  className="vn-import-bar-btn"
                  onClick={() => {
                    setSelectedKeys(new Set());
                    setConfirmDelete(false);
                  }}
                >
                  Clear
                </button>
                {confirmDelete ? (
                  <button
                    type="button"
                    className="vn-import-bar-btn vn-import-bar-btn-danger-solid"
                    disabled={busyAction !== null}
                    onClick={() => void runDelete(selectedItems)}
                  >
                    {busyAction === 'delete' ? (
                      <Loader2 size={12} className="vn-hm-spin" />
                    ) : (
                      <Trash2 size={12} />
                    )}
                    <span>Confirm delete</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="vn-import-bar-btn vn-import-bar-btn-danger"
                    disabled={busyAction !== null}
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2 size={12} />
                    <span>Delete</span>
                  </button>
                )}
                {selectedUnimported.length > 0 && (
                  <button
                    type="button"
                    className="vn-import-bar-btn vn-import-bar-btn-primary"
                    disabled={busyAction !== null}
                    onClick={() => void runImport(selectedUnimported, false)}
                  >
                    {busyAction === 'import' ? (
                      <Loader2 size={12} className="vn-hm-spin" />
                    ) : (
                      <Import size={12} />
                    )}
                    <span>Import ({selectedUnimported.length})</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="vn-import-toolbar-row">
            <div className="vn-import-chips">
              {countsByOrigin.gui > 0 && countsByOrigin.cli > 0 && (
                <>
                  <button
                    type="button"
                    className="vn-import-chip"
                    data-active={originFilter === 'gui'}
                    onClick={() => setOriginFilter((cur) => (cur === 'gui' ? 'all' : 'gui'))}
                  >
                    <Monitor size={11} />
                    <span>Desktop ({countsByOrigin.gui})</span>
                  </button>
                  <button
                    type="button"
                    className="vn-import-chip"
                    data-active={originFilter === 'cli'}
                    onClick={() => setOriginFilter((cur) => (cur === 'cli' ? 'all' : 'cli'))}
                  >
                    <Terminal size={11} />
                    <span>CLI ({countsByOrigin.cli})</span>
                  </button>
                </>
              )}
            </div>

            <div className="vn-import-toolbar-right">
              {filtered.length > 0 && (
                <button
                  type="button"
                  className="vn-import-link-btn"
                  onClick={handleToggleSelectAll}
                >
                  {allFilteredSelected ? 'Deselect all' : 'Select all'}
                </button>
              )}
              <label className="vn-import-hide-toggle">
                <input
                  type="checkbox"
                  checked={hideImported}
                  onChange={(e) => setHideImported(e.target.checked)}
                />
                <span>Hide imported</span>
              </label>
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="vn-import-empty">
              <Import size={18} opacity={0.5} />
              <span>No matching sessions found.</span>
            </div>
          ) : (
            <div className="vn-import-list">
              {filtered.map((s) => {
                const key = rowKey(s);
                const checked = selectedKeys.has(key);
                const expanded = expandedKeys.has(key);
                const hasPreview = Boolean(s.previewMessages && s.previewMessages.length > 0);

                return (
                  <div
                    key={key}
                    className="vn-import-card"
                    data-selected={checked}
                    data-imported={s.alreadyImported}
                  >
                    <div className="vn-import-row" onClick={() => toggleSelect(s)}>
                      <button
                        type="button"
                        className="vn-import-check"
                        data-checked={checked}
                        aria-label={`Select ${s.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelect(s);
                        }}
                      >
                        {checked && <Check size={11} strokeWidth={2.75} />}
                      </button>

                      <div className="vn-import-row-body">
                        <div className="vn-import-row-title" title={s.title}>
                          {s.title}
                        </div>
                        <div className="vn-import-row-meta">
                          <span className="vn-import-meta-pill" title={s.cwd}>
                            <Folder size={10} />
                            <span>{folderBasename(s.cwd)}</span>
                          </span>
                          <span className="vn-import-origin-pill">
                            {s.origin === 'gui' ? <Monitor size={10} /> : <Terminal size={10} />}
                            <span>{s.origin === 'gui' ? 'Desktop' : 'CLI'}</span>
                          </span>
                          <span>{s.messageCount} msgs</span>
                          <span>·</span>
                          <span>{formatRelTime(s.updatedAt)}</span>
                          {s.alreadyImported && <span className="vn-import-synced-tag">In sidebar</span>}
                        </div>
                      </div>

                      <div className="vn-import-row-actions">
                        {hasPreview && (
                          <button
                            type="button"
                            className="vn-import-expand-btn"
                            data-expanded={expanded}
                            title={expanded ? 'Hide recent messages' : 'Preview last messages'}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleExpand(s);
                            }}
                          >
                            {expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                          </button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyAction !== null}
                          onClick={(e) => {
                            e.stopPropagation();
                            void runImport([s], true);
                          }}
                        >
                          <span>Open</span>
                          <ArrowUpRight size={12} />
                        </Button>
                      </div>
                    </div>

                    {expanded && s.previewMessages && s.previewMessages.length > 0 && (
                      <div className="vn-import-preview">
                        {s.previewMessages.map((pm, idx) =>
                          pm.role === 'user' ? (
                            <div key={idx} className="vn-import-preview-user">
                              <div className="vn-import-preview-user-bubble">{pm.text}</div>
                            </div>
                          ) : (
                            <div key={idx} className="vn-import-preview-assistant">
                              <PreviewAssistantText text={pm.text} />
                            </div>
                          ),
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
