import {
  AssistantRuntimeProvider,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  useExternalStoreRuntime,
  type AppendMessage,
  type ThreadMessageLike,
} from '@assistant-ui/react';
import { patchMessage } from '../server/message-patch';
import type { LiveLink, OpenSession, QueuedMessage } from '../server/types';
import {
  ArrowDown,
  Check,
  ChevronDown,
  ChevronRight,
  GitBranch,
  Globe,
  Link2,
  ListTodo,
  PanelLeft,
  PanelRight,
  Pencil,
  Plus,
  TerminalSquare,
  Wrench,
  X,
} from 'lucide-react';
import {
  createContext,
  memo,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { CSSProperties } from 'react';
import type { ClientE2eeIdentity, RemoteHostConfig } from '../server/hosts';
import type { HarnessProfileConfig, VibenessProfile } from '../server/profiles';
import type {
  ChatMessage,
  ChatPart,
  EffortOption,
  FileAttachment,
  ModeOption,
  ModelOption,
  NormalizedModelGroup,
  PendingPermission,
  PlanEntry,
  ProviderStatus,
  ServerEvent,
  SessionSnapshot,
  SessionStatus,
  SlashCommandOption,
  TaskView,
  ThreadSummary,
  UsageInfo,
  UserMessageSegment,
  VibecoolMeta,
  VibecoolSlot,
} from '../server/types';
import { apiFetch, hostApiFetch, hostSubscribeSse, localApiFetch } from './api';
import { hostTransport, type HostRuntimeStatus } from './host-transport';
import { setProfileColor } from '@vibeness/ui/theme';
import { ExtensionSlot } from './extensions';
import { ActivityGroup } from './components/ActivityGroup';
import { MarkdownText } from './components/MarkdownText';
import { PermissionCard } from './components/PermissionCard';
import { PlanCard } from './components/PlanCard';
import { ProfileEditorPage } from './components/ProfileEditorPage';
import { ProviderOnboarding } from './components/ProviderOnboarding';
import { OnboardingWizard } from './components/OnboardingWizard';
import { FeatureTour } from './components/FeatureTour';
import { ImageLightbox, openImagePreview } from './components/ImageLightbox';
import {
  RichChipComposer,
  type RichChipComposerHandle,
} from './components/RichChipComposer';
import { CustomizePage, type CustomizeSection } from './components/CustomizePage';
import { HarnessesPage } from './components/HarnessesPage';
import { SidebarThreads, type MultiHostThreadSummary } from './components/SidebarThreads';
import { SidebarResizeHandle, useSidebarWidth } from './components/SidebarResizeHandle';
import { TasksPage } from './components/TasksPage';
import { TerminalDrawer } from './components/TerminalDrawer';
import { ToolCallCard } from './components/ToolCallCard';
import {
  ToolsPanel,
  getLatestVibecools,
  isVibecoolsRegistryLoaded,
  reloadVibecoolsRegistry,
  resolveToolSlot,
  subscribeVibecoolsRegistry,
  type LoadedVibecool,
} from './components/ToolsPanel';

const IS_MAC =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
const MOD_HINT = IS_MAC ? '⌘+Click' : 'Ctrl+Click';
const EMPTY_PARTS: ChatPart[] = [];

function ReasoningBlock({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (!text.trim()) return null;
  return (
    <div className="dt-reasoning">
      <button type="button" className="dt-reasoning-toggle" onClick={() => setOpen((v) => !v)}>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <span>Thought process</span>
      </button>
      {open && <div className="dt-reasoning-body">{text}</div>}
    </div>
  );
}

const PART_COMPONENTS = {
  Text: MarkdownText,
  Reasoning: ReasoningBlock,
  tools: { Fallback: ToolCallCard },
};

function toThreadMessageLike(msg: ChatMessage): ThreadMessageLike {
  if (msg.role === 'user') {
    const text = msg.parts
      .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
      .map((p) => p.text)
      .join('\n');
    return {
      id: msg.id,
      role: 'user',
      content: [{ type: 'text', text }],
      createdAt: new Date(msg.createdAt),
      metadata: {
        custom: {
          contexts: msg.contexts ?? [],
          segments: msg.segments ?? null,
          attachments: msg.attachments ?? [],
        },
      },
    };
  }

  const content = msg.parts.map((part) => {
    if (part.type === 'text') return { type: 'text' as const, text: part.text };
    if (part.type === 'reasoning') return { type: 'reasoning' as const, text: part.text };
    return {
      type: 'tool-call' as const,
      toolCallId: part.toolCallId,
      toolName: part.toolName,
      args: part.args as never,
      argsText: part.argsText,
      result: part.result,
      isError: part.isError,
    };
  });

  return {
    id: msg.id,
    role: 'assistant',
    content: content.length > 0 ? content : [{ type: 'text', text: '' }],
    createdAt: new Date(msg.createdAt),
    status:
      msg.status === 'running'
        ? { type: 'running' }
        : msg.status === 'error'
          ? { type: 'incomplete', reason: 'error' }
          : { type: 'complete', reason: 'stop' },
    metadata: {
      custom: {
        rawParts: msg.parts,
        startedAt: msg.createdAt,
        finishedAt: msg.finishedAt,
        plan: msg.plan,
      },
    },
  };
}

/** A picture in a sent message: its thumbnail and name; a click opens it large. */
function ImageChip({ attachment }: { attachment: FileAttachment }) {
  const src = `data:${attachment.mimeType};base64,${attachment.data}`;
  return (
    <button
      type="button"
      className="dt-msg-inline-chip dt-inline-file-chip dt-image-chip"
      title={attachment.name}
      onClick={() => openImagePreview(src, attachment.name)}
    >
      <img className="dt-inline-file-thumb" src={src} alt="" />
      <span>{attachment.name}</span>
    </button>
  );
}

function UserMessage() {
  const segments = useAuiState(
    (s) => (s.message.metadata?.custom?.segments as UserMessageSegment[] | null | undefined) ?? null,
  );
  return (
    <MessagePrimitive.Root className="dt-msg dt-msg-user">
      {segments && segments.length > 0 ? (
        <div className="dt-msg-bubble dt-msg-bubble-user dt-msg-rich">
          {segments.map((seg, idx) =>
            seg.type === 'text' ? (
              <span key={idx} className="dt-msg-text-seg">
                {seg.text}
              </span>
            ) : seg.type === 'file' && seg.attachment.kind === 'image' && seg.attachment.data ? (
              <ImageChip key={seg.attachment.id + '_' + idx} attachment={seg.attachment} />
            ) : seg.type === 'file' ? (
              <span key={seg.attachment.id + '_' + idx} className="dt-msg-inline-chip dt-inline-file-chip">
                <span>{seg.attachment.name}</span>
              </span>
            ) : seg.type === 'mention' ? (
              <span key={seg.file.id + '_' + idx} className="dt-msg-inline-chip dt-inline-mention-chip">
                <span>@{seg.file.name}</span>
              </span>
            ) : (
              <span key={seg.context.id + '_' + idx} className="dt-msg-inline-chip">
                <code>{seg.context.selector}</code>
              </span>
            ),
          )}
        </div>
      ) : (
        <div className="dt-msg-bubble dt-msg-bubble-user">
          <MessagePrimitive.Parts />
        </div>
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
      if (part.text.trim().length > 0) chunks.push({ kind: 'text', index: i });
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

const SessionStatusContext = createContext<SessionStatus>('idle');

const INITIAL_VISIBLE_MESSAGES = 18;

function messagesSignature(list: ChatMessage[]): string {
  if (list.length === 0) return '0';
  const first = list[0];
  const last = list[list.length - 1];
  const lastTextLen = last.parts.reduce(
    (sum, p) => sum + (p.type === 'text' || p.type === 'reasoning' ? p.text.length : p.argsText.length),
    0,
  );
  return `${list.length}|${first.id}|${last.id}|${last.status ?? ''}|${last.parts.length}|${lastTextLen}`;
}

const AssistantMessage = memo(function AssistantMessage() {
  const status = useContext(SessionStatusContext);
  const isRunning = useAuiState((s) => s.message.status?.type === 'running');
  const rawParts = useAuiState((s) => s.message.metadata?.custom?.rawParts as ChatPart[] | undefined);
  const startedAt = useAuiState((s) => (s.message.metadata?.custom?.startedAt as number | undefined) ?? 0);
  const finishedAt = useAuiState((s) => s.message.metadata?.custom?.finishedAt as number | undefined);
  const plan = useAuiState((s) => s.message.metadata?.custom?.plan as PlanEntry[] | undefined);

  const parts = rawParts ?? EMPTY_PARTS;
  const chunks = useMemo(() => groupAssistantParts(parts), [parts]);

  return (
    <MessagePrimitive.Root className="dt-msg dt-msg-assistant">
      <div className="dt-msg-assistant-body">
        {plan && plan.length > 0 && <PlanCard entries={plan} isRunning={isRunning} />}
        {chunks.map((chunk, cIdx) =>
          chunk.kind === 'text' ? (
            <MessagePrimitive.PartByIndex
              key={`t_${chunk.index}`}
              index={chunk.index}
              components={PART_COMPONENTS}
            />
          ) : (
            <ActivityGroup
              key={`a_${chunk.indices[0]}`}
              parts={chunk.parts}
              isRunning={isRunning && cIdx === chunks.length - 1}
              startedAt={startedAt || Date.now()}
              finishedAt={finishedAt}
              renderChildren={() =>
                chunk.indices.map((partIdx) => (
                  <MessagePrimitive.PartByIndex
                    key={`p_${partIdx}`}
                    index={partIdx}
                    components={PART_COMPONENTS}
                  />
                ))
              }
            />
          ),
        )}
        {isRunning && chunks.length === 0 && !(plan && plan.length > 0) && (
          <div className="dt-activity-standalone">
            <span className="dt-activity-dots" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
            </span>
            <span>{status === 'starting' ? 'Starting harness…' : 'Thinking…'}</span>
          </div>
        )}
      </div>
    </MessagePrimitive.Root>
  );
});

const MemoUserMessage = memo(UserMessage);

const MESSAGE_COMPONENTS = {
  UserMessage: MemoUserMessage,
  AssistantMessage,
};

function folderBasename(p: string): string {
  if (!p) return 'workspace';
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

const PREFERRED_MODE_STORAGE_KEY = 'vibeness:preferred-mode:v1';

function loadPreferredMode(): string | null {
  try {
    return localStorage.getItem(PREFERRED_MODE_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

function classifyModeKind(id: string, name?: string): 'auto' | 'accept' | 'plan' | 'default' | 'other' {
  const hay = `${id} ${name || ''}`.toLowerCase();
  if (/(^|[^a-z])(vibeness_auto|auto|bypass|dontask|yolo|full[-_]?auto)/.test(hay)) return 'auto';
  if (/accept/.test(hay)) return 'accept';
  if (/plan/.test(hay)) return 'plan';
  if (/default|manual|ask/.test(hay)) return 'default';
  return 'other';
}

function resolvePreferredMode(preferredId: string, available: ModeOption[]): string | null {
  if (!preferredId || available.length === 0) return null;
  const exact = available.find((m) => m.id === preferredId);
  if (exact) return exact.id;
  const wantKind = classifyModeKind(preferredId);
  if (wantKind === 'other') return null;
  const semantic = available.find((m) => classifyModeKind(m.id, m.name) === wantKind);
  return semantic ? semantic.id : null;
}

export function VibenessApp() {
  const [profiles, setProfiles] = useState<VibenessProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState('default');
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profilePage, setProfilePage] = useState<
    null | { mode: 'create' } | { mode: 'edit'; profile: VibenessProfile }
  >(null);
  const [leftSidebarOpen, setLeftSidebarOpen] = useState(true);
  const [leftSidebarWidth, setLeftSidebarWidth] = useSidebarWidth();
  const [rightSidebarOpen, setRightSidebarOpen] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [pendingTerminalCmd, setPendingTerminalCmd] = useState<{ id: number; command: string } | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [live, setLive] = useState<LiveLink | null>(null);
  const [queued, setQueued] = useState<QueuedMessage[]>([]);
  const [openSessions, setOpenSessions] = useState<OpenSession[]>([]);
  const [tasks, setTasks] = useState<TaskView[]>([]);
  /** The page with the tasks, with this one opened. */
  const [tasksPage, setTasksPage] = useState<{ focusId: string | null } | null>(null);
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const [customizeSection, setCustomizeSection] = useState<CustomizeSection>('design-system');

  // Multi-Host state (per-profile isolation)
  const [remoteHosts, setRemoteHosts] = useState<RemoteHostConfig[]>([]);
  const [allHosts, setAllHosts] = useState<RemoteHostConfig[]>([]);
  const [hostStatuses, setHostStatuses] = useState<Record<string, HostRuntimeStatus>>({});
  const [activeHostId, setActiveHostId] = useState<string>('local');
  const activeHostIdRef = useRef<string>('local');
  activeHostIdRef.current = activeHostId;
  const [remoteThreadsByHost, setRemoteThreadsByHost] = useState<Record<string, ThreadSummary[]>>({});
  const [recentDirsByHost, setRecentDirsByHost] = useState<Record<string, string[]>>(() => {
    try {
      const raw = localStorage.getItem('vibeness:recent-dirs-by-host:v1');
      if (raw) return JSON.parse(raw) as Record<string, string[]>;
    } catch {
      // ignore
    }
    return {};
  });

  const recordRecentDir = useCallback((hostId: string, dirPath: string) => {
    const clean = dirPath.trim();
    if (!clean) return;
    setRecentDirsByHost((prev) => {
      const existing = prev[hostId] || [];
      const nextList = [clean, ...existing.filter((d) => d !== clean)].slice(0, 5);
      const next = { ...prev, [hostId]: nextList };
      try {
        localStorage.setItem('vibeness:recent-dirs-by-host:v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);
  const isTauriMac =
    IS_MAC && typeof window !== 'undefined' && Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);

  const [cwd, setCwd] = useState('');

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  /** Messages of the chat that only the core has so far. */
  const [earlier, setEarlier] = useState(0);
  /** What the core believes this window shows. Patches build on it, so it must not wait for a render. */
  const messagesRef = useRef<ChatMessage[]>([]);
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_MESSAGES);
  const messagesSigRef = useRef('0');
  const warmedThreadsRef = useRef<Set<string>>(new Set());
  const preferredModeRef = useRef<string | null>(loadPreferredMode());
  const appliedModeForRef = useRef<Set<string>>(new Set());
  const [status, setStatus] = useState<SessionStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [pendingPermissions, setPendingPermissions] = useState<PendingPermission[]>([]);
  const [availableModels, setAvailableModels] = useState<ModelOption[]>([]);
  const [normalizedModels, setNormalizedModels] = useState<NormalizedModelGroup[]>([]);
  const [model, setModel] = useState<string | null>(null);
  const [availableEfforts, setAvailableEfforts] = useState<EffortOption[]>([]);
  const [effort, setEffort] = useState<string | null>(null);
  const [availableModes, setAvailableModes] = useState<ModeOption[]>([]);
  const [mode, setMode] = useState<string>('default');
  const [availableCommands, setAvailableCommands] = useState<SlashCommandOption[]>([]);
  const [usage, setUsage] = useState<UsageInfo | null>(null);

  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const snapshotCacheRef = useRef<Map<string, SessionSnapshot>>(new Map());
  const activeThreadIdRef = useRef<string | null>(null);
  activeThreadIdRef.current = activeThreadId;

  const [providerId, setProviderId] = useState('claude');
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [setupFocusHarnessId, setSetupFocusHarnessId] = useState<string | null>(null);
  // First-run wizard: shown once, to people with no chats yet.
  const [onboardingDone, setOnboardingDone] = useState<boolean | null>(null);
  const [wizard, setWizard] = useState<'unknown' | 'show' | 'hidden'>('unknown');
  const [tourOpen, setTourOpen] = useState(false);

  const [toolsOpen, setToolsOpen] = useState(false);
  const [allTools, setAllTools] = useState<LoadedVibecool[]>(() => getLatestVibecools());
  const [toolSlots, setToolSlots] = useState<Record<string, VibecoolSlot>>({});
  const [highlightedToolId, setHighlightedToolId] = useState<string | null>(null);
  const [newToolToast, setNewToolToast] = useState<{
    toolId: string;
    title: string;
    description?: string;
  } | null>(null);
  const [sessionEpoch, setSessionEpoch] = useState(0);

  const composerRef = useRef<RichChipComposerHandle>(null);

  const refreshProfiles = useCallback(async () => {
    const res = await apiFetch('/profiles');
    if (!res.ok) return;
    const data = (await res.json()) as {
      activeProfileId: string;
      profiles: VibenessProfile[];
      activeMeta?: { claudeConfigDir: string | null; codexHome: string | null; agyNotice: string };
    };
    setProfiles(data.profiles || []);
    setActiveProfileId(data.activeProfileId || 'default');
  }, []);

  const refreshProviders = useCallback(async (force = false) => {
    const res = await apiFetch(force ? '/providers?refresh=1' : '/providers');
    if (!res.ok) return;
    const data = (await res.json()) as {
      providers?: ProviderStatus[];
      preferredProviderId?: string;
    };
    if (Array.isArray(data.providers)) {
      setProviders(data.providers);
      if (data.providers.length > 0 && data.providers.every((p) => p.health !== 'ready')) {
        setShowOnboarding(true);
      }
    }
    if (data.preferredProviderId) setProviderId(data.preferredProviderId);
  }, []);

  const refreshToolsMeta = useCallback(async () => {
    const res = await apiFetch('/tools');
    if (!res.ok) return;
    const data = (await res.json()) as { slots?: Record<string, VibecoolSlot> };
    if (data.slots) setToolSlots(data.slots);
  }, []);

  useEffect(() => {
    void refreshProfiles();
    void refreshProviders(false);
    // Someone who already has chats has used Vibeness before, even without the flag.
    Promise.all([
      apiFetch('/onboarding').then((r) => r.json() as Promise<{ done?: boolean }>),
      apiFetch('/threads').then((r) => r.json() as Promise<{ threads?: ThreadSummary[] }>),
    ]).then(
      ([onb, list]) =>
        setOnboardingDone(Boolean(onb.done) || Boolean(list.threads?.some((t) => t.messageCount > 0))),
      () => setOnboardingDone(true),
    );
    void refreshToolsMeta();
    void reloadVibecoolsRegistry();
    apiFetch('/workspace')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { cwd?: string } | null) => {
        if (d?.cwd) {
          setCwd(d.cwd);
        }
      })
      .catch(() => {});
  }, [refreshProfiles, refreshProviders, refreshToolsMeta]);

  useEffect(() => {
    if (isVibecoolsRegistryLoaded()) setAllTools(getLatestVibecools());
    return subscribeVibecoolsRegistry((nextTools, isInitial) => {
      setAllTools((prev) => {
        if (!isInitial) {
          const prevIds = new Set(prev.map((t) => t.meta.id));
          const added = nextTools.find((t) => !prevIds.has(t.meta.id));
          if (added) {
            setHighlightedToolId(added.meta.id);
            setNewToolToast({
              toolId: added.meta.id,
              title: added.definition?.title || added.meta.id,
              description: added.definition?.description,
            });
            setTimeout(() => setNewToolToast(null), 5000);
          }
        }
        return nextTools;
      });
    });
  }, []);

  const applySnapshot = useCallback((snap: SessionSnapshot) => {
    messagesRef.current = snap.messages;
    const nextSig = messagesSignature(snap.messages);
    startTransition(() => {
      if (nextSig !== messagesSigRef.current) {
        messagesSigRef.current = nextSig;
        setMessages(snap.messages);
      }
      setEarlier(snap.earlier ?? 0);
      setStatus(snap.status);
      setError(snap.error);
      setPendingPermissions(snap.pendingPermissions);
      setModel(snap.model);
      setAvailableModels(snap.availableModels);
      setNormalizedModels(snap.normalizedModels ?? []);
      setEffort(snap.effort ?? null);
      setAvailableEfforts(snap.availableEfforts ?? []);
      setMode(snap.mode);
      setAvailableModes(snap.availableModes);
      setAvailableCommands(snap.availableCommands);
      setUsage(snap.usage);
      setLive(snap.live ?? null);
      setQueued(snap.queued ?? []);
      if (snap.providerId) setProviderId(snap.providerId);
      if (snap.cwd) {
        setCwd(snap.cwd);
      }
    });
  }, []);

  // Load remote hosts for active profile + configure client transport
  const refreshHosts = useCallback(async (profileIdOverride?: string) => {
    const pid = profileIdOverride || activeProfileId;
    try {
      const [scopedRes, allRes] = await Promise.all([
        localApiFetch(`/hosts?profileId=${encodeURIComponent(pid)}`),
        localApiFetch('/hosts?all=1'),
      ]);
      if (scopedRes.ok) {
        const data = (await scopedRes.json()) as {
          ok: boolean;
          hosts: RemoteHostConfig[];
          clientIdentity: ClientE2eeIdentity;
        };
        if (data.ok) {
          setRemoteHosts(data.hosts || []);
          hostTransport.configureHosts(data.hosts || [], data.clientIdentity || null);
          if (
            activeHostIdRef.current !== 'local' &&
            !(data.hosts || []).some((h) => h.id === activeHostIdRef.current)
          ) {
            hostTransport.setActiveHostId('local');
            setActiveHostId('local');
          }
        }
      }
      if (allRes.ok) {
        const allData = (await allRes.json()) as { ok: boolean; hosts: RemoteHostConfig[] };
        if (allData.ok) setAllHosts(allData.hosts || []);
      }
    } catch {
      // ignore
    }
  }, [activeProfileId]);

  useEffect(() => {
    return hostTransport.subscribeStatus(setHostStatuses);
  }, []);

  useEffect(() => {
    void refreshHosts(activeProfileId);
  }, [activeProfileId, refreshHosts]);

  // Only re-fetch remote threads when the set of online remote hosts changes (NOT on latencyMs ticks)
  const onlineRemoteHostsKey = useMemo(
    () =>
      remoteHosts
        .filter((h) => hostStatuses[h.id]?.state === 'online')
        .map((h) => h.id)
        .sort()
        .join(','),
    [remoteHosts, hostStatuses],
  );

  // Fetch threads from all online remote hosts of the active profile
  const refreshRemoteThreads = useCallback(async () => {
    if (!onlineRemoteHostsKey) {
      setRemoteThreadsByHost((prev): Record<string, ThreadSummary[]> =>
        prev.__local__ ? { __local__: prev.__local__ } : {},
      );
      return;
    }
    const onlineIds = onlineRemoteHostsKey.split(',').filter(Boolean);
    const entries = await Promise.all(
      onlineIds.map(async (hid) => {
        try {
          const res = await hostApiFetch(hid, '/threads');
          if (!res.ok) return [hid, null] as const;
          const data = (await res.json()) as { threads?: ThreadSummary[] };
          return [hid, data.threads || []] as const;
        } catch {
          return [hid, null] as const;
        }
      }),
    );
    setRemoteThreadsByHost((prev) => {
      const next = { ...prev };
      const validIds = new Set(onlineIds);
      for (const k of Object.keys(next)) {
        if (k !== '__local__' && !validIds.has(k)) delete next[k];
      }
      for (const [hid, list] of entries) {
        if (list !== null) next[hid] = list;
      }
      return next;
    });
  }, [onlineRemoteHostsKey]);

  useEffect(() => {
    void refreshRemoteThreads();
  }, [refreshRemoteThreads]);

  const combinedThreads = useMemo<MultiHostThreadSummary[]>(() => {
    const hostMap = new Map(remoteHosts.map((h) => [h.id, h]));
    const activeTagged: MultiHostThreadSummary[] = threads.map((t) => ({
      ...t,
      hostId: activeHostId,
      hostName: activeHostId === 'local' ? undefined : hostMap.get(activeHostId)?.name,
      hostColor: activeHostId === 'local' ? undefined : hostMap.get(activeHostId)?.color,
      project: tasks.find((task) => task.worktree?.dir === t.cwd)?.folder,
    }));

    const others: MultiHostThreadSummary[] = [];
    if (activeHostId !== 'local' && remoteThreadsByHost['__local__']) {
      for (const t of remoteThreadsByHost['__local__']) {
        others.push({ ...t, hostId: 'local' });
      }
    }
    for (const h of remoteHosts) {
      if (h.id === activeHostId) continue;
      const list = remoteThreadsByHost[h.id] || [];
      for (const t of list) {
        others.push({ ...t, hostId: h.id, hostName: h.name, hostColor: h.color });
      }
    }
    return [...activeTagged, ...others];
  }, [threads, tasks, activeHostId, remoteHosts, remoteThreadsByHost]);

  const switchActiveHost = useCallback(
    async (nextHostId: string, opts?: { selectThreadId?: string | null }) => {
      if (nextHostId === activeHostIdRef.current) {
        if (opts?.selectThreadId !== undefined) {
          setActiveThreadId(opts.selectThreadId);
        }
        return;
      }
      // Snapshot current host's threads before switching away so sidebar never loses them
      const prevKey = activeHostIdRef.current === 'local' ? '__local__' : activeHostIdRef.current;
      setRemoteThreadsByHost((prev) => ({ ...prev, [prevKey]: threads }));
      hostTransport.setActiveHostId(nextHostId);
      setActiveHostId(nextHostId);
      messagesRef.current = [];
      setMessages([]);
      messagesSigRef.current = '0';
      setPendingPermissions([]);
      setAvailableModels([]);
      setNormalizedModels([]);
      setAvailableEfforts([]);
      setModel(null);
      setEffort(null);
      setError(null);
      if (opts?.selectThreadId !== undefined) {
        setActiveThreadId(opts.selectThreadId);
      } else {
        setActiveThreadId(null);
      }
      void refreshProviders(false);
      void hostApiFetch(nextHostId, '/workspace')
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { cwd?: string } | null) => {
          if (d?.cwd) setCwd(d.cwd);
        })
        .catch(() => {});
    },
    [threads, refreshProviders],
  );

  const handleModeChange = useCallback((modeId: string) => {
    preferredModeRef.current = modeId;
    try {
      localStorage.setItem(PREFERRED_MODE_STORAGE_KEY, modeId);
    } catch {
      // ignore
    }
    const tid = activeThreadIdRef.current || 'default';
    appliedModeForRef.current.add(`${activeHostIdRef.current}:${tid}`);
    setMode(modeId);
    void hostApiFetch(activeHostIdRef.current || 'local', '/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId: activeThreadIdRef.current, modeId }),
    });
  }, []);

  const maybeApplyPreferredMode = useCallback(
    (hostId: string, threadId: string | null, provider: string, currentMode: string, modes: ModeOption[]) => {
      const pref = preferredModeRef.current;
      if (!pref || modes.length <= 1) return;
      const key = `${hostId}:${threadId || 'default'}:${provider}`;
      if (appliedModeForRef.current.has(key)) return;
      appliedModeForRef.current.add(key);
      const target = resolvePreferredMode(pref, modes);
      if (target && target !== currentMode) {
        setMode(target);
        void hostApiFetch(hostId, '/mode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ threadId: threadId || undefined, modeId: target }),
        });
      }
    },
    [],
  );

  // Connect SSE for active host + profile + workspace + thread
  useEffect(() => {
    const query = `/events?patches=1${activeThreadId ? `&threadId=${encodeURIComponent(activeThreadId)}` : ''}`;
    const cacheMessages = (messages: ChatMessage[]) => {
      const key = `${activeHostId}:${activeThreadIdRef.current}`;
      const cached = snapshotCacheRef.current.get(key);
      if (cached) snapshotCacheRef.current.set(key, { ...cached, messages });
    };
    /** Keeps the earlier messages the user has already loaded when the connection starts anew. */
    const withLoaded = (snap: SessionSnapshot): SessionSnapshot => {
      const loaded = messagesRef.current.findIndex((m) => m.id === snap.messages[0]?.id);
      if (loaded <= 0 || !snap.earlier) return snap;
      return {
        ...snap,
        messages: [...messagesRef.current.slice(0, loaded), ...snap.messages],
        earlier: Math.max(0, snap.earlier - loaded),
      };
    };
    const sub = hostSubscribeSse(activeHostId, query, {
      onMessage: (rawData) => {
        try {
          const parsed = JSON.parse(rawData) as ServerEvent;
          if (parsed.type === 'threads') {
            setThreads(parsed.data.threads);
            const hostKey = activeHostId === 'local' ? '__local__' : activeHostId;
            setRemoteThreadsByHost((prev) => ({ ...prev, [hostKey]: parsed.data.threads }));
            if (!activeThreadIdRef.current && parsed.data.activeThreadId) {
              setActiveThreadId(parsed.data.activeThreadId);
            }
          } else if (parsed.type === 'snapshot') {
            const snap = withLoaded(parsed.data);
            if (activeThreadIdRef.current) {
              snapshotCacheRef.current.set(`${activeHostId}:${activeThreadIdRef.current}`, snap);
            }
            applySnapshot(snap);
            maybeApplyPreferredMode(
              activeHostId,
              activeThreadIdRef.current,
              parsed.data.providerId || 'default',
              parsed.data.mode,
              parsed.data.availableModes,
            );
            if (parsed.data.capabilitiesSource !== 'live') {
              const warmKey = `${activeHostId}:${activeThreadIdRef.current || 'default'}`;
              if (!warmedThreadsRef.current.has(warmKey)) {
                warmedThreadsRef.current.add(warmKey);
                void hostApiFetch(activeHostId, '/warmup', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ threadId: activeThreadIdRef.current || undefined }),
                });
              }
            }
          } else if (parsed.type === 'open_sessions') {
            setOpenSessions(parsed.data.sessions);
          } else if (parsed.type === 'tasks') {
            setTasks(parsed.data.tasks);
          } else if (parsed.type === 'message_upsert' || parsed.type === 'message_patch') {
            const messages = messagesRef.current;
            const id = parsed.type === 'message_patch' ? parsed.data.head.id : parsed.data.id;
            const at = messages.findIndex((m) => m.id === id);
            const message =
              parsed.type === 'message_upsert' ? parsed.data : at === -1 ? null : patchMessage(messages[at], parsed.data);
            if (!message) {
              // Something got lost on the way. A new connection starts with a snapshot.
              setSessionEpoch((epoch) => epoch + 1);
              return;
            }
            const next = at === -1 ? [...messages, message] : messages.map((m, i) => (i === at ? message : m));
            messagesRef.current = next;
            messagesSigRef.current = messagesSignature(next);
            setMessages(next);
            cacheMessages(next);
          } else if (parsed.type === 'status') {
            setStatus(parsed.data.status);
            setError(parsed.data.error);
            if (parsed.data.providerId) setProviderId(parsed.data.providerId);
            if (parsed.data.cwd) setCwd(parsed.data.cwd);
            setModel(parsed.data.model);
            setAvailableModels(parsed.data.availableModels);
            setNormalizedModels(parsed.data.normalizedModels ?? []);
            setEffort(parsed.data.effort ?? null);
            setAvailableEfforts(parsed.data.availableEfforts ?? []);
            setMode(parsed.data.mode);
            setAvailableModes(parsed.data.availableModes);
            setAvailableCommands(parsed.data.availableCommands);
            setUsage(parsed.data.usage);
            setLive(parsed.data.live ?? null);
            setQueued(parsed.data.queued ?? []);
            setPendingPermissions(parsed.data.pendingPermissions);
            maybeApplyPreferredMode(
              activeHostId,
              activeThreadIdRef.current,
              parsed.data.providerId || 'default',
              parsed.data.mode,
              parsed.data.availableModes,
            );
          }
        } catch {
          // ignore malformed SSE frames
        }
      },
    });
    return () => sub.close();
  }, [activeHostId, activeThreadId, sessionEpoch, applySnapshot, maybeApplyPreferredMode]);

  const sendSegments = useCallback(
    async (segments: UserMessageSegment[], attachments: FileAttachment[] = [], now = false) => {
      setError(null);
      const res = await apiFetch('/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threadId: activeThreadIdRef.current || undefined,
          segments,
          attachments,
          now,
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

  const takeQueued = (id: string, send: boolean) =>
    void apiFetch('/queue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ threadId: activeThreadIdRef.current || undefined, id, send }),
    });

  const handleNew = useCallback(
    async (message: AppendMessage) => {
      const text = message.content
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => p.text)
        .join('\n')
        .trim();
      if (text) await sendSegments([{ type: 'text', text }]);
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

  const syncCliSessions = useCallback(
    async (threadId?: string | null, withList = true) => {
      try {
        const hid = activeHostIdRef.current || 'local';
        const res = await hostApiFetch(hid, '/cli-sessions/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ threadId: threadId || undefined, fullScan: withList }),
        });
        if (res.ok) {
          const data = (await res.json()) as {
            threads?: ThreadSummary[];
          };
          if (Array.isArray(data.threads) && data.threads.length > 0) {
            setThreads(data.threads);
            const hostKey = hid === 'local' ? '__local__' : hid;
            setRemoteThreadsByHost((prev) => ({ ...prev, [hostKey]: data.threads! }));
          }
        }
      } catch {
        // ignore cli sync errors
      }
    },
    [],
  );

  useEffect(() => {
    void syncCliSessions(activeThreadIdRef.current);
    const onFocus = () => {
      void syncCliSessions(activeThreadIdRef.current);
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [activeProfileId, syncCliSessions]);

  const selectThreadRef = useRef<(t: ThreadSummary) => void>(() => {});
  const openLiveSession = useCallback(async (sessionId: string) => {
    const res = await apiFetch('/live-sessions/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    });
    const data = (await res.json()) as { threadId?: string; threads?: ThreadSummary[]; error?: string };
    const thread = data.threads?.find((t) => t.id === data.threadId);
    if (!data.threads || !thread) {
      setError(data.error ?? 'Could not open the session');
      return;
    }
    setThreads(data.threads);
    selectThreadRef.current(thread);
  }, []);

  /** A chat that the core has just made: our list may not have it yet. */
  const openNewThread = useCallback(async (threadId: string) => {
    const res = await apiFetch('/threads');
    const data = (await res.json()) as { threads?: ThreadSummary[] };
    const thread = data.threads?.find((t) => t.id === threadId);
    if (!data.threads || !thread) return;
    setThreads(data.threads);
    const onHost: MultiHostThreadSummary = { ...thread, hostId: activeHostIdRef.current };
    selectThreadRef.current(onHost);
  }, []);

  const handleCreateThread = useCallback(
    async (targetCwd?: string, targetHostId?: string) => {
      setProfilePage(null);
      setCustomizeOpen(false);
      setTasksPage(null);
      setToolsOpen(false);
      setShowOnboarding(false);
      const hid = targetHostId || activeHostIdRef.current || 'local';
      if (hid !== activeHostIdRef.current) {
        await switchActiveHost(hid, { selectThreadId: null });
      }
      const res = await hostApiFetch(hid, '/threads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fromThreadId: hid === activeHostIdRef.current ? activeThreadIdRef.current || undefined : undefined,
          cwd: targetCwd || undefined,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { threadId: string; threads: ThreadSummary[] };
        setThreads(data.threads);
        setActiveThreadId(data.threadId);
        if (targetCwd) setCwd(targetCwd);
        requestAnimationFrame(() => composerRef.current?.focus());
      }
    },
    [switchActiveHost],
  );

  const handleRenameThread = useCallback(
    async (threadId: string, title: string, hostId?: string) => {
      const hid = hostId || activeHostIdRef.current || 'local';
      const res = await hostApiFetch(hid, '/threads/rename', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threadId, title }),
      });
      if (res.ok) {
        const data = (await res.json()) as { threads: ThreadSummary[] };
        if (hid === activeHostIdRef.current) {
          setThreads(data.threads);
        } else {
          setRemoteThreadsByHost((prev) => ({
            ...prev,
            [hid === 'local' ? '__local__' : hid]: data.threads,
          }));
        }
      }
    },
    [],
  );

  const handleDeleteThread = useCallback(
    async (threadId: string, opts?: { deleteFromHarness?: boolean; hostId?: string }) => {
      const hid = opts?.hostId || activeHostIdRef.current || 'local';
      const res = await hostApiFetch(hid, '/threads/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threadId,
          deleteFromHarness: Boolean(opts?.deleteFromHarness),
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as { nextThreadId: string; threads: ThreadSummary[] };
        if (hid === activeHostIdRef.current) {
          setThreads(data.threads);
          setActiveThreadId(data.nextThreadId);
          void syncCliSessions(data.nextThreadId);
        } else {
          setRemoteThreadsByHost((prev) => ({
            ...prev,
            [hid === 'local' ? '__local__' : hid]: data.threads,
          }));
        }
      }
    },
    [syncCliSessions],
  );

  const handleSwitchWorkspace = useCallback(
    async (nextCwd: string) => {
      const res = await apiFetch('/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cwd: nextCwd }),
      });
      if (res.ok) {
        const data = (await res.json()) as { cwd: string };
        setCwd(data.cwd);
        // A working copy lives only as long as its task.
        if (!tasksRef.current.some((t) => t.worktree?.dir === data.cwd)) {
          recordRecentDir(activeHostIdRef.current || 'local', data.cwd);
        }
        void refreshToolsMeta();
        void reloadVibecoolsRegistry();
      } else {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setError(err.error || 'Failed to switch workspace');
      }
    },
    [refreshToolsMeta, recordRecentDir],
  );

  const handleSelectProfile = useCallback(
    async (profileId: string) => {
      const res = await apiFetch('/profiles/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId }),
      });
      if (res.ok) {
        await refreshProfiles();
        await refreshProviders(true);
        setActiveThreadId(null);
        setSessionEpoch((e) => e + 1);
      }
    },
    [refreshProfiles, refreshProviders],
  );

  const handleSaveProfile = useCallback(
    async (input: {
      profileId?: string;
      name: string;
      color: string;
      icon?: string;
      baseDir: string;
      agentAccess: { chats: boolean };
      harnesses: {
        claude: HarnessProfileConfig;
        codex: HarnessProfileConfig;
        agy: HarnessProfileConfig;
      };
    }) => {
      const endpoint = input.profileId ? '/profiles/update' : '/profiles';
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (res.ok) {
        const data = (await res.json()) as { profile?: VibenessProfile };
        await refreshProfiles();
        await refreshProviders(true);
        if (data.profile?.baseDir) {
          void handleSwitchWorkspace(data.profile.baseDir);
        }
        setProfilePage(null);
        setActiveThreadId(null);
        setSessionEpoch((e) => e + 1);
      }
    },
    [refreshProfiles, refreshProviders, handleSwitchWorkspace],
  );

  const handleDeleteProfile = useCallback(
    async (profileId: string) => {
      const res = await apiFetch('/profiles/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId }),
      });
      if (res.ok) {
        await refreshProfiles();
        await refreshProviders(true);
        setProfilePage(null);
        setActiveThreadId(null);
        setSessionEpoch((e) => e + 1);
      }
    },
    [refreshProfiles, refreshProviders],
  );

  // Close profile dropdown on outside click
  useEffect(() => {
    if (!profileMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [profileMenuOpen]);

  // Global shortcuts: Option+Tab cycles profiles, Ctrl+` toggles integrated terminal, Esc closes Tools overlay
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && toolsOpen) {
        e.preventDefault();
        setToolsOpen(false);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'Tab' && profiles.length > 1) {
        e.preventDefault();
        e.stopPropagation();
        const idx = profiles.findIndex((p) => p.id === activeProfileId);
        const step = e.shiftKey ? -1 : 1;
        const next = profiles[(idx + step + profiles.length) % profiles.length];
        if (next) void handleSelectProfile(next.id);
      } else if (e.ctrlKey && e.key === '`') {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [profiles, activeProfileId, handleSelectProfile, toolsOpen]);

  const handleSelectProviderAndModel = useCallback(
    (nextProviderId: string, nextModelId: string | null) => {
      if (nextProviderId !== providerId) {
        setProviderId(nextProviderId);
        setModel(nextModelId);
        setAvailableModels([]);
        setNormalizedModels([]);
        setEffort(null);
        setAvailableEfforts([]);
        setStatus('starting');
        void apiFetch('/provider', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            threadId: activeThreadIdRef.current || undefined,
            providerId: nextProviderId,
            modelId: nextModelId || undefined,
          }),
        });
      } else if (nextModelId) {
        setModel(nextModelId);
        void apiFetch('/model', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            threadId: activeThreadIdRef.current || undefined,
            modelId: nextModelId,
          }),
        });
      }
    },
    [providerId],
  );

  const handleSignInInTerminal = useCallback(
    (_pid: string, loginCommand: string) => {
      setTerminalOpen(true);
      setPendingTerminalCmd({ id: Date.now(), command: loginCommand });
      // Poll provider status while user signs in
      let ticks = 0;
      const timer = setInterval(() => {
        ticks += 1;
        void refreshProviders(true);
        if (ticks >= 30) clearInterval(timer);
      }, 3000);
    },
    [refreshProviders],
  );

  useEffect(() => {
    if (wizard !== 'unknown' || onboardingDone === null) return;
    if (onboardingDone) return setWizard('hidden');
    if (providers.length > 0) setWizard('show');
  }, [wizard, onboardingDone, providers.length]);

  const handleOpenProviderSetup = useCallback((pid: string) => {
    setSetupFocusHarnessId(pid);
    setShowOnboarding(true);
  }, []);

  const handlePickWorkspaceFolder = useCallback(async () => {
    const res = await apiFetch('/pick-directory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultPath: cwd || undefined }),
    });
    if (res.ok) {
      const data = (await res.json()) as { ok: boolean; path?: string };
      if (data.ok && data.path) {
        await handleSwitchWorkspace(data.path);
      }
    }
  }, [cwd, handleSwitchWorkspace]);

  const handleSlotChange = useCallback((toolId: string, slot: VibecoolSlot) => {
    setToolSlots((prev) => ({ ...prev, [toolId]: slot }));
    void apiFetch('/tools/slot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toolId, slot }),
    });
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

  const isRunning = status === 'running' || status === 'waiting_permission';
  const notShown = Math.max(0, messages.length - visibleLimit);
  const hiddenMessageCount = notShown + earlier;
  const showEarlier = async () => {
    setVisibleLimit((n) => n + 50);
    if (notShown >= 50 || earlier === 0) return;
    const threadId = activeThreadIdRef.current;
    const first = messagesRef.current[0]?.id;
    if (!threadId || !first) return;
    const res = await apiFetch(`/messages?threadId=${encodeURIComponent(threadId)}&before=${encodeURIComponent(first)}`);
    if (!res.ok || activeThreadIdRef.current !== threadId || messagesRef.current[0]?.id !== first) return;
    const data = (await res.json()) as { messages: ChatMessage[]; earlier: number };
    messagesRef.current = [...data.messages, ...messagesRef.current];
    messagesSigRef.current = messagesSignature(messagesRef.current);
    setMessages(messagesRef.current);
    setEarlier(data.earlier);
  };
  const visibleMessages = useMemo(
    () => (notShown > 0 ? messages.slice(notShown) : messages),
    [messages, notShown],
  );
  const runtime = useExternalStoreRuntime({
    isRunning,
    messages: visibleMessages,
    convertMessage: toThreadMessageLike,
    onNew: handleNew,
    onCancel: handleCancel,
  });

  type PageMode = 'focused' | 'chat';
  const activeProfile = profiles.find((p) => p.id === activeProfileId) ?? profiles[0];

  useLayoutEffect(() => {
    if (activeProfile?.color) setProfileColor(activeProfile.color);
  }, [activeProfile?.color]);
  const activeThread = threads.find((t) => t.id === activeThreadId) ?? null;
  const selectThread = (
    t: Pick<ThreadSummary, 'id' | 'cwd' | 'guestOrigin' | 'providerId'> & { hostId?: string },
  ) => {
    const targetHost = t.hostId || 'local';
    setProfilePage(null);
    setCustomizeOpen(false);
    setTasksPage(null);
    setToolsOpen(false);
    setShowOnboarding(false);
    setVisibleLimit(INITIAL_VISIBLE_MESSAGES);
    setProviderId(t.providerId);
    if (targetHost !== activeHostIdRef.current) {
      void switchActiveHost(targetHost, { selectThreadId: t.id });
    } else {
      setActiveThreadId(t.id);
      const cachedSnap = snapshotCacheRef.current.get(`${targetHost}:${t.id}`);
      if (cachedSnap) {
        applySnapshot(cachedSnap);
      }
      const task = tasks.find((x) => x.threadId === t.id);
      const folder = task && task.state !== 'started' ? task.folder : t.cwd;
      if (folder && folder !== cwd && !t.guestOrigin) {
        void handleSwitchWorkspace(folder);
      }
      void syncCliSessions(t.id, false);
    }
  };
  selectThreadRef.current = selectThread;
  const waitingGuest = threads.find(
    (t) => t.guestOrigin && t.pendingPermissionCount > 0 && t.id !== activeThreadId,
  );
  const activeTask = tasks.find((t) => t.threadId === activeThreadId && t.state === 'started') ?? null;
  const waitingTasks = tasks.filter((t) => t.waitsForUser).length;
  const isEmptySession = messages.length === 0;
  const pageMode: PageMode =
    wizard === 'show' || profilePage || showOnboarding || customizeOpen || tasksPage || isEmptySession
      ? 'focused'
      : 'chat';
  const isFocusedPage = pageMode === 'focused';
  const topbarTitle = activeThread?.title || 'New session';

  const toolsPopoverNode = toolsOpen ? (
    <ToolsPanel
      onNewTool={() => {
        setToolsOpen(false);
        requestAnimationFrame(() =>
          composerRef.current?.loadSegments([{ type: 'text', text: '/vibeness-create ' }]),
        );
      }}
      onEditTool={(meta: VibecoolMeta) => {
        setToolsOpen(false);
        requestAnimationFrame(() =>
          composerRef.current?.loadSegments([
            { type: 'text', text: `Edit tool ${meta.clientPath}: ` },
          ]),
        );
      }}
      onFixToolError={(meta, errText) => {
        setToolsOpen(false);
        void sendSegments([
          { type: 'text', text: `Fix tool crash in ${meta.clientPath}:\n\n${errText}` },
        ]);
      }}
      highlightedToolId={highlightedToolId}
      onClearHighlight={() => setHighlightedToolId(null)}
      onClose={() => setToolsOpen(false)}
      slots={toolSlots}
      onSlotChange={handleSlotChange}
    />
  ) : null;

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <div
        className="vn-app-shell"
        style={{ '--left-sidebar-width': `${leftSidebarWidth}px` } as CSSProperties}
      >
        {/* Unified macOS-native Titlebar (Claude Desktop style) */}
        <header
          className="vn-topbar"
          data-tauri-mac={isTauriMac}
          data-left-open={leftSidebarOpen}
          data-focused={isFocusedPage}
          data-tauri-drag-region
        >
          <div className="vn-topbar-left" data-left-open={leftSidebarOpen}>
            <button
              type="button"
              className="vn-topbar-icon-btn"
              data-active={leftSidebarOpen}
              onClick={() => setLeftSidebarOpen((v) => !v)}
              title="Toggle sidebar"
              aria-label="Toggle sidebar"
            >
              <PanelLeft size={15} />
            </button>

            <div className="vn-profile-dropdown-wrap" ref={profileMenuRef}>
              <button
                type="button"
                className="vn-topbar-profile-btn"
                data-open={profileMenuOpen}
                aria-expanded={profileMenuOpen}
                onClick={() => setProfileMenuOpen((v) => !v)}
                title="Switch profile (⌥Tab)"
              >
                {activeProfile?.icon ? (
                  <span className="vn-profile-emoji" aria-hidden="true">
                    {activeProfile.icon}
                  </span>
                ) : (
                  <span
                    className="vn-profile-dot"
                    style={{ background: activeProfile?.color || '#8b5cf6' }}
                  />
                )}
                <span className="vn-profile-pill-name">{activeProfile?.name || 'Personal'}</span>
                <ChevronDown size={12} className="vn-profile-pill-icon" />
              </button>

              {profileMenuOpen && (
                <div className="vn-profile-dropdown vn-profile-dropdown-top" role="menu">
                  <div className="vn-profile-dd-head">
                    <span>Profiles</span>
                    <kbd>⌥Tab</kbd>
                  </div>
                  {profiles.map((p) => {
                    const isActive = p.id === activeProfileId;
                    return (
                      <div
                        key={p.id}
                        className="vn-profile-dd-item"
                        data-active={isActive}
                        role="menuitem"
                        onClick={() => {
                          setProfileMenuOpen(false);
                          setProfilePage(null);
                          setCustomizeOpen(false);
                          setTasksPage(null);
                          void handleSelectProfile(p.id);
                        }}
                      >
                        <span className="vn-profile-dd-icon-slot" aria-hidden="true">
                          {p.icon ? (
                            <span className="vn-profile-emoji">{p.icon}</span>
                          ) : (
                            <span className="vn-profile-dot" style={{ background: p.color }} />
                          )}
                        </span>
                        <span className="vn-profile-dd-name">{p.name}</span>
                        <span className="vn-profile-dd-right">
                          {isActive && <Check size={13} className="vn-profile-check" />}
                          <button
                            type="button"
                            className="vc-icon-btn vn-profile-dd-edit"
                            title={`Edit ${p.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              setProfileMenuOpen(false);
                              setCustomizeOpen(false);
                              setTasksPage(null);
                              setProfilePage({ mode: 'edit', profile: p });
                            }}
                          >
                            <Pencil size={12} />
                          </button>
                        </span>
                      </div>
                    );
                  })}
                  <div className="vn-profile-dd-divider" />
                  <button
                    type="button"
                    className="vn-profile-dd-create"
                    role="menuitem"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      setCustomizeOpen(false);
                      setTasksPage(null);
                      setProfilePage({ mode: 'create' });
                    }}
                  >
                    <span className="vn-profile-dd-icon-slot" aria-hidden="true">
                      <Plus size={13} />
                    </span>
                    <span>Create profile</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              className="vn-topbar-icon-btn vn-topbar-new-btn"
              onClick={() => void handleCreateThread()}
              title="New chat"
              aria-label="New chat"
            >
              <Plus size={15} />
            </button>
          </div>

          <div className="vn-topbar-main" data-tauri-drag-region>
            {!isFocusedPage && (
              <span className="vn-topbar-title" data-tauri-drag-region>
                {topbarTitle}
              </span>
            )}
          </div>

          {/* The tour starts on an empty chat and points at these controls. */}
          {(!isFocusedPage || tourOpen) && (
            <div className="vn-topbar-right">
              <button
                type="button"
                className="vn-topbar-icon-btn"
                data-active={terminalOpen}
                onClick={() => setTerminalOpen((v) => !v)}
                title="Toggle terminal (Ctrl+`)"
                aria-label="Toggle terminal"
              >
                <TerminalSquare size={15} />
              </button>
              <button
                type="button"
                className="vn-topbar-icon-btn"
                data-active={rightSidebarOpen}
                onClick={() => setRightSidebarOpen((v) => !v)}
                title="Toggle right panel"
                aria-label="Toggle right panel"
              >
                <PanelRight size={15} />
              </button>
            </div>
          )}
        </header>

        <div className="vn-body">
          {/* Collapsible Left Sidebar */}
          {leftSidebarOpen && wizard !== 'show' && (
            <aside className="vn-sidebar">
              <SidebarResizeHandle width={leftSidebarWidth} onChange={setLeftSidebarWidth} />
              <ExtensionSlot slot="sidebar-top" />

              <SidebarThreads
                threads={combinedThreads}
                openSessions={openSessions}
                onOpenSession={(sessionId) => void openLiveSession(sessionId)}
                activeThreadId={activeThreadId}
                activeHostId={activeHostId}
                focusedPageActive={isFocusedPage}
                onSelectThread={selectThread}
                onCreateThread={(targetCwd, targetHostId) =>
                  void handleCreateThread(targetCwd, targetHostId)
                }
                onRenameThread={(id, title, hostId) => void handleRenameThread(id, title, hostId)}
                onDeleteThread={(id, opts) => void handleDeleteThread(id, opts)}
              />

              <ExtensionSlot slot="sidebar-bottom" />

              <div className="vn-sidebar-footer">
                <button
                  type="button"
                  className="vn-update-btn"
                  data-active={tasksPage !== null}
                  onClick={() => {
                    const next = tasksPage ? null : { focusId: null };
                    setProfilePage(null);
                    setShowOnboarding(false);
                    setCustomizeOpen(false);
                    setTasksPage(next);
                  }}
                >
                  <ListTodo size={13} />
                  <span>Tasks</span>
                  {waitingTasks > 0 && (
                    <span className="vn-tasks-count" title="Waiting for you">
                      {waitingTasks}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="vn-update-btn"
                  data-active={rightSidebarOpen}
                  onClick={() => setRightSidebarOpen((v) => !v)}
                >
                  <Wrench size={13} />
                  <span>Tools</span>
                </button>
                <div className="vn-sidebar-footer-sep" aria-hidden="true" />
                <button
                  type="button"
                  className="vn-update-btn"
                  data-active={customizeOpen}
                  onClick={() => {
                    setProfilePage(null);
                    setShowOnboarding(false);
                    setCustomizeSection('design-system');
                    setTasksPage(null);
                    setCustomizeOpen((v) => !v);
                  }}
                >
                  <GitBranch size={13} />
                  <span>Customize</span>
                </button>
              </div>
            </aside>
          )}

        {/* Main Chat + Tools Canvas */}
        <main className="dt-shell vn-main" data-stage={isEmptySession ? 'welcome' : 'chat'}>
          <ExtensionSlot slot="chat-header" />
          {error && wizard !== 'show' && (
            <div className="dt-error-banner" role="alert">
              <span className="dt-error-msg">{error}</span>
              <button type="button" className="dt-icon-btn" onClick={() => setError(null)}>
                <X size={13} />
              </button>
            </div>
          )}

          {waitingGuest && wizard !== 'show' && (
            <div className="vn-guest-banner" role="status">
              <Globe size={14} />
              <span>
                <strong>{waitingGuest.guestOrigin}</strong> is waiting for your approval.
              </span>
              <button type="button" onClick={() => selectThread({ ...waitingGuest, hostId: activeHostId })}>
                Review
              </button>
            </div>
          )}

          {activeTask?.waitsForUser && !activeTask.asks && !isFocusedPage && (
            <div className="vn-guest-banner" role="status">
              <ListTodo size={14} />
              <span>This chat works on the task “{activeTask.title}”.</span>
              <button type="button" onClick={() => setTasksPage({ focusId: activeTask.id })}>
                Review changes
              </button>
            </div>
          )}

          {wizard === 'show' ? (
            <OnboardingWizard
              providers={providers}
              threads={threads}
              preferredProviderId={providerId}
              onRefreshProviders={() => void refreshProviders(true)}
              onRunInTerminal={(command) => {
                setTerminalOpen(true);
                setPendingTerminalCmd({ id: Date.now(), command });
              }}
              onImported={(nextThreads) => {
                if (nextThreads.length === 0) return;
                setThreads(nextThreads);
                setRemoteThreadsByHost((prev) => ({ ...prev, __local__: nextThreads }));
              }}
              onFinish={(harnessId, tour) => {
                void apiFetch('/onboarding', { method: 'POST' });
                setWizard('hidden');
                setShowOnboarding(false);
                setTerminalOpen(false);
                if (harnessId !== providerId) handleSelectProviderAndModel(harnessId, null);
                else {
                  // The session may have failed to start before any agent was set up: start it again.
                  setError(null);
                  void apiFetch('/provider', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ threadId: activeThreadIdRef.current || undefined, providerId: harnessId }),
                  });
                }
                // Let the main screen render before the tour looks for its controls.
                if (tour) setTimeout(() => setTourOpen(true), 450);
              }}
            />
          ) : tasksPage ? (
            <TasksPage
              key={tasksPage.focusId ?? ''}
              tasks={tasks}
              providers={providers}
              folder={tasks.find((t) => t.worktree && cwd.startsWith(t.worktree.dir))?.folder ?? cwd}
              focusId={tasksPage.focusId}
              onTasks={setTasks}
              onClosed={(task) => {
                if (task.worktree && cwd.startsWith(task.worktree.dir)) void handleSwitchWorkspace(task.folder);
              }}
              hasChat={(id) => threads.some((t) => t.id === id)}
              onOpenChat={(id) => {
                const thread = threads.find((t) => t.id === id);
                if (thread) selectThread({ ...thread, hostId: activeHostId });
                else void openNewThread(id);
              }}
              onBack={() => setTasksPage(null)}
            />
          ) : customizeOpen ? (
            <CustomizePage
              initialSection={customizeSection}
              profiles={profiles}
              activeProfileId={activeProfileId}
              remoteHosts={remoteHosts}
              allHosts={allHosts}
              hostStatuses={hostStatuses}
              onHostsChanged={() => refreshHosts(activeProfileId)}
              onOpenImported={(hostId, threadId, nextThreads) => {
                setRemoteThreadsByHost((prev) => ({ ...prev, [hostId === 'local' ? '__local__' : hostId]: nextThreads }));
                if (hostId === activeHostIdRef.current) setThreads(nextThreads);
                const thread = nextThreads.find((t) => t.id === threadId);
                if (thread) selectThread({ ...thread, hostId });
              }}
              onBack={() => setCustomizeOpen(false)}
              onCustomizeApp={(repoRoot, prompt) => {
                setCustomizeOpen(false);
                setTasksPage(null);
                void handleSwitchWorkspace(repoRoot).then(() => {
                  requestAnimationFrame(() =>
                    composerRef.current?.loadSegments([
                      {
                        type: 'text',
                        text:
                          prompt ||
                          'Customize Vibeness (UI is in apps/desktop/src/ui/, Bun core is in apps/desktop/src/server/, design system is in packages/ui/src/): ',
                      },
                    ]),
                  );
                });
              }}
              onAgentMerge={(repoRoot, prompt) => {
                setCustomizeOpen(false);
                setTasksPage(null);
                void handleSwitchWorkspace(repoRoot).then(() => {
                  requestAnimationFrame(() =>
                    composerRef.current?.loadSegments([{ type: 'text', text: prompt }]),
                  );
                });
              }}
            />
          ) : profilePage ? (
            <ProfileEditorPage
              mode={profilePage.mode}
              initialProfile={profilePage.mode === 'edit' ? profilePage.profile : null}
              profiles={profiles}
              onCancel={() => setProfilePage(null)}
              onSave={handleSaveProfile}
              onDelete={handleDeleteProfile}
              onOpenTerminal={(pid) => {
                setProfilePage(null);
                void handleSelectProfile(pid).then(() => {
                  setTerminalOpen(true);
                });
              }}
            />
          ) : showOnboarding ? (
            <HarnessesPage
              profileName={activeProfile?.name || 'Personal'}
              activeProviderId={providerId}
              focusHarnessId={setupFocusHarnessId}
              welcomeMode={providers.length > 0 && providers.every((p) => p.health !== 'ready')}
              onBack={() => {
                setShowOnboarding(false);
                setSetupFocusHarnessId(null);
                void refreshProviders(true);
              }}
              onUseHarness={(id) => {
                void refreshProviders(true);
                handleSelectProviderAndModel(id, null);
                setShowOnboarding(false);
                setSetupFocusHarnessId(null);
              }}
              onRunInTerminal={(command) => {
                setTerminalOpen(true);
                setPendingTerminalCmd({ id: Date.now(), command });
              }}
              onAskAgentAddHarness={(userRequest) => {
                setShowOnboarding(false);
                void handleCreateThread().then(() => {
                  const fullPrompt = `Add support for a new CLI harness to Vibeness (see apps/desktop/src/server/harnesses/store.ts and apps/desktop/src/server/harnesses/registry.ts): ${userRequest}`;
                  void sendSegments([{ type: 'text', text: fullPrompt }]);
                });
              }}
              onChanged={() => void refreshProviders(true)}
            />
          ) : isEmptySession ? (
            <div className="dt-welcome-stage">
              <div className="dt-welcome-inner">
                <h1 className="dt-welcome-heading">Freedom.</h1>
                <RichChipComposer
                  ref={composerRef}
                  layout="welcome"
                  placeholder="Describe a task, build a tool, or customize Vibeness itself"
                  isRunning={isRunning}
                  picking={false}
                  modHint={MOD_HINT}
                  isMac={IS_MAC}
                  cwd={cwd}
                  profileName={activeProfile?.name}
                  recentFolders={(() => {
                    const stored = recentDirsByHost[activeHostId] || [];
                    const fromThreads = threads
                      .map((t) => t.cwd)
                      .filter((d): d is string => Boolean(d));
                    const merged: string[] = [];
                    for (const d of [...stored, ...(cwd ? [cwd] : []), ...fromThreads]) {
                      if (!merged.includes(d)) merged.push(d);
                      if (merged.length >= 5) break;
                    }
                    return merged;
                  })()}
                  onSelectFolder={(nextDir) => void handleSwitchWorkspace(nextDir)}
                  onPickFolder={() => void handlePickWorkspaceFolder()}
                  activeHostId={activeHostId}
                  hostOptions={remoteHosts.map((h) => ({
                    id: h.id,
                    name: h.name,
                    online: hostStatuses[h.id]?.state === 'online',
                    latencyMs: hostStatuses[h.id]?.latencyMs,
                  }))}
                  onSelectHost={(hid) => void switchActiveHost(hid)}
                  onAddHost={() => {
                    setProfilePage(null);
                    setShowOnboarding(false);
                    setCustomizeSection('hosts');
                    setCustomizeOpen(true);
                  }}
                  providerId={providerId}
                  providers={providers}
                  mode={mode}
                  availableModes={availableModes}
                  model={model}
                  availableModels={availableModels}
                  normalizedModels={normalizedModels}
                  isLoadingModels={status === 'starting'}
                  effort={effort}
                  availableEfforts={availableEfforts}
                  availableCommands={availableCommands}
                  usage={usage}
                  onSend={sendSegments}
                  onCancel={handleCancel}
                  onModeChange={handleModeChange}
                  onModelChange={(modelId) =>
                    void apiFetch('/model', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ threadId: activeThreadIdRef.current, modelId }),
                    })
                  }
                  onEffortChange={(effortId) => {
                    setEffort(effortId);
                    void apiFetch('/effort', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ threadId: activeThreadIdRef.current, effortId }),
                    });
                  }}
                  onProviderChange={(id) => {
                    setProviderId(id);
                    const p = providers.find((x) => x.id === id);
                    if (p && p.health !== 'ready') setShowOnboarding(true);
                    void apiFetch('/provider', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ threadId: activeThreadIdRef.current, providerId: id }),
                    });
                  }}
                  onSelectProviderAndModel={handleSelectProviderAndModel}
                  onSignInInTerminal={handleSignInInTerminal}
                  onOpenSetup={handleOpenProviderSetup}
                  toolsOpen={toolsOpen}
                  toolsPopover={toolsPopoverNode}
                  onCloseTools={() => setToolsOpen(false)}
                  toolsCount={allTools.length}
                  newToolToast={newToolToast}
                  dockSlotTools={dockSlotTools}
                  aboveComposerTools={aboveComposerTools}
                  plusMenuTools={plusMenuTools}
                />
              </div>
            </div>
          ) : (
            <SessionStatusContext.Provider value={status}>
            <ThreadPrimitive.Root className="dt-thread">
              <ThreadPrimitive.Viewport className="dt-viewport">
                {hiddenMessageCount > 0 && (
                  <div className="vn-load-earlier-wrap">
                    <button
                      type="button"
                      className="vn-load-earlier-btn"
                      onClick={() => void showEarlier()}
                    >
                      Show earlier messages ({hiddenMessageCount} hidden)
                    </button>
                  </div>
                )}
                <ThreadPrimitive.Messages components={MESSAGE_COMPONENTS} />
              </ThreadPrimitive.Viewport>
              <div className="dt-composer-wrap">
                <ThreadPrimitive.ScrollToBottom
                  className="vn-scroll-bottom-btn"
                  title="Scroll to bottom"
                  aria-label="Scroll to bottom"
                >
                  <ArrowDown size={15} />
                </ThreadPrimitive.ScrollToBottom>
                {activeThread?.guestOrigin && (
                  <div className="vn-guest-note" role="note">
                    <Globe size={13} />
                    <span>
                      <strong>{activeThread.guestOrigin}</strong> uses this chat and sees its messages.
                    </span>
                  </div>
                )}
                {live && (
                  <div className="vn-guest-note" role="note">
                    <Link2 size={13} />
                    <span>
                      {live.listening || isRunning
                        ? 'Also open in Claude Code. Messages go both ways.'
                        : 'Also open in Claude Code. Send one message there, and this chat can write to it, too.'}
                    </span>
                  </div>
                )}
                {pendingPermissions.map((perm) => (
                  <PermissionCard
                    key={perm.requestId}
                    permission={perm}
                    onRespond={(requestId, optionId, cancelled) =>
                      void apiFetch('/permission', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          threadId: activeThreadIdRef.current,
                          requestId,
                          optionId,
                          cancelled,
                        }),
                      })
                    }
                  />
                ))}
                {queued.length > 0 && (
                  <ul className="vn-queue" aria-label="Queued messages">
                    {queued.map((message) => (
                      <li key={message.id}>
                        <span title={message.text}>{message.text}</span>
                        <button type="button" onClick={() => takeQueued(message.id, true)}>
                          Send now
                        </button>
                        <button
                          type="button"
                          aria-label="Remove from the queue"
                          title="Remove from the queue"
                          onClick={() => takeQueued(message.id, false)}
                        >
                          <X size={12} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <RichChipComposer
                  ref={composerRef}
                  layout="docked"
                  onQueue={(segments) => void sendSegments(segments)}
                  onSendNow={(segments) => sendSegments(segments, [], true)}
                  live={live !== null}
                  placeholder="Type / for commands"
                  isRunning={isRunning}
                  picking={false}
                  modHint={MOD_HINT}
                  isMac={IS_MAC}
                  cwd={cwd}
                  profileName={activeProfile?.name}
                  recentFolders={(() => {
                    const stored = recentDirsByHost[activeHostId] || [];
                    const fromThreads = threads
                      .map((t) => t.cwd)
                      .filter((d): d is string => Boolean(d));
                    const merged: string[] = [];
                    for (const d of [...stored, ...(cwd ? [cwd] : []), ...fromThreads]) {
                      if (!merged.includes(d)) merged.push(d);
                      if (merged.length >= 5) break;
                    }
                    return merged;
                  })()}
                  onSelectFolder={(nextDir) => void handleSwitchWorkspace(nextDir)}
                  onPickFolder={() => void handlePickWorkspaceFolder()}
                  activeHostId={activeHostId}
                  hostOptions={remoteHosts.map((h) => ({
                    id: h.id,
                    name: h.name,
                    online: hostStatuses[h.id]?.state === 'online',
                    latencyMs: hostStatuses[h.id]?.latencyMs,
                  }))}
                  providerId={providerId}
                  mode={mode}
                  availableModes={availableModes}
                  model={model}
                  availableModels={availableModels}
                  normalizedModels={normalizedModels}
                  isLoadingModels={status === 'starting'}
                  effort={effort}
                  availableEfforts={availableEfforts}
                  availableCommands={availableCommands}
                  usage={usage}
                  onSend={sendSegments}
                  onCancel={handleCancel}
                  onModeChange={handleModeChange}
                  onModelChange={(modelId) =>
                    void apiFetch('/model', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ threadId: activeThreadIdRef.current, modelId }),
                    })
                  }
                  onEffortChange={(effortId) => {
                    setEffort(effortId);
                    void apiFetch('/effort', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ threadId: activeThreadIdRef.current, effortId }),
                    });
                  }}
                  onSelectProviderAndModel={handleSelectProviderAndModel}
                  onSignInInTerminal={handleSignInInTerminal}
                  onOpenSetup={handleOpenProviderSetup}
                  toolsOpen={toolsOpen}
                  toolsPopover={toolsPopoverNode}
                  onCloseTools={() => setToolsOpen(false)}
                  toolsCount={allTools.length}
                  newToolToast={newToolToast}
                  dockSlotTools={dockSlotTools}
                  aboveComposerTools={aboveComposerTools}
                  plusMenuTools={plusMenuTools}
                />
              </div>
            </ThreadPrimitive.Root>
            </SessionStatusContext.Provider>
          )}

          {tourOpen && <FeatureTour onClose={() => setTourOpen(false)} />}
          <ImageLightbox />
          <TerminalDrawer
            open={terminalOpen}
            hostId={activeHostId}
            hostName={
              activeHostId === 'local'
                ? 'This Machine'
                : remoteHosts.find((h) => h.id === activeHostId)?.name || activeHostId
            }
            profileId={activeProfile?.id || 'default'}
            profileName={activeProfile?.name || 'Personal'}
            profileColor={activeProfile?.color || '#8b5cf6'}
            cwd={cwd || activeProfile?.baseDir || ''}
            pendingCommand={pendingTerminalCmd}
            onPendingCommandConsumed={() => setPendingTerminalCmd(null)}
            onClose={() => setTerminalOpen(false)}
          />
        </main>

        {/* Collapsible Right Sidebar (Live Tools Deck) */}
        {rightSidebarOpen && (
          <aside className="vn-right-sidebar">
            <ToolsPanel
              onNewTool={() => {
                setProfilePage(null);
                requestAnimationFrame(() =>
                  composerRef.current?.loadSegments([{ type: 'text', text: '/vibeness-create ' }]),
                );
              }}
              onEditTool={(meta: VibecoolMeta) => {
                setProfilePage(null);
                requestAnimationFrame(() =>
                  composerRef.current?.loadSegments([
                    { type: 'text', text: `Edit tool ${meta.clientPath}: ` },
                  ]),
                );
              }}
              onFixToolError={(meta, errText) => {
                setProfilePage(null);
                void sendSegments([
                  { type: 'text', text: `Fix tool crash in ${meta.clientPath}:\n\n${errText}` },
                ]);
              }}
              highlightedToolId={highlightedToolId}
              onClearHighlight={() => setHighlightedToolId(null)}
              slots={toolSlots}
              onSlotChange={handleSlotChange}
            />
          </aside>
        )}
        </div>
      </div>
    </AssistantRuntimeProvider>
  );
}
