import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Globe,
  GripVertical,
  Lock,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  Server,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type { WebToolMeta, WebToolSlot } from '../../core/types';
import { apiFetch, apiUrl } from '../api';
import {
  WEB_TOOL_UI,
  type WebToolContext,
  type WebToolDefinition,
} from '../web-sdk';

export interface LoadedWebTool {
  meta: WebToolMeta;
  definition: WebToolDefinition | null;
}

type RegistryListener = (tools: LoadedWebTool[], isInitial: boolean) => void;
const registryListeners = new Set<RegistryListener>();
let latestRegistry: LoadedWebTool[] = [];
let registryLoadedOnce = false;

function getRegistryUrl(): string {
  const custom = (window as unknown as { __VIBENESS_WEB_REGISTRY_URL__?: string })
    .__VIBENESS_WEB_REGISTRY_URL__;
  return custom || '/@id/__x00__virtual:vibeness-web-registry';
}

export async function reloadWebToolsRegistry(): Promise<void> {
  try {
    const base = getRegistryUrl();
    const sep = base.includes('?') ? '&' : '?';
    const newMod = (await import(/* @vite-ignore */ `${base}${sep}t=${Date.now()}`)) as {
      webTools?: LoadedWebTool[];
      default?: LoadedWebTool[];
    };
    const next = newMod?.webTools ?? newMod?.default;
    if (Array.isArray(next)) {
      const isInitial = !registryLoadedOnce;
      registryLoadedOnce = true;
      latestRegistry = next;
      for (const fn of registryListeners) fn(latestRegistry, isInitial);
    }
  } catch {
    // Registry may be empty or unavailable in standalone preview
  }
}

export function getLatestWebTools(): LoadedWebTool[] {
  return latestRegistry;
}

export function isWebToolsRegistryLoaded(): boolean {
  return registryLoadedOnce;
}

export function subscribeWebToolsRegistry(fn: RegistryListener): () => void {
  registryListeners.add(fn);
  return () => {
    registryListeners.delete(fn);
  };
}

// Kick off initial dynamic registry load & subscribe to live updates (both Vite HMR and SSE fallback)
if (typeof window !== 'undefined') {
  void reloadWebToolsRegistry();

  if (import.meta.hot) {
    import.meta.hot.on('vibeness-web:updated', () => {
      void reloadWebToolsRegistry();
    });
  } else if (typeof EventSource !== 'undefined') {
    try {
      const es = new EventSource(apiUrl('/tools/events'));
      es.onmessage = () => {
        void reloadWebToolsRegistry();
      };
    } catch {
      // ignore if SSE unavailable
    }
  }
}

interface ToolErrorBoundaryProps {
  toolId: string;
  meta: WebToolMeta;
  onFixWithAgent: (meta: WebToolMeta, errorText: string) => void;
  children: ReactNode;
}

interface ToolErrorBoundaryState {
  error: Error | null;
}

class ToolErrorBoundary extends Component<ToolErrorBoundaryProps, ToolErrorBoundaryState> {
  state: ToolErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ToolErrorBoundaryState {
    return { error };
  }

  componentDidUpdate(prevProps: ToolErrorBoundaryProps) {
    if (prevProps.meta.updatedAt !== this.props.meta.updatedAt && this.state.error) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Error is rendered inline with a "Fix with Agent" action
  }

  render() {
    if (this.state.error) {
      const msg = this.state.error.stack || this.state.error.message || String(this.state.error);
      return (
        <div className="vc-error-box">
          <div className="vc-error-head">
            <AlertTriangle size={13} />
            <span>Tool crashed</span>
          </div>
          <pre className="vc-error-msg">{this.state.error.message}</pre>
          <div className="vc-error-actions">
            <button
              type="button"
              className="vc-btn"
              data-variant="default"
              data-size="sm"
              onClick={() => this.setState({ error: null })}
            >
              Retry
            </button>
            <button
              type="button"
              className="vc-btn"
              data-variant="primary"
              data-size="sm"
              onClick={() => this.props.onFixWithAgent(this.props.meta, msg)}
            >
              Fix with Agent
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function resolveToolSlot(
  tool: LoadedWebTool,
  slotOverrides?: Record<string, WebToolSlot>,
): WebToolSlot {
  if (slotOverrides && Object.prototype.hasOwnProperty.call(slotOverrides, tool.meta.id)) {
    return slotOverrides[tool.meta.id];
  }
  return tool.definition?.slot ?? 'none';
}

export function createToolContext(meta: WebToolMeta, expanded: boolean): WebToolContext {
  const getHostWindow = (): Window | null => {
    try {
      return window.parent && window.parent !== window ? window.parent : null;
    } catch {
      return null;
    }
  };
  const getHostDocument = (): Document | null => {
    try {
      return getHostWindow()?.document ?? null;
    } catch {
      return null;
    }
  };

  const storagePrefix = `__vibeness_web_tool_${meta.id}__`;

  return {
    toolId: meta.id,
    expanded,
    page: {
      get window() {
        return getHostWindow();
      },
      get document() {
        return getHostDocument();
      },
      querySelector<T extends Element = Element>(selector: string): T | null {
        try {
          return (getHostDocument()?.querySelector(selector) as T | null) ?? null;
        } catch {
          return null;
        }
      },
      querySelectorAll<T extends Element = Element>(selector: string): T[] {
        try {
          return Array.from(getHostDocument()?.querySelectorAll(selector) ?? []) as T[];
        } catch {
          return [];
        }
      },
      reload() {
        try {
          getHostWindow()?.location.reload();
        } catch {
          // ignore
        }
      },
      emit(eventName: string, detail?: unknown) {
        try {
          const w = getHostWindow();
          if (w) w.dispatchEvent(new CustomEvent(eventName, { detail }));
        } catch {
          // ignore
        }
      },
    },
    server: {
      async call<T = unknown>(action: string, payload?: unknown): Promise<T> {
        const res = await apiFetch('/tools/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ toolId: meta.id, action, payload }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          result?: T;
          error?: string;
        };
        if (!res.ok || !data.ok) {
          throw new Error(data.error || `Server action "${action}" failed (${res.status})`);
        }
        return data.result as T;
      },
    },
    storage: {
      get<T>(key: string, fallback: T): T {
        try {
          const raw = localStorage.getItem(storagePrefix + key);
          return raw !== null ? (JSON.parse(raw) as T) : fallback;
        } catch {
          return fallback;
        }
      },
      set<T>(key: string, value: T): void {
        try {
          localStorage.setItem(storagePrefix + key, JSON.stringify(value));
        } catch {
          // ignore quota errors
        }
      },
    },
    log(action: string, detail?: unknown) {
      void apiFetch('/tools/log', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ toolId: meta.id, action, payload: detail }),
      }).catch(() => {});
    },
    ui: WEB_TOOL_UI,
  };
}

function ToolBody({
  meta,
  definition,
  expanded,
}: {
  meta: WebToolMeta;
  definition: WebToolDefinition;
  expanded: boolean;
}) {
  const ctx = useMemo(() => createToolContext(meta, expanded), [meta, expanded]);
  const Render = definition.render;
  return <Render {...ctx} />;
}

function ExpandableToolBody({
  meta,
  definition,
  onFixToolError,
  maxCollapsedPx = 76,
  initialShowAll = false,
  onCompactShowAll,
}: {
  meta: WebToolMeta;
  definition: WebToolDefinition;
  onFixToolError: (meta: WebToolMeta, errorText: string) => void;
  maxCollapsedPx?: number;
  initialShowAll?: boolean;
  onCompactShowAll?: () => void;
}) {
  const [showAll, setShowAll] = useState(initialShowAll);
  const [overflows, setOverflows] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => {
      setOverflows(el.scrollHeight > maxCollapsedPx + 4);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [showAll, meta.updatedAt, maxCollapsedPx]);

  const canExpand = overflows || Boolean(definition.expandable);

  return (
    <div className="vc-expandable-wrap">
      <div
        ref={bodyRef}
        className="vc-card-body"
        data-clamped={!showAll && overflows}
        data-expanded={showAll}
        style={!showAll && overflows ? { maxHeight: `${maxCollapsedPx}px` } : undefined}
      >
        <ToolErrorBoundary toolId={meta.id} meta={meta} onFixWithAgent={onFixToolError}>
          <ToolBody meta={meta} definition={definition} expanded={showAll} />
        </ToolErrorBoundary>
      </div>
      {canExpand && (
        <button
          type="button"
          className="vc-spoiler-btn"
          onClick={() => {
            if (onCompactShowAll) {
              onCompactShowAll();
            } else {
              setShowAll((v) => !v);
            }
          }}
        >
          <span>{showAll ? 'Show less' : 'Show all'}</span>
          {showAll ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>
      )}
    </div>
  );
}
export function WebToolRenderer({
  meta,
  definition,
  expanded = false,
  compactMode = false,
  onFixToolError,
}: {
  meta: WebToolMeta;
  definition: WebToolDefinition;
  expanded?: boolean;
  compactMode?: boolean;
  onFixToolError?: (meta: WebToolMeta, errorText: string) => void;
}) {
  const ctx = useMemo(() => createToolContext(meta, expanded), [meta, expanded]);
  return (
    <ToolErrorBoundary
      toolId={meta.id}
      meta={meta}
      onFixWithAgent={onFixToolError ?? (() => {})}
    >
      <>{compactMode && definition.compact ? definition.compact(ctx) : definition.render(ctx)}</>
    </ToolErrorBoundary>
  );
}

const SLOT_OPTIONS: Array<{ id: WebToolSlot; label: string; hint: string }> = [
  { id: 'none', label: 'Tools panel only', hint: 'Not pinned to chat' },
  { id: 'dock', label: 'Quick chip', hint: 'Popover chip next to Tools' },
  { id: 'above-composer', label: 'Bar above input', hint: 'Live strip above composer' },
  { id: 'plus-menu', label: 'Inside + menu', hint: 'Action in composer + menu' },
];

function SlotPinButton({
  toolId,
  currentSlot,
  onChange,
}: {
  toolId: string;
  currentSlot: WebToolSlot;
  onChange?: (toolId: string, slot: WebToolSlot) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);

  if (!onChange) return null;
  const isPinned = currentSlot !== 'none';

  return (
    <div className="vc-pin-wrap" ref={wrapRef}>
      <button
        type="button"
        className="vc-icon-btn vc-pin-btn"
        data-pinned={isPinned}
        title={isPinned ? `Pinned to: ${currentSlot} (click to change)` : 'Pin tool to chat slot'}
        aria-label="Pin tool to chat slot"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <Pin size={12} />
      </button>
      {open && (
        <div className="vc-slot-menu" role="menu" onClick={(e) => e.stopPropagation()}>
          <div className="vc-slot-menu-title">Chat slot</div>
          {SLOT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              role="menuitemradio"
              aria-checked={currentSlot === opt.id}
              className="vc-slot-menu-item"
              data-selected={currentSlot === opt.id}
              onClick={() => {
                onChange(toolId, opt.id);
                setOpen(false);
              }}
            >
              <span className="vc-slot-menu-item-text">
                <span className="vc-slot-menu-label">{opt.label}</span>
                <span className="vc-slot-menu-hint">{opt.hint}</span>
              </span>
              {currentSlot === opt.id && <Check size={12} className="vc-slot-menu-check" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface ToolsPanelProps {
  onNewTool: () => void;
  onEditTool: (meta: WebToolMeta) => void;
  onFixToolError: (meta: WebToolMeta, errorText: string) => void;
  onToolsCountChange?: (count: number) => void;
  highlightedToolId?: string | null;
  onClearHighlight?: () => void;
  onClose?: () => void;
  slots?: Record<string, WebToolSlot>;
  onSlotChange?: (toolId: string, slot: WebToolSlot) => void;
}

export function ToolsPanel({
  onNewTool,
  onEditTool,
  onFixToolError,
  onToolsCountChange,
  highlightedToolId,
  onClearHighlight,
  onClose,
  slots,
  onSlotChange,
}: ToolsPanelProps) {
  const [items, setItems] = useState<LoadedWebTool[]>(() => latestRegistry);
  const [order, setOrder] = useState<string[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [openToolIds, setOpenToolIds] = useState<Map<string, boolean>>(() => new Map());
  const [pendingDelete, setPendingDelete] = useState<LoadedWebTool | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const highlightHoveredRef = useRef(false);
  const highlightTimerRef = useRef<number | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const itemsWrapRef = useRef<HTMLDivElement | null>(null);
  const [hasFreeSpace, setHasFreeSpace] = useState(false);

  // Scroll newly created tool into view and auto-clear highlight after 5s (paused while hovered)
  useEffect(() => {
    if (!highlightedToolId) return;
    setSelectedCategory('All');
    const raf = requestAnimationFrame(() => {
      const el = listRef.current?.querySelector<HTMLElement>(
        `[data-tool-id="${CSS.escape(highlightedToolId)}"]`,
      );
      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });

    const startTimer = (ms: number) => {
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => {
        if (!highlightHoveredRef.current) {
          onClearHighlight?.();
        }
      }, ms);
    };
    startTimer(5000);

    return () => {
      cancelAnimationFrame(raf);
      if (highlightTimerRef.current) {
        window.clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
    };
  }, [highlightedToolId, onClearHighlight]);

  const toggleToolOpen = useCallback((id: string, showAllOnOpen = false) => {
    setOpenToolIds((prev) => {
      const next = new Map(prev);
      if (next.has(id)) next.delete(id);
      else next.set(id, showAllOnOpen);
      return next;
    });
  }, []);

  useEffect(() => {
    setItems(latestRegistry);
    const onRegistryUpdate = (next: LoadedWebTool[]) => setItems(next);
    registryListeners.add(onRegistryUpdate);
    apiFetch('/tools')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { order?: string[] } | null) => {
        if (data && Array.isArray(data.order)) {
          setOrder(data.order);
        }
      })
      .catch(() => {});
    return () => {
      registryListeners.delete(onRegistryUpdate);
    };
  }, []);

  const orderedItems = useMemo(() => {
    if (order.length === 0) return items;
    const idxMap = new Map(order.map((id, i) => [id, i]));
    return [...items].sort((a, b) => {
      const ia = idxMap.has(a.meta.id) ? idxMap.get(a.meta.id)! : Number.MAX_SAFE_INTEGER;
      const ib = idxMap.has(b.meta.id) ? idxMap.get(b.meta.id)! : Number.MAX_SAFE_INTEGER;
      if (ia !== ib) return ia - ib;
      return b.meta.updatedAt - a.meta.updatedAt;
    });
  }, [items, order]);

  const commitReorder = useCallback(
    (sourceId: string, targetId: string) => {
      if (!sourceId || !targetId || sourceId === targetId) return;
      const ids = orderedItems.map((i) => i.meta.id);
      const from = ids.indexOf(sourceId);
      const to = ids.indexOf(targetId);
      if (from === -1 || to === -1) return;
      ids.splice(from, 1);
      ids.splice(to, 0, sourceId);
      setOrder(ids);
      void apiFetch('/tools/order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ order: ids }),
      }).catch(() => {});
    },
    [orderedItems],
  );

  useEffect(() => {
    onToolsCountChange?.(items.length);
  }, [items.length, onToolsCountChange]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      const cat = item.definition?.category?.trim();
      if (cat) set.add(cat);
    }
    return Array.from(set).slice(0, 5);
  }, [items]);

  useEffect(() => {
    if (selectedCategory !== 'All' && !categories.includes(selectedCategory)) {
      setSelectedCategory('All');
    }
  }, [categories, selectedCategory]);

  useEffect(() => {
    if (!pendingDelete) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPendingDelete(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingDelete]);

  const filteredItems = useMemo(() => {
    if (selectedCategory === 'All') return orderedItems;
    return orderedItems.filter((item) => item.definition?.category?.trim() === selectedCategory);
  }, [orderedItems, selectedCategory]);

  // Show the dashed creation hint card only when there is enough free vertical space below the tools
  useEffect(() => {
    const listEl = listRef.current;
    const itemsEl = itemsWrapRef.current;
    if (!listEl || !itemsEl) {
      setHasFreeSpace(false);
      return;
    }
    const measure = () => {
      const freePx = listEl.clientHeight - itemsEl.offsetHeight - 40;
      setHasFreeSpace(freePx >= 124);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(listEl);
    ro?.observe(itemsEl);
    return () => ro?.disconnect();
  }, [filteredItems.length, openToolIds]);

  const handleToggleScope = useCallback(async (meta: WebToolMeta) => {
    const nextScope = meta.scope === 'local' ? 'shared' : 'local';
    await apiFetch('/tools/scope', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toolId: meta.id, scope: nextScope }),
    });
  }, []);

  const handleConfirmDelete = useCallback(async (meta: WebToolMeta) => {
    setPendingDelete(null);
    await apiFetch('/tools/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toolId: meta.id }),
    });
  }, []);

  return (
    <div className="vc-panel">
      <div className="vc-toolbar">
        <div className="vc-tabs" role="tablist" aria-label="Tool categories">
          {categories.length >= 2 ? (
            <>
              <button
                type="button"
                role="tab"
                aria-selected={selectedCategory === 'All'}
                className="vc-tab"
                data-active={selectedCategory === 'All'}
                onClick={() => setSelectedCategory('All')}
              >
                All
              </button>
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={selectedCategory === cat}
                  className="vc-tab"
                  data-active={selectedCategory === cat}
                  onClick={() => setSelectedCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </>
          ) : (
            <span className="vc-toolbar-title">
              <Wrench size={13} />
              <span>Project tools</span>
              {items.length > 0 && <span className="vc-toolbar-count">{items.length}</span>}
            </span>
          )}
        </div>

        <div className="vc-toolbar-right">
          <button type="button" className="vc-new-btn" onClick={onNewTool}>
            <Plus size={13} />
            <span>New tool</span>
          </button>
          {onClose && (
            <button
              type="button"
              className="vc-close-btn"
              onClick={onClose}
              title="Close Tools (Esc)"
              aria-label="Close tools"
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {filteredItems.length === 0 ? (
        <div className="vc-empty">
          <div className="vc-empty-icon">
            <Wrench size={20} />
          </div>
          <h3 className="vc-empty-title">No tools yet</h3>
          <p className="vc-empty-desc">
            Ask the agent to build custom dev tools for this project — theme switchers, mock auth
            states, data seeders, or live page inspectors.
          </p>
          <button type="button" className="vc-btn" data-variant="primary" data-size="md" onClick={onNewTool}>
            <Plus size={13} />
            <span>Create first tool</span>
          </button>
        </div>
      ) : (
        <div className="vc-list" ref={listRef}>
          <div className="vc-list-items" ref={itemsWrapRef}>
          {filteredItems.map((item) => {
            const { meta, definition } = item;
            if (!definition) {
              return (
                <div key={meta.id} className="vc-card">
                  <div className="vc-card-head">
                    <span className="vc-card-title">{meta.fileName}</span>
                    <button
                      type="button"
                      className="vc-btn"
                      data-variant="primary"
                      data-size="sm"
                      onClick={() =>
                        onFixToolError(meta, `Tool file ${meta.clientPath} does not export default defineTool(...)`)
                      }
                    >
                      Fix with Agent
                    </button>
                  </div>
                </div>
              );
            }

            const isOpen = openToolIds.has(meta.id);
            const dragProps = {
              draggable: true,
              'data-dragging': draggedId === meta.id,
              'data-drop-target': dropTargetId === meta.id && draggedId !== meta.id,
              onDragStart: (e: React.DragEvent) => {
                setDraggedId(meta.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', meta.id);
              },
              onDragOver: (e: React.DragEvent) => {
                if (!draggedId || draggedId === meta.id) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                setDropTargetId(meta.id);
              },
              onDragLeave: () => {
                if (dropTargetId === meta.id) setDropTargetId(null);
              },
              onDrop: (e: React.DragEvent) => {
                e.preventDefault();
                const src = draggedId || e.dataTransfer.getData('text/plain');
                setDraggedId(null);
                setDropTargetId(null);
                if (src) commitReorder(src, meta.id);
              },
              onDragEnd: () => {
                setDraggedId(null);
                setDropTargetId(null);
              },
            };

            const isJustCreated = highlightedToolId === meta.id;
            const highlightProps = isJustCreated
              ? {
                  'data-just-created': 'true',
                  onMouseEnter: () => {
                    highlightHoveredRef.current = true;
                    if (highlightTimerRef.current) {
                      window.clearTimeout(highlightTimerRef.current);
                      highlightTimerRef.current = null;
                    }
                  },
                  onMouseLeave: () => {
                    highlightHoveredRef.current = false;
                    highlightTimerRef.current = window.setTimeout(() => {
                      onClearHighlight?.();
                    }, 1800);
                  },
                }
              : {};

            const effectiveSlot = resolveToolSlot(item, slots);

            if (!isOpen) {
              return (
                <div
                  key={meta.id}
                  className="vc-compact-tile"
                  data-tool-id={meta.id}
                  title={
                    definition.description
                      ? `${definition.title} — ${definition.description}`
                      : definition.title
                  }
                  {...dragProps}
                  {...highlightProps}
                >
                  <div className="vc-compact-head">
                    <span className="vc-compact-head-left">
                      <span className="vc-drag-handle" aria-hidden="true" title="Drag to reorder">
                        <GripVertical size={12} />
                      </span>
                      <span className="vc-compact-label">{definition.title}</span>
                    </span>
                    <span className="vc-compact-head-actions">
                      <SlotPinButton
                        toolId={meta.id}
                        currentSlot={effectiveSlot}
                        onChange={onSlotChange}
                      />
                      <button
                        type="button"
                        className="vc-icon-btn vc-compact-more"
                        title={`${definition.title} — show panel & options`}
                        aria-label={`Show ${definition.title} panel`}
                        onClick={() => toggleToolOpen(meta.id)}
                      >
                        <MoreHorizontal size={13} />
                      </button>
                    </span>
                  </div>
                  <div className="vc-compact-controls">
                    <ExpandableToolBody
                      meta={meta}
                      definition={definition}
                      onFixToolError={onFixToolError}
                      maxCollapsedPx={34}
                      onCompactShowAll={() => toggleToolOpen(meta.id, true)}
                    />
                  </div>
                </div>
              );
            }

            return (
              <div
                key={meta.id}
                className="vc-card"
                data-tool-id={meta.id}
                {...dragProps}
                {...highlightProps}
              >
                <div className="vc-card-head">
                  <div className="vc-card-title-wrap">
                    <span className="vc-drag-handle" aria-hidden="true" title="Drag to reorder">
                      <GripVertical size={13} />
                    </span>
                    <span className="vc-card-title">{definition.title}</span>
                    <div className="vc-card-badges">
                      {meta.hasServer && (
                        <span className="vc-meta-pill" title={meta.serverPath}>
                          <Server size={10} />
                          <span>server</span>
                        </span>
                      )}
                      <button
                        type="button"
                        className="vc-meta-pill vc-scope-btn"
                        data-scope={meta.scope}
                        title={
                          meta.scope === 'shared'
                            ? 'Shared (tracked in git) — click to move to .vibeness/web-devtools/local/'
                            : 'Local (gitignored) — click to move to .vibeness/web-devtools/shared/'
                        }
                        onClick={() => void handleToggleScope(meta)}
                      >
                        {meta.scope === 'shared' ? <Globe size={10} /> : <Lock size={10} />}
                        <span>{meta.scope}</span>
                      </button>
                    </div>
                  </div>
                  <div className="vc-card-actions">
                    <SlotPinButton
                      toolId={meta.id}
                      currentSlot={effectiveSlot}
                      onChange={onSlotChange}
                    />
                    <button
                      type="button"
                      className="vc-icon-btn vc-icon-btn-danger"
                      title="Delete tool"
                      aria-label="Delete tool"
                      onClick={() => setPendingDelete(item)}
                    >
                      <Trash2 size={12} />
                    </button>
                    <button
                      type="button"
                      className="vc-icon-btn"
                      title="Edit with Agent"
                      aria-label="Edit tool"
                      onClick={() => onEditTool(meta)}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      className="vc-icon-btn"
                      title="Collapse card"
                      aria-label="Collapse tool"
                      onClick={() => toggleToolOpen(meta.id)}
                    >
                      <ChevronUp size={13} />
                    </button>
                  </div>
                </div>

                {definition.description && (
                  <p className="vc-card-desc">{definition.description}</p>
                )}

                <ExpandableToolBody
                  meta={meta}
                  definition={definition}
                  onFixToolError={onFixToolError}
                  initialShowAll={Boolean(openToolIds.get(meta.id))}
                />
              </div>
            );
          })}
          </div>

          {hasFreeSpace && (
            <button
              type="button"
              className="vc-free-hint"
              onClick={onNewTool}
            >
              <span className="vc-free-hint-icon" aria-hidden="true">
                <Sparkles size={15} />
              </span>
              <span className="vc-free-hint-title">Build any tool you imagine</span>
              <span className="vc-free-hint-desc">
                Ask the agent in chat to create a tool for any workflow — or edit any existing tool anytime.
              </span>
              <span className="vc-free-hint-cta">
                <Plus size={12} />
                <span>Create a tool</span>
              </span>
            </button>
          )}
        </div>
      )}

      {pendingDelete && (
        <div
          className="dt-modal-backdrop"
          role="presentation"
          onClick={() => setPendingDelete(null)}
        >
          <div
            className="dt-modal-card"
            role="alertdialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="dt-modal-title">Delete tool?</h2>
            <p className="dt-modal-body">
              “{pendingDelete.definition?.title || pendingDelete.meta.fileName}” ({pendingDelete.meta.clientPath}
              {pendingDelete.meta.serverPath ? ` + ${pendingDelete.meta.serverPath}` : ''}) will be
              deleted from disk.
            </p>
            <div className="dt-modal-actions">
              <button
                type="button"
                className="dt-modal-btn dt-modal-btn-cancel"
                onClick={() => setPendingDelete(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="dt-modal-btn dt-modal-btn-delete"
                onClick={() => void handleConfirmDelete(pendingDelete.meta)}
                autoFocus
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
