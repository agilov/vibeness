import { limitKind } from '@vibeness/protocol/acp';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AssistantRuntimeProvider,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  useExternalStoreRuntime,
  type AppendMessage,
  type ThreadMessageLike,
} from '@assistant-ui/react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Crosshair,
  FileCode,
  FileText,
  Link2,
  Mic,
  Music,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import { copyWhenReady } from '@vibeness/ui/clipboard';
import {
  PICKER_CHANNEL_NAME,
  type ChatMessage,
  type ChatPart,
  type EffortOption,
  type ElementContext,
  type FileAttachment,
  type ModeOption,
  type ModelOption,
  type PendingPermission,
  type PickerMessage,
  type PlanEntry,
  type ProviderStatus,
  type ServerEvent,
  type SessionStatus,
  type SlashCommandOption,
  type ThreadSummary,
  type UsageInfo,
  type UserMessageSegment,
  type WebToolMeta,
  type WebToolSlot,
  type TurnChanges,
} from '../core/types';
import { apiFetch, apiUrl } from './api';
import { elementChipParts, sourceOf } from './element-chip';
import { ChangesCard } from './components/ChangesCard';
import { ImageViewer, showImage } from './components/ImageViewer';
import { ActivityGroup } from './components/ActivityGroup';
import { MarkdownText } from './components/MarkdownText';
import { ProviderOnboarding } from './components/ProviderOnboarding';
import { PermissionCard } from './components/PermissionCard';
import { PlanCard } from './components/PlanCard';
import {
  RichChipComposer,
  type RichChipComposerHandle,
} from './components/RichChipComposer';
import { ToolCallCard } from './components/ToolCallCard';
import {
  ToolsPanel,
  getLatestWebTools,
  isWebToolsRegistryLoaded,
  resolveToolSlot,
  subscribeWebToolsRegistry,
  type LoadedWebTool,
} from './components/ToolsPanel';

const IS_MAC =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
const MOD_HINT = IS_MAC ? '⌘+Click' : 'Ctrl+Click';

const EMPTY_CONTEXTS: ElementContext[] = [];
const EMPTY_ATTACHMENTS: FileAttachment[] = [];
const EMPTY_PARTS: ChatPart[] = [];

const PART_COMPONENTS = {
  Text: MarkdownText,
  Reasoning: ReasoningBlock,
  tools: {
    Fallback: ToolCallCard,
  },
};

function toThreadMessageLike(msg: ChatMessage): ThreadMessageLike {
  const content: Exclude<ThreadMessageLike['content'], string> = msg.parts.map((part) => {
    if (part.type === 'text') {
      return { type: 'text' as const, text: part.text };
    }
    if (part.type === 'reasoning') {
      return { type: 'reasoning' as const, text: part.text };
    }
    return {
      type: 'tool-call' as const,
      toolCallId: part.toolCallId,
      toolName: part.toolName,
      args: part.args as Record<string, never>,
      argsText: part.argsText,
      result: part.result,
      artifact: part.diffs?.length ? { diffs: part.diffs } : undefined,
      isError: part.isError,
    };
  });

  return {
    id: msg.id,
    role: msg.role,
    createdAt: new Date(msg.createdAt),
    content: content.length > 0 ? content : [{ type: 'text', text: '' }],
    status:
      msg.role === 'assistant'
        ? msg.status === 'running'
          ? { type: 'running' }
          : msg.status === 'error'
            ? { type: 'incomplete', reason: 'error' }
            : { type: 'complete', reason: 'stop' }
        : undefined,
    metadata: {
      custom: {
        contexts: msg.contexts,
        segments: msg.segments,
        attachments: msg.attachments,
        rawParts: msg.parts,
        failure: msg.failure,
        plan: msg.plan,
        changes: msg.changes,
        startedAt: msg.createdAt,
        finishedAt: msg.finishedAt,
      },
    },
  };
}

function formatVoiceDuration(sec: number): string {
  const s = Math.max(1, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function ReasoningBlock({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <details className="dt-reasoning">
      <summary className="dt-reasoning-summary">Thinking</summary>
      <div className="dt-reasoning-body">{text}</div>
    </details>
  );
}

function ElementChip({ context }: { context: ElementContext }) {
  const { name, where } = elementChipParts(context);
  return (
    <span
      className="dt-msg-inline-chip dt-element-chip"
      title={`${sourceOf(context) ?? context.selector}\n${context.htmlSnippet}`}
    >
      <Crosshair size={11} className="dt-element-chip-icon" />
      <span className="dt-element-chip-name">{name}</span>
      {where && <span className="dt-element-chip-where">{where}</span>}
    </span>
  );
}

function UserMessage() {
  const segments = useAuiState(
    (s) => s.message.metadata?.custom?.segments as UserMessageSegment[] | undefined,
  );
  const rawContexts = useAuiState(
    (s) => s.message.metadata?.custom?.contexts as ElementContext[] | undefined,
  );
  const rawAttachments = useAuiState(
    (s) => s.message.metadata?.custom?.attachments as FileAttachment[] | undefined,
  );
  const contexts = rawContexts ?? EMPTY_CONTEXTS;
  const attachments = rawAttachments ?? EMPTY_ATTACHMENTS;

  return (
    <MessagePrimitive.Root className="dt-msg dt-msg-user">
      {attachments.length > 0 && (
        <div className="dt-msg-attachments">
          {attachments.map((att) => (
            <div key={att.id} className="dt-att-chip" title={`${att.name} (${att.mimeType})`}>
              {att.kind === 'image' && att.data ? (
                <img
                  className="dt-att-thumb dt-image-opens"
                  src={`data:${att.mimeType};base64,${att.data}`}
                  alt={att.name}
                  onClick={() => showImage(`data:${att.mimeType};base64,${att.data}`, att.name)}
                />
              ) : att.kind === 'audio' ? (
                <Music size={12} className="dt-att-icon" />
              ) : (
                <FileText size={12} className="dt-att-icon" />
              )}
              <span className="dt-att-name">{att.name}</span>
            </div>
          ))}
        </div>
      )}
      {segments && segments.length > 0 ? (
        <div className="dt-msg-bubble dt-msg-bubble-user dt-msg-inline-flow">
          {segments.map((seg, idx) =>
            seg.type === 'text' ? (
              <span key={idx}>{seg.text}</span>
            ) : seg.type === 'file' ? (
              <span
                key={seg.attachment.id + '_' + idx}
                className={
                  seg.attachment.kind === 'audio' && typeof seg.attachment.durationSec === 'number'
                    ? 'dt-msg-inline-chip dt-inline-voice-chip'
                    : 'dt-msg-inline-chip dt-msg-inline-file-chip'
                }
                title={`${seg.attachment.name} (${seg.attachment.mimeType})`}
                {...(seg.attachment.kind === 'image' && seg.attachment.data
                  ? {
                      role: 'button',
                      'data-opens-image': 'true',
                      onClick: () =>
                        showImage(
                          `data:${seg.attachment.mimeType};base64,${seg.attachment.data}`,
                          seg.attachment.name,
                        ),
                    }
                  : {})}
              >
                {seg.attachment.kind === 'image' && seg.attachment.data ? (
                  <img
                    className="dt-inline-file-thumb"
                    src={`data:${seg.attachment.mimeType};base64,${seg.attachment.data}`}
                    alt={seg.attachment.name}
                  />
                ) : seg.attachment.kind === 'audio' && typeof seg.attachment.durationSec === 'number' ? (
                  <Mic size={11} />
                ) : seg.attachment.kind === 'audio' ? (
                  <Music size={11} />
                ) : (
                  <FileText size={11} />
                )}
                <span>
                  {seg.attachment.kind === 'audio' && typeof seg.attachment.durationSec === 'number'
                    ? `Voice · ${formatVoiceDuration(seg.attachment.durationSec)}`
                    : seg.attachment.name}
                </span>
              </span>
            ) : seg.type === 'mention' ? (
              <span
                key={seg.file.id + '_' + idx}
                className="dt-msg-inline-chip dt-inline-mention-chip"
                title={seg.file.path}
              >
                <FileCode size={11} />
                <span>@{seg.file.name}</span>
              </span>
            ) : (
              <ElementChip key={seg.context.id + '_' + idx} context={seg.context} />
            ),
          )}
        </div>
      ) : (
        <>
          {contexts.length > 0 && (
            <div className="dt-msg-contexts">
              {contexts.map((ctx) => (
                <span
                  key={ctx.id}
                  className="dt-context-badge"
                  title={`${ctx.selector}\n${ctx.htmlSnippet}`}
                >
                  <Crosshair size={11} />
                  <span>
                    {ctx.reactComponent ? `<${ctx.reactComponent}>` : `<${ctx.tagName.toLowerCase()}>`}
                  </span>
                  <code>{ctx.selector}</code>
                </span>
              ))}
            </div>
          )}
          <div className="dt-msg-bubble dt-msg-bubble-user">
            <MessagePrimitive.Parts />
          </div>
        </>
      )}
    </MessagePrimitive.Root>
  );
}

type RenderChunk =
  | { kind: 'text'; index: number }
  | { kind: 'activity'; indices: number[]; parts: ChatPart[] };

function groupAssistantParts(parts: ChatPart[]): RenderChunk[] {
  const chunks: RenderChunk[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (part.type === 'text') {
      if (part.text.trim().length > 0) {
        chunks.push({ kind: 'text', index: i });
      }
    } else {
      const prev = chunks[chunks.length - 1];
      if (prev && prev.kind === 'activity') {
        prev.indices.push(i);
        prev.parts.push(part);
      } else {
        chunks.push({ kind: 'activity', indices: [i], parts: [part] });
      }
    }
  }
  return chunks;
}

function AssistantMessage({ status, threadId }: { status: SessionStatus; threadId: string | null }) {
  const messageId = useAuiState((s) => s.message.id);
  const changes = useAuiState((s) => s.message.metadata?.custom?.changes as TurnChanges | undefined);
  const isRunning = useAuiState((s) => s.message.status?.type === 'running');
  const rawParts = useAuiState(
    (s) => s.message.metadata?.custom?.rawParts as ChatPart[] | undefined,
  );
  const startedAt = useAuiState(
    (s) => (s.message.metadata?.custom?.startedAt as number | undefined) ?? 0,
  );
  const finishedAt = useAuiState(
    (s) => s.message.metadata?.custom?.finishedAt as number | undefined,
  );
  const plan = useAuiState(
    (s) => s.message.metadata?.custom?.plan as PlanEntry[] | undefined,
  );

  const failure = useAuiState((s) => s.message.metadata?.custom?.failure as string | undefined);
  const parts = rawParts ?? EMPTY_PARTS;
  const chunks = useMemo(() => groupAssistantParts(parts), [parts]);
  const hasAnyActivity = chunks.some((c) => c.kind === 'activity');
  const hasAnyText = chunks.some((c) => c.kind === 'text');

  return (
    <MessagePrimitive.Root className="dt-msg dt-msg-assistant">
      <div className="dt-msg-assistant-body">
        {plan && plan.length > 0 && <PlanCard entries={plan} isRunning={isRunning} />}
        {chunks.map((chunk, cIdx) => {
          if (chunk.kind === 'text') {
            return (
              <MessagePrimitive.PartByIndex
                key={`t_${chunk.index}`}
                index={chunk.index}
                components={PART_COMPONENTS}
              />
            );
          }

          const isLastChunk = cIdx === chunks.length - 1;
          return (
            <ActivityGroup
              key={`a_${chunk.indices[0]}`}
              parts={chunk.parts}
              isRunning={isRunning && isLastChunk}
              startedAt={startedAt || Date.now()}
              finishedAt={finishedAt}
            >
              {chunk.indices.map((partIdx) => (
                <MessagePrimitive.PartByIndex
                  key={`p_${partIdx}`}
                  index={partIdx}
                  components={PART_COMPONENTS}
                />
              ))}
            </ActivityGroup>
          );
        })}

        {failure && <div className="dt-error-banner" data-kind={limitKind(failure)}>{failure}</div>}
        {isRunning && !hasAnyActivity && !hasAnyText && !(plan && plan.length > 0) && (
          <div className="dt-activity-standalone">
            <span className="dt-activity-dots" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </span>
            <span>
              {status === 'starting'
                ? 'Starting agy acp…'
                : status === 'waiting_permission'
                  ? 'Waiting for approval…'
                  : 'Thinking…'}
            </span>
          </div>
        )}
        {changes && !isRunning && <ChangesCard threadId={threadId} messageId={messageId} changes={changes} />}
      </div>
    </MessagePrimitive.Root>
  );
}

interface QueuedMessage {
  id: string;
  segments: UserMessageSegment[];
}

function formatQueuedPreview(segments: UserMessageSegment[]): string {
  return segments
    .map((s) => {
      if (s.type === 'text') return s.text;
      if (s.type === 'file') return `[${s.attachment.name}]`;
      if (s.type === 'mention') return `@${s.file.path}`;
      return `[${s.context.reactComponent ? `<${s.context.reactComponent}>` : s.context.selector}]`;
    })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function getQueuedThumbnail(segments: UserMessageSegment[]): { src: string; alt: string } | null {
  for (const s of segments) {
    if (s.type === 'file' && s.attachment.kind === 'image' && s.attachment.data) {
      return {
        src: `data:${s.attachment.mimeType};base64,${s.attachment.data}`,
        alt: s.attachment.name,
      };
    }
  }
  return null;
}

const THREAD_STORAGE_KEY = '__vibeness_web_thread_id__';

function readStoredThreadId(): string | null {
  try {
    return sessionStorage.getItem(THREAD_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function writeStoredThreadId(id: string | null): void {
  try {
    if (id) sessionStorage.setItem(THREAD_STORAGE_KEY, id);
    else sessionStorage.removeItem(THREAD_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return 'now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

const VIEW_STORAGE_KEY = '__vibeness_web_active_view__';

export function DevToolsChatApp() {
  const [activeView, setActiveView] = useState<'chat' | 'tools'>(() => {
    try {
      return sessionStorage.getItem(VIEW_STORAGE_KEY) === 'tools' ? 'tools' : 'chat';
    } catch {
      return 'chat';
    }
  });
  useEffect(() => {
    try {
      sessionStorage.setItem(VIEW_STORAGE_KEY, activeView);
    } catch {
      // ignore storage errors
    }
  }, [activeView]);
  const [hasNewTool, setHasNewTool] = useState(false);
  const [highlightedToolId, setHighlightedToolId] = useState<string | null>(null);
  const [allTools, setAllTools] = useState<LoadedWebTool[]>(() => getLatestWebTools());
  const [toolSlots, setToolSlots] = useState<Record<string, WebToolSlot>>({});
  const [newToolToast, setNewToolToast] = useState<{
    toolId: string;
    title: string;
    description?: string;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastPausedRef = useRef(false);
  const activeViewRef = useRef<'chat' | 'tools'>(activeView);
  activeViewRef.current = activeView;
  const knownToolIdsRef = useRef<Set<string>>(
    new Set(getLatestWebTools().map((t) => t.meta.id)),
  );

  const scheduleHideNewToolToast = useCallback((ms: number) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      if (!toastPausedRef.current) {
        setNewToolToast(null);
      }
    }, ms);
  }, []);

  const handlePauseNewToolToast = useCallback(
    (paused: boolean) => {
      toastPausedRef.current = paused;
      if (paused) {
        if (toastTimerRef.current) {
          window.clearTimeout(toastTimerRef.current);
          toastTimerRef.current = null;
        }
      } else {
        scheduleHideNewToolToast(2000);
      }
    },
    [scheduleHideNewToolToast],
  );

  // Load persisted slot pins from .vibeness/devtools/local/settings.json
  useEffect(() => {
    apiFetch('/tools')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { slots?: Record<string, WebToolSlot> } | null) => {
        if (data?.slots && typeof data.slots === 'object') {
          setToolSlots(data.slots);
        }
      })
      .catch(() => {});
  }, []);

  const handleSlotChange = useCallback((toolId: string, slot: WebToolSlot) => {
    setToolSlots((prev) => ({ ...prev, [toolId]: slot }));
    void apiFetch('/tools/slot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toolId, slot }),
    });
  }, []);

  const handleOpenTools = useCallback((toolId?: string) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setNewToolToast(null);
    setHasNewTool(false);
    setThreadsOpen(false);
    if (toolId) {
      setHighlightedToolId(toolId);
      setActiveView('tools');
    } else {
      setActiveView((prev) => (prev === 'tools' ? 'chat' : 'tools'));
    }
  }, []);

  const dockSlotTools = useMemo(
    () => allTools.filter((t) => t.definition && resolveToolSlot(t, toolSlots) === 'dock'),
    [allTools, toolSlots],
  );
  const aboveComposerTools = useMemo(
    () => allTools.filter((t) => t.definition && resolveToolSlot(t, toolSlots) === 'above-composer'),
    [allTools, toolSlots],
  );
  const plusMenuTools = useMemo(
    () => allTools.filter((t) => t.definition && resolveToolSlot(t, toolSlots) === 'plus-menu'),
    [allTools, toolSlots],
  );

  // Detect newly created Vibeness Web DevTools tools live (and across Vite full-reloads via sessionStorage)
  useEffect(() => {
    const KNOWN_KEY = '__vibeness_web_known_tool_ids__';
    const notifyIfNew = (nextTools: ReturnType<typeof getLatestWebTools>, prevSet: Set<string>) => {
      const added = nextTools.filter((t) => !prevSet.has(t.meta.id));
      const nextSet = new Set(nextTools.map((t) => t.meta.id));
      knownToolIdsRef.current = nextSet;
      try {
        sessionStorage.setItem(KNOWN_KEY, JSON.stringify([...nextSet]));
      } catch {}
      if (added.length === 0) return;

      const newest = added[added.length - 1];
      setHighlightedToolId(newest.meta.id);

      if (activeViewRef.current !== 'tools') {
        setHasNewTool(true);
        setNewToolToast({
          toolId: newest.meta.id,
          title: newest.definition?.title || newest.meta.id,
          description: newest.definition?.description || '',
        });
        scheduleHideNewToolToast(5000);
      }
    };

    const handleInitial = (initialTools: ReturnType<typeof getLatestWebTools>) => {
      setAllTools(initialTools);
      try {
        const stored = sessionStorage.getItem(KNOWN_KEY);
        if (stored) {
          const prev = new Set<string>(JSON.parse(stored) as string[]);
          notifyIfNew(initialTools, prev);
        } else {
          knownToolIdsRef.current = new Set(initialTools.map((t) => t.meta.id));
          sessionStorage.setItem(KNOWN_KEY, JSON.stringify([...knownToolIdsRef.current]));
        }
      } catch {
        knownToolIdsRef.current = new Set(initialTools.map((t) => t.meta.id));
      }
    };

    if (isWebToolsRegistryLoaded()) {
      handleInitial(getLatestWebTools());
    }

    return subscribeWebToolsRegistry((nextTools, isInitial) => {
      setAllTools(nextTools);
      if (isInitial) {
        handleInitial(nextTools);
      } else {
        notifyIfNew(nextTools, knownToolIdsRef.current);
      }
    });
  }, [scheduleHideNewToolToast]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(() => readStoredThreadId());
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [threadsOpen, setThreadsOpen] = useState(false);
  const [pendingDeleteThread, setPendingDeleteThread] = useState<ThreadSummary | null>(null);
  const [editingThreadId, setEditingThreadId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  const [providerId, setProviderId] = useState('agy');
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [hasChosenHarness, setHasChosenHarness] = useState<boolean>(true);
  const [setupFromPicker, setSetupFromPicker] = useState(false);
  const [showOnboardingOverride, setShowOnboardingOverride] = useState(false);
  const initialProvidersLoadedRef = useRef(false);
  const [cwd, setCwd] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [queuedMessages, setQueuedMessages] = useState<QueuedMessage[]>([]);
  const [status, setStatus] = useState<SessionStatus>('idle');
  const [isRunning, setIsRunning] = useState(false);
  const [model, setModel] = useState<string | null>(null);
  const [availableModels, setAvailableModels] = useState<ModelOption[]>([]);
  const [effort, setEffort] = useState<string | null>(null);
  const [availableEfforts, setAvailableEfforts] = useState<EffortOption[]>([]);
  const [mode, setMode] = useState<string>('auto');
  const [availableModes, setAvailableModes] = useState<ModeOption[]>([]);
  const [availableCommands, setAvailableCommands] = useState<SlashCommandOption[]>([]);
  const [usage, setUsage] = useState<UsageInfo | null>(null);
  const [pendingPermissions, setPendingPermissions] = useState<PendingPermission[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  const requesterIdRef = useRef<string>(
    `frame_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
  );
  const tabIdRef = useRef<string | undefined>(
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('tabId') || undefined
      : undefined,
  );
  const activeThreadIdRef = useRef<string | null>(activeThreadId);
  activeThreadIdRef.current = activeThreadId;
  const messagesCountRef = useRef<number>(messages.length);
  messagesCountRef.current = messages.length;
  const isRunningRef = useRef<boolean>(isRunning);
  isRunningRef.current = isRunning;

  const composerRef = useRef<RichChipComposerHandle | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const threadsPopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const es = new EventSource(apiUrl('/events', { threadId: activeThreadId || undefined }));

    es.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data) as ServerEvent;
        if (parsed.type === 'threads') {
          setThreads(parsed.data.threads);
          if (parsed.data.activeThreadId && parsed.data.activeThreadId !== activeThreadIdRef.current) {
            writeStoredThreadId(parsed.data.activeThreadId);
            setActiveThreadId(parsed.data.activeThreadId);
          }
        } else if (parsed.type === 'moved') {
          if (parsed.data.threadId === activeThreadIdRef.current) {
            writeStoredThreadId(parsed.data.nextThreadId);
            setActiveThreadId(parsed.data.nextThreadId);
            setQueuedMessages([]);
          }
        } else if (parsed.type === 'snapshot') {
          setProviderId(parsed.data.providerId);
          setCwd(parsed.data.cwd);
          setMessages(parsed.data.messages);
          setStatus(parsed.data.status);
          setIsRunning(parsed.data.isRunning);
          setModel(parsed.data.model);
          setAvailableModels(parsed.data.availableModels);
          setEffort(parsed.data.effort ?? null);
          setAvailableEfforts(parsed.data.availableEfforts ?? []);
          setMode(parsed.data.mode);
          setAvailableModes(parsed.data.availableModes);
          setAvailableCommands(parsed.data.availableCommands);
          setUsage(parsed.data.usage);
          setPendingPermissions(parsed.data.pendingPermissions);
          setError(parsed.data.error);
        } else if (parsed.type === 'message_upsert') {
          setMessages((prev) => {
            const idx = prev.findIndex((m) => m.id === parsed.data.id);
            if (idx === -1) return [...prev, parsed.data];
            const next = [...prev];
            next[idx] = parsed.data;
            return next;
          });
        } else if (parsed.type === 'status') {
          setProviderId(parsed.data.providerId);
          setCwd(parsed.data.cwd);
          setStatus(parsed.data.status);
          setIsRunning(parsed.data.isRunning);
          setModel(parsed.data.model);
          setAvailableModels(parsed.data.availableModels);
          setEffort(parsed.data.effort ?? null);
          setAvailableEfforts(parsed.data.availableEfforts ?? []);
          setMode(parsed.data.mode);
          setAvailableModes(parsed.data.availableModes);
          setAvailableCommands(parsed.data.availableCommands);
          setUsage(parsed.data.usage);
          setPendingPermissions(parsed.data.pendingPermissions);
          setError(parsed.data.error);
        }
      } catch {
        // ignore malformed frames
      }
    };

    return () => {
      es.close();
    };
  }, [activeThreadId]);

  const handleSelectThread = useCallback((threadId: string) => {
    writeStoredThreadId(threadId);
    setActiveThreadId(threadId);
    setQueuedMessages([]);
    setEditingThreadId(null);
    setThreadsOpen(false);
    requestAnimationFrame(() => composerRef.current?.focus());
  }, []);

  const handleRenameThread = useCallback(async (threadId: string, title: string) => {
    setEditingThreadId(null);
    const cleaned = title.replace(/\s+/g, ' ').trim();
    if (!cleaned) return;
    const res = await apiFetch('/threads/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId, title: cleaned }),
    });
    if (res.ok) {
      const data = (await res.json()) as { threads?: ThreadSummary[] };
      if (data.threads) setThreads(data.threads);
    }
  }, []);

  const handleCreateThread = useCallback(async () => {
    setThreadsOpen(false);
    // If already on a clean empty idle thread, just focus the composer
    if (messagesCountRef.current === 0 && !isRunningRef.current && activeThreadIdRef.current) {
      requestAnimationFrame(() => composerRef.current?.focus());
      return;
    }
    const res = await apiFetch('/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fromThreadId: activeThreadIdRef.current || undefined,
        tabId: tabIdRef.current,
      }),
    });
    if (res.ok) {
      const data = (await res.json()) as { threadId?: string; threads?: ThreadSummary[] };
      if (data.threads) setThreads(data.threads);
      if (data.threadId) {
        writeStoredThreadId(data.threadId);
        setActiveThreadId(data.threadId);
        setQueuedMessages([]);
        requestAnimationFrame(() => composerRef.current?.focus());
      }
    }
  }, []);

  /** Continues a chat from Vibeness, Claude Code or Codex here. */
  const handleOpenLink = useCallback(async (link: string) => {
    setError(null);
    const res = await apiFetch('/threads/open-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ link, tabId: tabIdRef.current }),
    });
    const data = (await res.json()) as { threadId?: string; threads?: ThreadSummary[]; error?: string };
    if (!data.threadId || !data.threads) {
      setError(data.error ?? 'Could not open this chat');
      return;
    }
    setThreads(data.threads);
    writeStoredThreadId(data.threadId);
    setActiveThreadId(data.threadId);
    setQueuedMessages([]);
    requestAnimationFrame(() => composerRef.current?.focus());
  }, []);

  /** Copies a link that moves the chat to Vibeness, or takes it back. */
  const offerThread = useCallback(async (threadId: string, offer: boolean) => {
    const request = async () => {
      const res = await apiFetch(offer ? '/threads/offer' : '/threads/withdraw', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threadId }),
      });
      const data = (await res.json()) as { link?: string; threads?: ThreadSummary[]; error?: string };
      if (!data.threads) throw new Error(data.error ?? 'Could not move this chat');
      setThreads(data.threads);
      return data.link ?? '';
    };
    setError(null);
    try {
      await (offer ? copyWhenReady(request()) : request());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleDeleteThread = useCallback(async (threadId: string) => {
    setPendingDeleteThread(null);
    const res = await apiFetch('/threads/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId }),
    });
    if (res.ok) {
      const data = (await res.json()) as { nextThreadId?: string; threads?: ThreadSummary[] };
      if (data.threads) {
        setThreads(data.threads);
        if (data.threads.length <= 1) setThreadsOpen(false);
      }
      if (threadId === activeThreadIdRef.current && data.nextThreadId) {
        writeStoredThreadId(data.nextThreadId);
        setActiveThreadId(data.nextThreadId);
        setQueuedMessages([]);
      }
    }
  }, []);

  // Listen to header buttons in the parent floating shell
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!e.data || typeof e.data !== 'object') return;
      if (e.data.type === 'vibeness-web:toggle-tools-view') {
        setThreadsOpen(false);
        setActiveView((prev) => {
          const next = prev === 'chat' ? 'tools' : 'chat';
          if (next === 'tools') setHasNewTool(false);
          return next;
        });
      } else if (e.data.type === 'vibeness-web:open-tool') {
        setThreadsOpen(false);
        setActiveView('tools');
        setHasNewTool(false);
        if (typeof e.data.toolId === 'string' && e.data.toolId) {
          setHighlightedToolId(e.data.toolId);
        }
      } else if (e.data.type === 'vibeness-web:toggle-threads') {
        setActiveView('chat');
        setThreadsOpen((prev) => !prev);
      } else if (e.data.type === 'vibeness-web:new-thread') {
        setActiveView('chat');
        void handleCreateThread();
      } else if (e.data.type === 'vibeness-web:rename-thread' && typeof e.data.title === 'string') {
        if (activeThreadIdRef.current) {
          void handleRenameThread(activeThreadIdRef.current, e.data.title);
        }
      } else if (e.data.type === 'vibeness-web:request-delete-thread') {
        setThreadsOpen(false);
        const current = threads.find((t) => t.id === activeThreadIdRef.current) ?? null;
        if (current) setPendingDeleteThread(current);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [handleCreateThread, handleRenameThread, threads]);

  // Sync title, mode, status badge & visibility back to parent floating window header
  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? null,
    [threads, activeThreadId],
  );
  const headerMode: 'static' | 'single' | 'multi' = useMemo(() => {
    if (threads.length > 1) return 'multi';
    if (threads.length === 1 && (threads[0].messageCount > 0 || threads[0].isRunning)) {
      return 'single';
    }
    return 'static';
  }, [threads]);
  const showNewBtn = messages.length > 0 || isRunning;

  // Ordered list with active session always pinned at the very top
  const orderedThreads = useMemo(() => {
    if (!activeThreadId) return threads;
    const active = threads.find((t) => t.id === activeThreadId);
    const rest = threads.filter((t) => t.id !== activeThreadId);
    return active ? [active, ...rest] : threads;
  }, [threads, activeThreadId]);

  useEffect(() => {
    if (headerMode !== 'multi' && threadsOpen) {
      setThreadsOpen(false);
    }
  }, [headerMode, threadsOpen]);

  // Highlight the Tools button when the agent creates/updates a tool while in Chat view
  useEffect(() => {
    return subscribeWebToolsRegistry((_next, isInitial) => {
      if (isInitial) return;
      setActiveView((curr) => {
        if (curr === 'chat') setHasNewTool(true);
        return curr;
      });
    });
  }, []);

  useEffect(() => {
    const otherThreads = threads.filter((t) => t.id !== activeThreadId);
    const runningCount = otherThreads.filter((t) => t.isRunning).length;
    const waitingCount = otherThreads.filter((t) => t.pendingPermissionCount > 0).length;
    try {
      window.parent?.postMessage(
        {
          type: 'vibeness-web:threads-badge',
          headerMode,
          showNewBtn,
          toolsViewOpen: activeView === 'tools',
          hasNewTool,
          activeTitle: activeThread?.title || 'Vibeness Web DevTools',
          count: threads.length,
          runningCount,
          waitingCount,
          popoverOpen: threadsOpen,
        },
        '*',
      );
    } catch {
      // ignore
    }
  }, [threads, activeThreadId, activeThread, threadsOpen, headerMode, showNewBtn, activeView, hasNewTool]);

  // Close threads popover on outside click or Escape
  useEffect(() => {
    if (!threadsOpen) {
      setEditingThreadId(null);
      return;
    }
    const onPointerDown = (e: PointerEvent) => {
      if (threadsPopoverRef.current && !threadsPopoverRef.current.contains(e.target as Node)) {
        setThreadsOpen(false);
        setEditingThreadId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingThreadId) {
          setEditingThreadId(null);
        } else {
          setThreadsOpen(false);
        }
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [threadsOpen, editingThreadId]);

  // Close delete confirmation modal on Escape
  useEffect(() => {
    if (!pendingDeleteThread) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPendingDeleteThread(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingDeleteThread]);

  // Panel-level fold shortcuts: Cmd+. / Ctrl+. always toggles fold; Esc folds when no popup/modal is open
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
      if (mod && !e.altKey && !e.shiftKey && e.code === 'Period') {
        e.preventDefault();
        try {
          window.parent?.postMessage({ type: 'vibeness-web:toggle-fold' }, window.location.origin);
        } catch {
          // ignore
        }
        return;
      }

      if (e.key === 'Escape' && !e.defaultPrevented && !threadsOpen && !pendingDeleteThread) {
        if (activeView === 'tools') {
          const innerOverlay = document.querySelector(
            '[role="menu"], [role="listbox"], [role="alertdialog"]',
          );
          if (innerOverlay) return;
          e.preventDefault();
          setActiveView('chat');
          return;
        }
        // Don't fold if any popover, dialog, autocomplete listbox, or confirmation dialog is open
        const openOverlay = document.querySelector(
          '[role="menu"], [role="listbox"], [role="alertdialog"], [role="dialog"]',
        );
        if (openOverlay) return;
        try {
          window.parent?.postMessage({ type: 'vibeness-web:fold' }, window.location.origin);
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [threadsOpen, pendingDeleteThread, activeView]);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(PICKER_CHANNEL_NAME);
    channelRef.current = ch;

    ch.onmessage = (event: MessageEvent<PickerMessage>) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'picker:picked' && msg.requesterId === requesterIdRef.current) {
        setPicking(false);
        requestAnimationFrame(() => {
          composerRef.current?.insertElementsAtCursor(msg.contexts);
        });
      } else if (msg.type === 'picker:cancelled' && msg.requesterId === requesterIdRef.current) {
        setPicking(false);
        requestAnimationFrame(() => {
          composerRef.current?.focus();
        });
      }
    };

    return () => {
      ch.postMessage({
        type: 'picker:stop',
        requesterId: requesterIdRef.current,
      } satisfies PickerMessage);
      ch.close();
      channelRef.current = null;
    };
  }, []);

  const togglePicker = useCallback(() => {
    const ch = channelRef.current;
    if (!ch) return;
    setPicking((prev) => {
      const next = !prev;
      ch.postMessage(
        next
          ? ({
              type: 'picker:start',
              requesterId: requesterIdRef.current,
              tabId: tabIdRef.current,
            } satisfies PickerMessage)
          : ({
              type: 'picker:stop',
              requesterId: requesterIdRef.current,
              tabId: tabIdRef.current,
            } satisfies PickerMessage),
      );
      return next;
    });
  }, []);

  const handleCapturePageScreenshot = useCallback(() => {
    try {
      window.parent?.postMessage(
        { type: 'vibeness-web:capture-page-screenshot' },
        window.location.origin,
      );
    } catch {
      // ignore
    }
  }, []);

  const handleCaptureAreaScreenshot = useCallback(() => {
    try {
      window.parent?.postMessage(
        { type: 'vibeness-web:capture-area-screenshot' },
        window.location.origin,
      );
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const data = e.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'vibeness-web:screenshot-captured' && data.attachment) {
        setActiveView('chat');
        requestAnimationFrame(() => {
          composerRef.current?.insertAttachmentAtCursor(data.attachment as FileAttachment);
        });
      } else if (data.type === 'vibeness-web:screenshot-error' && typeof data.error === 'string') {
        setError(`Screenshot failed: ${data.error}`);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const sendSegments = useCallback(
    async (segments: UserMessageSegment[], attachments: FileAttachment[] = []) => {
      setError(null);
      try {
        window.parent?.postMessage({ type: 'vibeness-web:claim-active' }, window.location.origin);
      } catch {
        // Ignore cross-origin parent errors if embedded differently
      }
      const res = await apiFetch('/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threadId: activeThreadIdRef.current || undefined,
          segments,
          attachments,
          tabId: tabIdRef.current,
        }),
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error || `Request failed (${res.status})`);
        // It was not sent, so it must not be lost.
        composerRef.current?.loadSegments(segments);
      }
    },
    [],
  );

  const handlePermissionRespond = useCallback(
    async (requestId: string, optionId?: string, cancelled = false) => {
      await apiFetch('/permission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threadId: activeThreadIdRef.current || undefined,
          requestId,
          optionId,
          cancelled,
        }),
      });
    },
    [],
  );

  const handleModelChange = useCallback(async (modelId: string) => {
    await apiFetch('/model', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        threadId: activeThreadIdRef.current || undefined,
        modelId,
      }),
    });
  }, []);

  const handleEffortChange = useCallback(async (effortId: string) => {
    setEffort(effortId);
    try {
      await apiFetch('/effort', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threadId: activeThreadIdRef.current || undefined,
          effortId,
        }),
      });
    } catch {
      // ignore
    }
  }, []);

  const handleModeChange = useCallback(async (modeId: string) => {
    await apiFetch('/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        threadId: activeThreadIdRef.current || undefined,
        modeId,
      }),
    });
  }, []);

  const handleNew = useCallback(
    async (message: AppendMessage) => {
      const text = message.content
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => p.text)
        .join('\n')
        .trim();
      if (!text) return;
      await sendSegments([{ type: 'text', text }]);
    },
    [sendSegments],
  );

  const handleCancel = useCallback(async () => {
    await apiFetch('/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId: activeThreadIdRef.current || undefined }),
    });
  }, []);

  const refreshProviders = useCallback(async (force = false) => {
    try {
      const res = await apiFetch(force ? '/providers?refresh=1' : '/providers');
      if (!res.ok) return;
      const data = (await res.json()) as {
        providers?: ProviderStatus[];
        recommendedId?: string;
        preferredProviderId?: string | null;
      };
      if (Array.isArray(data.providers)) {
        setProviders(data.providers);
      }
      if (!force && !initialProvidersLoadedRef.current) {
        initialProvidersLoadedRef.current = true;
        const preferred = data.preferredProviderId ?? null;
        if (preferred) {
          setHasChosenHarness(true);
          if (preferred !== providerId && messages.length === 0) {
            setProviderId(preferred);
            void apiFetch('/provider', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                threadId: activeThreadIdRef.current || undefined,
                providerId: preferred,
              }),
            });
          }
        } else if (messages.length === 0) {
          // Very first launch: let user pick their harness on the big welcome chooser
          setHasChosenHarness(false);
        }
      }
    } catch {
      // ignore
    }
  }, [providerId, messages.length]);

  useEffect(() => {
    void refreshProviders(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleProviderChange = useCallback(async (nextProviderId: string, fromPicker = false) => {
    setProviderId(nextProviderId);
    setError(null);
    const target = providers.find((p) => p.id === nextProviderId);
    if (target && target.health === 'ready') {
      setHasChosenHarness(true);
      setSetupFromPicker(false);
      setShowOnboardingOverride(false);
    } else if (fromPicker) {
      setHasChosenHarness(true);
      setSetupFromPicker(true);
    }
    try {
      await apiFetch('/provider', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threadId: activeThreadIdRef.current || undefined,
          providerId: nextProviderId,
        }),
      });
    } catch {
      // ignore
    }
  }, [providers]);

  const activeProviderStatus = useMemo(
    () => providers.find((p) => p.id === providerId) ?? null,
    [providers, providerId],
  );
  const showFirstRunPicker = providers.length > 0 && !hasChosenHarness && messages.length === 0;
  const needsProviderSetup =
    providers.length > 0 &&
    !showFirstRunPicker &&
    (showOnboardingOverride ||
      (activeProviderStatus !== null && activeProviderStatus.health !== 'ready'));
  const needsProviderOnboarding = showFirstRunPicker || needsProviderSetup;

  // Poll every 2s while setup card is visible so login/install is detected automatically
  useEffect(() => {
    if (!needsProviderSetup) return;
    const timer = window.setInterval(() => {
      void refreshProviders(true);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [needsProviderSetup, refreshProviders]);

  const handleCloseOnboarding = useCallback(() => {
    setShowOnboardingOverride(false);
    if (setupFromPicker) {
      setSetupFromPicker(false);
      setHasChosenHarness(false);
      return;
    }
    const readyAlt = providers.find((p) => p.health === 'ready' && p.id !== providerId);
    if (readyAlt && activeProviderStatus?.health !== 'ready') {
      void handleProviderChange(readyAlt.id);
    } else {
      setHasChosenHarness(false);
    }
  }, [setupFromPicker, providers, providerId, activeProviderStatus, handleProviderChange]);

  const handleRefreshModels = useCallback(async () => {
    const threadId = activeThreadIdRef.current;
    if (!threadId) return;
    try {
      const res = await apiFetch('/providers/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threadId }),
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Could not refresh models.');
    } catch (err) {
      if (threadId === activeThreadIdRef.current) setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleWarmup = useCallback(() => {
    if (needsProviderOnboarding) return;
    void apiFetch('/warmup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId: activeThreadIdRef.current || undefined }),
    }).catch(() => {});
  }, [needsProviderOnboarding]);

  // Eagerly warm up the active ready harness so real ACP models & slash commands load immediately
  useEffect(() => {
    if (needsProviderOnboarding || activeProviderStatus?.health !== 'ready') return;
    handleWarmup();
  }, [activeThreadId, providerId, activeProviderStatus?.health, needsProviderOnboarding, handleWarmup]);

  const handleQueue = useCallback((segments: UserMessageSegment[]) => {
    setQueuedMessages((prev) => [
      ...prev,
      { id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, segments },
    ]);
  }, []);

  const handleSendNow = useCallback(
    async (segments: UserMessageSegment[]) => {
      await apiFetch('/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threadId: activeThreadIdRef.current || undefined }),
      });
      // Brief pause for ACP cancel to settle before starting next prompt
      await new Promise((r) => setTimeout(r, 120));
      await sendSegments(segments, []);
    },
    [sendSegments],
  );

  const handleQueuedSendNow = useCallback(
    async (id: string) => {
      const item = queuedMessages.find((q) => q.id === id);
      if (!item) return;
      setQueuedMessages((prev) => prev.filter((q) => q.id !== id));
      await handleSendNow(item.segments);
    },
    [queuedMessages, handleSendNow],
  );

  const handleQueuedEdit = useCallback(
    (id: string) => {
      const item = queuedMessages.find((q) => q.id === id);
      if (!item) return;
      setQueuedMessages((prev) => prev.filter((q) => q.id !== id));
      requestAnimationFrame(() => {
        composerRef.current?.loadSegments(item.segments);
      });
    },
    [queuedMessages],
  );

  const handleQueuedDelete = useCallback((id: string) => {
    setQueuedMessages((prev) => prev.filter((q) => q.id !== id));
  }, []);

  // Automatically dispatch the next queued message when the current turn finishes
  const prevRunningRef = useRef(false);
  useEffect(() => {
    const wasRunning = prevRunningRef.current;
    prevRunningRef.current = isRunning;

    if (wasRunning && !isRunning && !error && status === 'idle' && queuedMessages.length > 0) {
      const [next, ...rest] = queuedMessages;
      setQueuedMessages(rest);
      void sendSegments(next.segments, []);
    }
  }, [isRunning, queuedMessages, sendSegments, status, error]);

  const AssistantMessageWithStatus = useCallback(
    () => <AssistantMessage status={status} threadId={activeThreadId} />,
    [status, activeThreadId],
  );

  const convertedMessages = useMemo(
    () => messages.map(toThreadMessageLike),
    [messages],
  );

  const runtime = useExternalStoreRuntime({
    messages: convertedMessages,
    isRunning,
    convertMessage: (m) => m,
    onNew: handleNew,
    onCancel: handleCancel,
  });

  const handleNewTool = useCallback(() => {
    setActiveView('chat');
    setHasNewTool(false);
    requestAnimationFrame(() => {
      composerRef.current?.loadSegments([{ type: 'text', text: '/vibe Create a tool: ' }]);
    });
  }, []);

  const handleEditTool = useCallback(
    (meta: WebToolMeta) => {
      setActiveView('chat');
      const absBase = cwd.replace(/\/+$/, '');
      const uri = absBase ? `file://${absBase}/${meta.clientPath}` : `file:///${meta.clientPath}`;
      requestAnimationFrame(() => {
        composerRef.current?.loadSegments([
          {
            type: 'mention',
            file: {
              id: `tool_${Date.now()}`,
              path: meta.clientPath,
              name: meta.fileName,
              uri,
            },
          },
          { type: 'text', text: '' },
        ]);
      });
    },
    [cwd],
  );

  const handleFixToolError = useCallback(
    (meta: WebToolMeta, errorText: string) => {
      setActiveView('chat');
      const absBase = cwd.replace(/\/+$/, '');
      const uri = absBase ? `file://${absBase}/${meta.clientPath}` : `file:///${meta.clientPath}`;
      void sendSegments([
        { type: 'text', text: 'Fix this tool crash in ' },
        {
          type: 'mention',
          file: {
            id: `tool_fix_${Date.now()}`,
            path: meta.clientPath,
            name: meta.fileName,
            uri,
          },
        },
        { type: 'text', text: `:\n\n\`\`\`\n${errorText.slice(0, 1200)}\n\`\`\`` },
      ]);
    },
    [cwd, sendSegments],
  );

  const isEmptySession = messages.length === 0;

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <div className="dt-shell" data-stage={isEmptySession ? 'welcome' : 'chat'}>
        {threadsOpen && headerMode === 'multi' && (
          <div className="dt-threads-popover" ref={threadsPopoverRef} role="menu">
            <div className="dt-threads-popover-header">
              <span>Conversations</span>
            </div>
            <div className="dt-threads-list">
              {orderedThreads.map((t) => {
                const isSelected = t.id === activeThreadId;
                const isEditing = editingThreadId === t.id;
                return (
                  <div
                    key={t.id}
                    className="dt-thread-row"
                    data-active={isSelected}
                    data-editing={isEditing}
                    role="menuitem"
                    tabIndex={0}
                    onClick={() => {
                      if (isEditing) return;
                      handleSelectThread(t.id);
                    }}
                    onKeyDown={(e) => {
                      if (isEditing) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectThread(t.id);
                      }
                    }}
                  >
                    <span className="dt-thread-status" aria-hidden="true">
                      {t.pendingPermissionCount > 0 ? (
                        <span className="dt-thread-dot dt-thread-dot-warn" />
                      ) : t.isRunning ? (
                        <span className="dt-thread-dot dt-thread-dot-running" />
                      ) : isSelected ? (
                        <Check size={12} className="dt-thread-check" />
                      ) : (
                        <span className="dt-thread-dot" />
                      )}
                    </span>
                    <div className="dt-thread-main">
                      {isEditing ? (
                        <form
                          className="dt-thread-inline-rename"
                          onClick={(e) => e.stopPropagation()}
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleRenameThread(t.id, editingTitle);
                          }}
                        >
                          <input
                            type="text"
                            className="dt-thread-rename-input"
                            value={editingTitle}
                            onChange={(e) => setEditingTitle(e.target.value)}
                            onBlur={() => void handleRenameThread(t.id, editingTitle)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') {
                                e.stopPropagation();
                                setEditingThreadId(null);
                              }
                            }}
                            maxLength={80}
                            autoFocus
                          />
                        </form>
                      ) : (
                        <>
                          <span className="dt-thread-title" title={t.title}>
                            {t.title}
                          </span>
                          <span className="dt-thread-meta">
                            {t.isRunning
                              ? 'Running…'
                              : t.pendingPermissionCount > 0
                                ? 'Needs approval'
                                : t.messageCount === 0
                                  ? 'Empty'
                                  : `${t.messageCount} ${t.messageCount === 1 ? 'msg' : 'msgs'}`}
                            {' · '}
                            {formatRelativeTime(t.updatedAt)}
                          </span>
                        </>
                      )}
                    </div>
                    {!isEditing && (
                      <div
                        className="dt-thread-row-actions"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {t.movable && (
                          <button
                            type="button"
                            className="dt-thread-icon-btn"
                            title="Move to Vibeness: copies a link to paste there"
                            aria-label="Move to Vibeness"
                            onClick={() => {
                              setThreadsOpen(false);
                              writeStoredThreadId(t.id);
                              setActiveThreadId(t.id);
                              void offerThread(t.id, true);
                            }}
                          >
                            <Link2 size={12} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="dt-thread-icon-btn"
                          title="Rename"
                          aria-label="Rename conversation"
                          onClick={() => {
                            setEditingThreadId(t.id);
                            setEditingTitle(t.title);
                          }}
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          className="dt-thread-icon-btn dt-thread-icon-btn-danger"
                          title="Delete"
                          aria-label="Delete conversation"
                          onClick={() => {
                            setThreadsOpen(false);
                            setPendingDeleteThread(t);
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {pendingDeleteThread && (
          <div
            className="dt-modal-backdrop"
            role="presentation"
            onClick={() => setPendingDeleteThread(null)}
          >
            <div
              className="dt-modal-card"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="dt-del-title"
              onClick={(e) => e.stopPropagation()}
            >
              <h2 id="dt-del-title" className="dt-modal-title">
                Delete session?
              </h2>
              <p className="dt-modal-body">
                “{pendingDeleteThread.title}” will be permanently deleted and its background agent
                session will be stopped.
              </p>
              <div className="dt-modal-actions">
                <button
                  type="button"
                  className="dt-modal-btn dt-modal-btn-cancel"
                  onClick={() => setPendingDeleteThread(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="dt-modal-btn dt-modal-btn-delete"
                  onClick={() => void handleDeleteThread(pendingDeleteThread.id)}
                  autoFocus
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        )}

        {error && (() => {
          const isRateLimit = limitKind(error) === 'limit';
          const isContextLimit = limitKind(error) === 'context';
          const isAuthErr = !isRateLimit && !isContextLimit && /(auth|login|sign in|unauthoriz|ENOENT|not found|exited)/i.test(error);
          const readyAlt = providers.find((p) => p.health === 'ready' && p.id !== providerId && p.id !== 'mock');
          const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user');

          return (
            <div className="dt-error-banner" data-kind={isRateLimit ? 'limit' : isContextLimit ? 'context' : 'error'} role="alert">
              <div className="dt-error-content">
                {isRateLimit && <strong className="dt-error-title">Usage limit reached</strong>}
                {isContextLimit && <strong className="dt-error-title">Context window full</strong>}
                <span className="dt-error-msg">{error}</span>
              </div>
              <div className="dt-error-actions">
                {isRateLimit && lastUserMsg && (
                  <button
                    type="button"
                    className="dt-error-setup-btn"
                    onClick={() => {
                      setError(null);
                      const textPart = lastUserMsg.parts.find((p) => p.type === 'text');
                      if (textPart && textPart.type === 'text') {
                        void sendSegments([{ type: 'text', text: textPart.text }]);
                      }
                    }}
                  >
                    Retry
                  </button>
                )}
                {isRateLimit && readyAlt && (
                  <button
                    type="button"
                    className="dt-error-setup-btn"
                    onClick={() => void handleProviderChange(readyAlt.id)}
                  >
                    Use {readyAlt.name}
                  </button>
                )}
                {isContextLimit && (
                  <>
                    <button
                      type="button"
                      className="dt-error-setup-btn"
                      onClick={() => {
                        setError(null);
                        void sendSegments([{ type: 'text', text: '/compact' }]);
                      }}
                    >
                      /compact
                    </button>
                    <button
                      type="button"
                      className="dt-error-setup-btn"
                      onClick={() => {
                        setError(null);
                        void handleCreateThread();
                      }}
                    >
                      New chat
                    </button>
                  </>
                )}
                {isAuthErr && (
                  <button
                    type="button"
                    className="dt-error-setup-btn"
                    onClick={() => {
                      setShowOnboardingOverride(true);
                      void refreshProviders(true);
                    }}
                  >
                    Setup
                  </button>
                )}
                <button
                  type="button"
                  className="dt-icon-btn"
                  onClick={() => setError(null)}
                  aria-label="Dismiss error"
                >
                  <X size={13} />
                </button>
              </div>
            </div>
          );
        })()}

        {activeView === 'tools' && (
          <div
            className="vc-popover-backdrop"
            role="presentation"
            onClick={() => setActiveView('chat')}
          >
            <div
              className="vc-popover-sheet"
              role="dialog"
              aria-modal="true"
              aria-label="Web DevTools Tools"
              onClick={(e) => e.stopPropagation()}
            >
              <ToolsPanel
                onNewTool={handleNewTool}
                onEditTool={handleEditTool}
                onFixToolError={handleFixToolError}
                highlightedToolId={highlightedToolId}
                onClearHighlight={() => setHighlightedToolId(null)}
                onClose={() => setActiveView('chat')}
                slots={toolSlots}
                onSlotChange={handleSlotChange}
              />
            </div>
          </div>
        )}

        {needsProviderOnboarding && (isEmptySession || showOnboardingOverride) ? (
          <div className="dt-welcome-stage">
            <div className="dt-welcome-inner">
              <ProviderOnboarding
                mode={showFirstRunPicker ? 'picker' : 'setup'}
                providers={providers}
                activeProviderId={providerId}
                onSelectProvider={(id) => void handleProviderChange(id, showFirstRunPicker)}
                onClose={handleCloseOnboarding}
              />
            </div>
          </div>
        ) : isEmptySession ? (
          <div className="dt-welcome-stage">
            <div className="dt-welcome-inner">
              <h1 className="dt-welcome-heading">What’s up next?</h1>
              <RichChipComposer
                ref={composerRef}
                onOpenLink={(link) => void handleOpenLink(link)}
                layout="welcome"
                placeholder="Describe a task or ask a question"
                isRunning={isRunning}
                picking={picking}
                modHint={MOD_HINT}
                isMac={IS_MAC}
                cwd={cwd}
                providerId={providerId}
                providers={providers}
                mode={mode}
                availableModes={availableModes}
                model={model}
                availableModels={availableModels}
                isLoadingModels={status === 'starting'}
                effort={effort}
                availableEfforts={availableEfforts}
                availableCommands={availableCommands}
                usage={usage}
                onSend={sendSegments}
                onCancel={handleCancel}
                onTogglePick={togglePicker}
                onCapturePageScreenshot={handleCapturePageScreenshot}
                onCaptureAreaScreenshot={handleCaptureAreaScreenshot}
                onModeChange={handleModeChange}
                onModelChange={handleModelChange}
                onEffortChange={(id) => void handleEffortChange(id)}
                onProviderChange={(id) => void handleProviderChange(id)}
                onRefreshModels={handleRefreshModels}
                onWarmup={handleWarmup}
                toolsOpen={activeView === 'tools'}
                toolsCount={allTools.length}
                hasNewTool={hasNewTool}
                newToolToast={newToolToast}
                dockSlotTools={dockSlotTools}
                aboveComposerTools={aboveComposerTools}
                plusMenuTools={plusMenuTools}
                onOpenTools={handleOpenTools}
                onPauseNewToolToast={handlePauseNewToolToast}
                onFixToolError={handleFixToolError}
              />
            </div>
          </div>
        ) : (
          <ThreadPrimitive.Root className="dt-thread">
            <ThreadPrimitive.Viewport className="dt-viewport">
              <ThreadPrimitive.Messages
                components={{
                  UserMessage,
                  AssistantMessage: AssistantMessageWithStatus,
                }}
              />
            </ThreadPrimitive.Viewport>

            <div className="dt-composer-wrap">
              {pendingPermissions.map((perm) => (
                <PermissionCard
                  key={perm.requestId}
                  permission={perm}
                  onRespond={handlePermissionRespond}
                />
              ))}

              {queuedMessages.length > 0 && (
                <details className="dt-queue-tray" open>
                  <summary className="dt-queue-header">
                    <span className="dt-queue-title">Queued Messages</span>
                    <span className="dt-queue-count">{queuedMessages.length}</span>
                    <span className="dt-queue-sub">Sends after agent finishes working</span>
                    <ChevronDown size={14} className="dt-queue-chevron" />
                  </summary>

                  <div className="dt-queue-list">
                    {queuedMessages.map((q) => {
                      const thumb = getQueuedThumbnail(q.segments);
                      const preview = formatQueuedPreview(q.segments);
                      return (
                        <div key={q.id} className="dt-queue-row">
                          {thumb && (
                            <img
                              className="dt-queue-thumb"
                              src={thumb.src}
                              alt={thumb.alt}
                            />
                          )}
                          <span className="dt-queue-preview" title={preview}>
                            {preview}
                          </span>
                          <div className="dt-queue-actions">
                            <button
                              type="button"
                              className="dt-queue-btn"
                              onClick={() => void handleQueuedSendNow(q.id)}
                              title="Send now (cancels current turn)"
                              aria-label="Send now"
                            >
                              <ArrowRight size={14} />
                            </button>
                            <button
                              type="button"
                              className="dt-queue-btn"
                              onClick={() => handleQueuedEdit(q.id)}
                              title="Edit queued message"
                              aria-label="Edit queued message"
                            >
                              <Pencil size={13} />
                            </button>
                            <button
                              type="button"
                              className="dt-queue-btn dt-queue-btn-danger"
                              onClick={() => handleQueuedDelete(q.id)}
                              title="Delete queued message"
                              aria-label="Delete queued message"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </details>
              )}

              {activeThreadId && threads.find((t) => t.id === activeThreadId)?.offered && (
                <div className="dt-offer-note" role="note">
                  <Link2 size={13} />
                  <span>Link copied. Paste it into the message field of Vibeness, and this chat moves there.</span>
                  <button type="button" onClick={() => void offerThread(activeThreadId, false)}>
                    Keep it here
                  </button>
                </div>
              )}

              <RichChipComposer
                ref={composerRef}
                onOpenLink={(link) => void handleOpenLink(link)}
                onMoveChat={
                  activeThreadId && threads.find((t) => t.id === activeThreadId)?.movable
                    ? () => void offerThread(activeThreadId, true)
                    : undefined
                }
                layout="docked"
                placeholder="Type / for commands"
                isRunning={isRunning}
                picking={picking}
                modHint={MOD_HINT}
                isMac={IS_MAC}
                cwd={cwd}
                providerId={providerId}
                mode={mode}
                availableModes={availableModes}
                model={model}
                availableModels={availableModels}
                isLoadingModels={status === 'starting'}
                effort={effort}
                availableEfforts={availableEfforts}
                availableCommands={availableCommands}
                usage={usage}
                onSend={sendSegments}
                onQueue={handleQueue}
                onSendNow={handleSendNow}
                onCancel={handleCancel}
                onTogglePick={togglePicker}
                onCapturePageScreenshot={handleCapturePageScreenshot}
                onCaptureAreaScreenshot={handleCaptureAreaScreenshot}
                onModeChange={handleModeChange}
                onModelChange={handleModelChange}
                onEffortChange={(id) => void handleEffortChange(id)}
                onRefreshModels={handleRefreshModels}
                onWarmup={handleWarmup}
                toolsOpen={activeView === 'tools'}
                toolsCount={allTools.length}
                hasNewTool={hasNewTool}
                newToolToast={newToolToast}
                dockSlotTools={dockSlotTools}
                aboveComposerTools={aboveComposerTools}
                plusMenuTools={plusMenuTools}
                onOpenTools={handleOpenTools}
                onPauseNewToolToast={handlePauseNewToolToast}
                onFixToolError={handleFixToolError}
              />
            </div>
          </ThreadPrimitive.Root>
        )}
        <ImageViewer />
      </div>
    </AssistantRuntimeProvider>
  );
}
