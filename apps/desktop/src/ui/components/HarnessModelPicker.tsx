import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Loader2,
  Plus,
  RotateCw,
  TerminalSquare,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ModelFamily, ModeOption, NormalizedModelGroup, ProviderStatus } from '../../server/types';
import { apiFetch } from '../api';
import { keepInView, roomFor } from '../keep-in-view';

function providerIconFamily(providerId: string): ModelFamily {
  if (providerId === 'claude') return 'claude';
  if (providerId === 'codex') return 'openai';
  if (providerId === 'agy') return 'gemini';
  return 'generic';
}

function BrandGlyph({ family, size = 14 }: { family: ModelFamily; size?: number }) {
  if (family === 'claude') {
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
  if (family === 'gemini') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className="vn-brand-glyph" aria-hidden="true">
        <path
          d="M8 1.5C8.5 5.4 10.6 7.5 14.5 8C10.6 8.5 8.5 10.6 8 14.5C7.5 10.6 5.4 8.5 1.5 8C5.4 7.5 7.5 5.4 8 1.5Z"
          fill="var(--harness-agy)"
        />
      </svg>
    );
  }
  if (family === 'openai') {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className="vn-brand-glyph" aria-hidden="true">
        <circle cx="8" cy="8" r="5.5" stroke="var(--harness-codex)" strokeWidth="1.5" />
        <circle cx="8" cy="8" r="2" fill="var(--harness-codex)" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className="vn-brand-glyph" aria-hidden="true">
      <rect x="3" y="3" width="10" height="10" rx="2.5" stroke="currentColor" strokeWidth="1.4" opacity="0.65" />
      <circle cx="8" cy="8" r="1.8" fill="currentColor" opacity="0.65" />
    </svg>
  );
}

const FALLBACK_PROVIDERS: ProviderStatus[] = [
  {
    id: 'claude',
    name: 'Claude',
    subtitle: 'Claude Code CLI',
    health: 'ready',
    installed: true,
    loggedIn: true,
    installCommand: 'curl -fsSL https://claude.ai/install.sh | bash',
    loginCommand: 'claude login',
    docsUrl: 'https://docs.anthropic.com/en/docs/claude-code',
  },
  {
    id: 'codex',
    name: 'Codex',
    subtitle: 'OpenAI Codex CLI',
    health: 'ready',
    installed: true,
    loggedIn: true,
    installCommand: 'npm install -g @openai/codex',
    loginCommand: 'codex login',
    docsUrl: 'https://github.com/openai/codex',
  },
  {
    id: 'agy',
    name: 'Antigravity',
    subtitle: 'Antigravity CLI',
    health: 'ready',
    installed: true,
    loggedIn: true,
    installCommand: 'Install Antigravity',
    loginCommand: 'agy login',
    docsUrl: 'https://antigravity.google',
  },
];

interface CachedSlot {
  groups: NormalizedModelGroup[];
  updatedAt: number;
  probing: boolean;
}

const USAGE_KEY = 'vibeness:model-usage:v1';

function loadUsageCounts(): Record<string, number> {
  try {
    const raw = localStorage.getItem(USAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

export interface HarnessModelPickerProps {
  profileName?: string;
  providerId: string;
  providers?: ProviderStatus[];
  model: string | null;
  normalizedModels: NormalizedModelGroup[];
  isLoadingModels?: boolean;
  effort: string | null;
  lockHarness?: boolean;
  direction?: 'up' | 'down';
  /** How much the agent may do without asking. */
  mode: string;
  modes: ModeOption[];
  onModeChange: (modeId: string) => void;
  onSelect: (providerId: string, modelId: string | null) => void;
  onEffortChange: (effortId: string) => void;
  onSignInInTerminal?: (providerId: string, loginCommand: string) => void;
  threadId?: string | null;
  onOpenSetup?: (providerId: string) => void;
}

export function HarnessModelPicker({
  profileName,
  providerId,
  providers,
  model,
  normalizedModels,
  isLoadingModels = false,
  effort,
  lockHarness = false,
  direction = 'up',
  mode,
  modes,
  onModeChange,
  onSelect,
  onEffortChange,
  onSignInInTerminal,
  threadId,
  onOpenSetup,
}: HarnessModelPickerProps) {
  const [harnessOpen, setHarnessOpen] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [hoveredFlyout, setHoveredFlyout] = useState<{
    group: NormalizedModelGroup;
    top: number;
  } | null>(null);
  const [flyoutSide, setFlyoutSide] = useState<'right' | 'left'>('left');
  const [showOlder, setShowOlder] = useState(false);
  const [showModes, setShowModes] = useState(false);
  const [usageCounts, setUsageCounts] = useState<Record<string, number>>(loadUsageCounts);
  const [cacheByProvider, setCacheByProvider] = useState<Record<string, CachedSlot>>({});

  const harnessWrapRef = useRef<HTMLDivElement | null>(null);
  const modelWrapRef = useRef<HTMLDivElement | null>(null);
  const modelPopoverRef = useRef<HTMLDivElement | null>(null);

  const modelMenu = useCallback((el: HTMLDivElement | null) => {
    modelPopoverRef.current = el;
    return keepInView(el);
  }, []);

  const list = providers && providers.length > 0 ? providers : FALLBACK_PROVIDERS;
  const activeProviderObj = list.find((p) => p.id === providerId) ?? list[0];
  const activeHarnessName = activeProviderObj?.name || providerId;

  const recordUsage = useCallback((pid: string, baseName: string) => {
    setUsageCounts((prev) => {
      const key = `${pid}:${baseName}`;
      const next = { ...prev, [key]: (prev[key] ?? 0) + 1 };
      try {
        localStorage.setItem(USAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Sync live server-normalized models into local SWR cache
  useEffect(() => {
    if (normalizedModels.length > 0) {
      setCacheByProvider((prev) => ({
        ...prev,
        [providerId]: {
          groups: normalizedModels,
          updatedAt: Date.now(),
          probing: false,
        },
      }));
    }
  }, [providerId, normalizedModels]);

  // Decide whether effort flyout opens to the right or left so it never clips off-screen
  useEffect(() => {
    if (!modelOpen) {
      setHoveredFlyout(null);
      setShowOlder(false);
      setShowModes(false);
      return;
    }
    requestAnimationFrame(() => {
      const el = modelPopoverRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      setFlyoutSide(rect.right + 200 <= roomFor(el).right ? 'right' : 'left');
    });
  }, [modelOpen]);

  // Outside click & Escape handling for both dropdowns
  useEffect(() => {
    if (!harnessOpen && !modelOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (harnessOpen && harnessWrapRef.current && !harnessWrapRef.current.contains(target)) {
        setHarnessOpen(false);
      }
      if (modelOpen && modelWrapRef.current && !modelWrapRef.current.contains(target)) {
        setModelOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setHarnessOpen(false);
        setModelOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [harnessOpen, modelOpen]);

  const [probeError, setProbeError] = useState<string | null>(null);
  const probeProviderModels = useCallback(
    async (pid: string, force = false) => {
      const target = list.find((p) => p.id === pid);
      if (target && target.health !== 'ready') return;

      setProbeError(null);
      if (!force) {
        try {
          const res = await apiFetch(`/providers/models?providerId=${encodeURIComponent(pid)}`);
          if (res.ok) {
            const data = (await res.json()) as {
              normalizedModels?: NormalizedModelGroup[];
              updatedAt?: number;
            };
            const cachedGroups = data.normalizedModels || [];
            const stale = !data.updatedAt || Date.now() - data.updatedAt > 10 * 60_000;
            setCacheByProvider((prev) => ({
              ...prev,
              [pid]: {
                groups: cachedGroups.length > 0 ? cachedGroups : prev[pid]?.groups || [],
                updatedAt: data.updatedAt || 0,
                probing: cachedGroups.length === 0 || stale,
              },
            }));
            if (cachedGroups.length > 0 && !stale) return;
          }
        } catch {
          // continue to probe
        }
      }

      setCacheByProvider((prev) => ({
        ...prev,
        [pid]: {
          groups: prev[pid]?.groups || [],
          updatedAt: prev[pid]?.updatedAt || 0,
          probing: true,
        },
      }));

      try {
        const probeRes = await apiFetch('/providers/probe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ providerId: pid, threadId: force ? threadId : undefined }),
        });
        if (probeRes.ok) {
          const probed = (await probeRes.json()) as {
            normalizedModels?: NormalizedModelGroup[];
            updatedAt?: number;
          };
          setCacheByProvider((prev) => ({
            ...prev,
            [pid]: {
              groups: probed.normalizedModels || prev[pid]?.groups || [],
              updatedAt: probed.updatedAt || Date.now(),
              probing: false,
            },
          }));
        } else {
          const data = await probeRes.json() as { error?: string };
          throw new Error(data.error || 'Could not refresh models.');
        }
      } catch (err) {
        setProbeError(err instanceof Error ? err.message : 'Could not refresh models.');
        setCacheByProvider((prev) => ({
          ...prev,
          [pid]: { ...(prev[pid] || { groups: [], updatedAt: 0 }), probing: false },
        }));
      }
    },
    [list, threadId],
  );

  // Ensure models are fetched when opening the Model dropdown
  useEffect(() => {
    if (!modelOpen) return;
    if (normalizedModels.length > 0) return;
    void probeProviderModels(providerId, false);
  }, [modelOpen, providerId, normalizedModels.length, probeProviderModels]);

  const cachedSlot = cacheByProvider[providerId];
  const shownGroups = normalizedModels.length > 0 ? normalizedModels : cachedSlot?.groups ?? [];
  const isProbing =
    (isLoadingModels && shownGroups.length === 0) || Boolean(cachedSlot?.probing);

  const { currentGroups, olderGroups } = useMemo(() => {
    const current = shownGroups
      .filter((g) => !g.isLegacy)
      .map((g, idx) => ({ g, idx, count: usageCounts[`${providerId}:${g.baseName}`] ?? 0 }))
      .sort((a, b) => (b.count !== a.count ? b.count - a.count : a.idx - b.idx))
      .map((x) => x.g);
    const older = shownGroups.filter((g) => g.isLegacy);
    return { currentGroups: current, olderGroups: older };
  }, [shownGroups, providerId, usageCounts]);

  // Active trigger model & effort
  const activeGroup =
    (model ? shownGroups.find((g) => g.modelIds.includes(model)) : undefined) ?? shownGroups[0];
  const harnessFamily = providerIconFamily(providerId);
  const rawTriggerModelName =
    activeGroup?.baseName || (isLoadingModels || !activeGroup ? 'Loading…' : model || 'Default');
  const triggerModelName = rawTriggerModelName.replace(/\s*\(recommended\)\s*/i, '').trim() || 'Default';
  const modeName = modes.length > 1 ? modes.find((m) => m.id === mode)?.name ?? mode : null;

  let triggerEffortLabel = '';
  if (activeGroup && activeGroup.effortStrategy !== 'none') {
    if (activeGroup.effortStrategy === 'model-variant') {
      const targetId = model || activeGroup.defaultModelId;
      triggerEffortLabel =
        activeGroup.efforts.find((e) => e.modelId === targetId)?.label ||
        activeGroup.efforts[0]?.label ||
        '';
    } else if (activeGroup.effortStrategy === 'config-option') {
      triggerEffortLabel =
        (effort ? activeGroup.efforts.find((e) => e.id === effort)?.label || effort : '') ||
        activeGroup.efforts[0]?.label ||
        '';
    }
  }
  // Avoid redundant "Default Default" or showing "Default" tier when it adds no info
  if (
    triggerEffortLabel &&
    (triggerEffortLabel.toLowerCase() === 'default' ||
      triggerEffortLabel.toLowerCase() === triggerModelName.toLowerCase())
  ) {
    triggerEffortLabel = '';
  }

  const getGroupDisplayTier = (group: NormalizedModelGroup, isSelected: boolean): string => {
    if (group.effortStrategy === 'none' || group.efforts.length === 0) return '';
    if (group.effortStrategy === 'model-variant') {
      const id = isSelected && model ? model : group.defaultModelId;
      return group.efforts.find((e) => e.modelId === id)?.label || group.efforts[0]?.label || '';
    }
    if (isSelected && effort) {
      return group.efforts.find((e) => e.id === effort)?.label || effort;
    }
    return group.efforts[0]?.label || '';
  };

  const renderModelRow = (group: NormalizedModelGroup) => {
    const isSelected = Boolean(model && group.modelIds.includes(model));
    const hasEfforts = group.effortStrategy !== 'none' && group.efforts.length > 0;
    const isFlyoutOpen = hasEfforts && hoveredFlyout?.group.baseName === group.baseName;
    const displayTier = getGroupDisplayTier(group, isSelected);

    return (
      <div
        key={group.baseName}
        className="vn-md-row-wrap"
        onMouseEnter={(e) => {
          if (!hasEfforts) {
            setHoveredFlyout(null);
            return;
          }
          const pop = modelPopoverRef.current;
          if (!pop) {
            setHoveredFlyout({ group, top: 0 });
            return;
          }
          const popRect = pop.getBoundingClientRect();
          const rowRect = e.currentTarget.getBoundingClientRect();
          const estimatedFlyoutH = 34 + group.efforts.length * 32;
          const rawTop = rowRect.top - popRect.top - 6;
          const maxTop = Math.max(4, window.innerHeight - popRect.top - estimatedFlyoutH - 12);
          setHoveredFlyout({ group, top: Math.max(4, Math.min(rawTop, maxTop)) });
        }}
      >
        <button
          type="button"
          className="vn-md-row"
          data-selected={isSelected}
          data-hovered={isFlyoutOpen}
          onClick={() => {
            recordUsage(providerId, group.baseName);
            onSelect(providerId, isSelected && model ? model : group.defaultModelId);
            setModelOpen(false);
          }}
        >
          <span className="vn-md-row-main">
            <BrandGlyph family={group.family} size={13} />
            <span className="vn-md-row-name" title={group.baseName}>
              {group.baseName}
            </span>
            {displayTier && <span className="vn-md-row-tier">{displayTier}</span>}
          </span>
          <span className="vn-md-row-right">
            {isSelected && <Check size={13} className="vn-hm-check" />}
            {hasEfforts && <ChevronRight size={13} className="vn-md-chevron" />}
          </span>
        </button>
      </div>
    );
  };

  return (
    <div className="vn-dual-picker">
      {/* 1. Left Dropdown: Harness Picker */}
      <div className="vn-hm-wrap" ref={harnessWrapRef}>
        {!lockHarness && (
          <>
            <button
              type="button"
              className="vn-hm-trigger vn-harness-trigger"
              data-open={harnessOpen}
              aria-expanded={harnessOpen}
              onClick={() => {
                setModelOpen(false);
                setHarnessOpen((v) => !v);
              }}
              title={`Harness: ${activeHarnessName}`}
              aria-label={`Harness: ${activeHarnessName}`}
            >
              <BrandGlyph family={harnessFamily} size={13} />
              <span>{activeHarnessName}</span>
              <ChevronDown size={11} className="vn-hm-trigger-caret" />
            </button>

            {harnessOpen && (
              <div
                ref={keepInView}
                className="vn-hm-popover vn-harness-menu"
                data-dir={direction}
                role="menu"
                aria-label="Select harness"
              >
                <div className="vn-md-header">
                  <span>Harness</span>
                </div>
                <div className="vn-harness-list">
                  {list.map((p) => {
                    const isActive = p.id === providerId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className="vn-md-row"
                        data-selected={isActive}
                        onClick={() => {
                          setHarnessOpen(false);
                          if (p.health === 'ready') {
                            onSelect(p.id, null);
                          } else {
                            onOpenSetup?.(p.id);
                          }
                        }}
                      >
                        <span className="vn-md-row-main">
                          <BrandGlyph family={providerIconFamily(p.id)} size={13} />
                          <span className="vn-md-row-name">{p.name}</span>
                          {p.health === 'not_logged_in' && (
                            <span className="vn-md-row-tier">Sign in</span>
                          )}
                          {p.health === 'not_installed' && (
                            <span className="vn-md-row-tier">Install</span>
                          )}
                        </span>
                        <span className="vn-md-row-right">
                          <span className="dt-prov-dot" data-health={p.health} aria-hidden="true" />
                          {isActive && <Check size={13} className="vn-hm-check" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {onOpenSetup && (
                  <div className="vn-harness-footer">
                    <button
                      type="button"
                      className="vn-harness-add-btn"
                      onClick={() => {
                        setHarnessOpen(false);
                        onOpenSetup(providerId);
                      }}
                    >
                      <Plus size={13} />
                      <span>Add or configure harness</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {/* 2. Right Dropdown: Model Picker with Hover Effort Flyout */}
      <div className="vn-hm-wrap" ref={modelWrapRef}>
        <button
          type="button"
          className="vn-hm-trigger"
          data-open={modelOpen}
          aria-expanded={modelOpen}
          onClick={() => {
            setHarnessOpen(false);
            setModelOpen((v) => !v);
          }}
          title={[
            `Model: ${triggerModelName}${triggerEffortLabel ? ` (${triggerEffortLabel})` : ''}`,
            `Harness: ${activeHarnessName}`,
            ...(modeName ? [`Permission mode: ${modeName} (Shift+Tab to cycle)`] : []),
          ].join('\n')}
        >
          {isLoadingModels && !activeGroup ? (
            <Loader2 size={13} className="vn-hm-spin" aria-hidden="true" />
          ) : lockHarness ? (
            <BrandGlyph family={harnessFamily} size={13} />
          ) : null}
          <span className="vn-hm-trigger-model">{triggerModelName}</span>
          {triggerEffortLabel && <span className="vn-hm-trigger-tier">{triggerEffortLabel}</span>}
          {modeName && (
            <span className="vn-hm-trigger-mode" data-custom={mode !== 'auto' && mode !== 'default'}>
              ({modeName})
            </span>
          )}
          <ChevronDown size={11} className="vn-hm-trigger-caret" />
        </button>

        {modelOpen && (
          <div
            ref={modelMenu}
            className="vn-hm-popover vn-model-menu"
            data-dir={direction}
            role="menu"
            aria-label="Select model"
            onMouseLeave={() => setHoveredFlyout(null)}
          >
            <div className="vn-md-header">
              <span>Model</span>
              <button
                type="button"
                className="vn-md-refresh-btn"
                title="Refresh models"
                disabled={isProbing}
                onClick={() => void probeProviderModels(providerId, true)}
              >
                <RotateCw size={12} className={isProbing ? 'vn-hm-spin' : undefined} />
              </button>
            </div>

            {probeError && <div className="dt-error-banner" role="alert">{probeError}</div>}
            {activeProviderObj?.health === 'not_logged_in' ? (
              <div className="vn-hm-setup-card">
                <div className="vn-hm-setup-title">
                  Sign in to {activeHarnessName}
                  {profileName ? ` (${profileName})` : ''}
                </div>
                <div className="vn-hm-setup-actions">
                  {onSignInInTerminal && (
                    <button
                      type="button"
                      className="ds-btn ds-btn-primary ds-btn-sm"
                      onClick={() => {
                        setModelOpen(false);
                        onSignInInTerminal(providerId, activeProviderObj.loginCommand);
                      }}
                    >
                      <TerminalSquare size={12} />
                      <span>Sign in in Terminal</span>
                    </button>
                  )}
                </div>
              </div>
            ) : activeProviderObj?.health === 'not_installed' ? (
              <div className="vn-hm-setup-card">
                <div className="vn-hm-setup-title">{activeHarnessName} CLI is not installed</div>
                <div className="vn-hm-setup-actions">
                  {onOpenSetup && (
                    <button
                      type="button"
                      className="ds-btn ds-btn-primary ds-btn-sm"
                      onClick={() => {
                        setModelOpen(false);
                        onOpenSetup(providerId);
                      }}
                    >
                      <span>Set up {activeHarnessName}</span>
                    </button>
                  )}
                </div>
              </div>
            ) : isProbing && shownGroups.length === 0 ? (
              <div className="vn-hm-skeleton-wrap">
                <div className="vn-hm-skeleton-label">
                  <Loader2 size={11} className="vn-hm-spin" />
                  <span>Loading {activeHarnessName} models…</span>
                </div>
                <div className="vn-hm-skeleton-row" />
                <div className="vn-hm-skeleton-row" style={{ width: '78%' }} />
                <div className="vn-hm-skeleton-row" style={{ width: '64%' }} />
              </div>
            ) : (
              <div className="vn-md-list" onScroll={() => setHoveredFlyout(null)}>
                {currentGroups.map(renderModelRow)}

                {olderGroups.length > 0 && (
                  <div className="vn-hm-older">
                    <button
                      type="button"
                      className="vn-hm-older-toggle"
                      onClick={() => setShowOlder((v) => !v)}
                    >
                      <span>Older models ({olderGroups.length})</span>
                      {showOlder ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                    </button>
                    {showOlder && olderGroups.map(renderModelRow)}
                  </div>
                )}
              </div>
            )}

            {modeName && (
              <div className="vn-md-modes" onMouseEnter={() => setHoveredFlyout(null)}>
                <button
                  type="button"
                  className="vn-hm-older-toggle"
                  aria-expanded={showModes}
                  onClick={() => setShowModes((v) => !v)}
                >
                  <span>Permission mode: {modeName}</span>
                  {showModes ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                </button>
                {showModes && (
                  <div className="vn-md-mode-list">
                    {modes.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        className="vn-md-row"
                        role="menuitemradio"
                        aria-checked={m.id === mode}
                        data-selected={m.id === mode}
                        onClick={() => {
                          onModeChange(m.id);
                          setModelOpen(false);
                        }}
                      >
                        <span className="dt-menu-mode-col">
                          <span className="dt-menu-label">{m.name}</span>
                          {m.description && <span className="dt-menu-desc">{m.description}</span>}
                        </span>
                        {m.id === mode && <Check size={13} className="vn-hm-check" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {hoveredFlyout && (
              <div
                ref={keepInView}
                className="vn-md-flyout"
                data-side={flyoutSide}
                style={{ top: hoveredFlyout.top }}
                role="menu"
                aria-label={`${hoveredFlyout.group.effortLabel} for ${hoveredFlyout.group.baseName}`}
              >
                <div className="vn-md-flyout-head">
                  {hoveredFlyout.group.effortLabel === 'Effort'
                    ? 'Thinking effort'
                    : hoveredFlyout.group.effortLabel}
                </div>
                {hoveredFlyout.group.efforts.map((choice) => {
                  const isGroupSelected = Boolean(
                    model && hoveredFlyout.group.modelIds.includes(model),
                  );
                  const isChoiceActive =
                    isGroupSelected &&
                    (hoveredFlyout.group.effortStrategy === 'model-variant'
                      ? choice.modelId === model
                      : choice.id === effort);
                  return (
                    <button
                      key={choice.id}
                      type="button"
                      className="vn-md-flyout-item"
                      data-selected={isChoiceActive}
                      onClick={(e) => {
                        e.stopPropagation();
                        recordUsage(providerId, hoveredFlyout.group.baseName);
                        if (hoveredFlyout.group.effortStrategy === 'model-variant' && choice.modelId) {
                          onSelect(providerId, choice.modelId);
                        } else {
                          onSelect(providerId, hoveredFlyout.group.defaultModelId);
                          onEffortChange(choice.id);
                        }
                        setModelOpen(false);
                      }}
                    >
                      <span>{choice.label}</span>
                      {isChoiceActive && <Check size={13} className="vn-hm-check" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
