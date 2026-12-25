import { limitKind } from '@vibeness/protocol/acp';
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
import type { QueuedMessage } from '../server/types';
import {
  ArrowDown,
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Globe,
  Settings,
  ListTodo,
  PanelLeft,
  PanelRight,
  Pencil,
  Plus,
  Search,
  Terminal,
  Wrench,
  X,
} from 'lucide-react';
import {
  Activity,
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
import type { ComponentProps, CSSProperties } from 'react';
import type { ClientE2eeIdentity, RemoteHostConfig } from '../server/hosts';
import type { VibenessProfile } from '../server/profiles';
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
import { copyWhenReady } from '@vibeness/ui/clipboard';
import { setProfileColor } from '@vibeness/ui/theme';
import { ExtensionSlot } from './extensions';
import { ActivityGroup } from './components/ActivityGroup';
import { MarkdownText } from './components/MarkdownText';
import { PermissionCard } from './components/PermissionCard';
import { PlanCard } from './components/PlanCard';
import { FocusedPage } from './components/FocusedPage';
import { useEscape } from './use-escape';
import { useSidebarLayout } from './use-sidebar-layout';
import { useGitBranch } from './use-git-branch';
import { ProfileEditorPage } from './components/ProfileEditorPage';
import { ProviderOnboarding } from './components/ProviderOnboarding';
import { OnboardingWizard } from './components/OnboardingWizard';
import { FeatureTour } from './components/FeatureTour';
import { ImageLightbox, openImagePreview } from './components/ImageLightbox';
import {
  RichChipComposer,
  type RichChipComposerHandle,
} from './components/RichChipComposer';
import { SubagentView } from './components/SubagentView';
import { SearchDialog } from './components/SearchDialog';
import { ChatNote } from './components/ChatNote';
import { CustomizePage, SettingsNavigation, type CustomizeSection } from './components/CustomizePage';
import { HarnessesPage } from './components/HarnessesPage';
import { SidebarThreads, type MultiHostThreadSummary } from './components/SidebarThreads';
import { SidebarResizeHandle, useSidebarWidth } from './components/SidebarResizeHandle';
import { TasksPage } from './components/TasksPage';
import { TerminalDrawer } from './components/TerminalDrawer';
import { OpenSubagentContext, ToolCallCard } from './components/ToolCallCard';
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
        failure: msg.failure,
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

  const failure = useAuiState((s) => s.message.metadata?.custom?.failure as string | undefined);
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
        {failure && <div className="dt-error-banner" data-kind={limitKind(failure)}>{failure}</div>}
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

type WorkspacePanel = 'tasks' | 'tools' | 'terminal';

function PanelChoices({ onSelect, toolTitle }: {
  onSelect: (id: WorkspacePanel) => void;
  toolTitle?: string;
}) {
  return (
    <nav className="vn-panel-choices" aria-label="Workspace">
      <button type="button" onClick={() => onSelect('tools')} title={toolTitle}>
        <Wrench size={16} /> Tools
      </button>
      <button type="button" onClick={() => onSelect('terminal')}>
        <Terminal size={16} /> Terminal
        <kbd aria-hidden="true">{IS_MAC ? '⌘ J' : 'Ctrl J'}</kbd>
      </button>
      <button type="button" onClick={() => onSelect('tasks')}>
        <ListTodo size={16} /> Tasks
      </button>
    </nav>
  );
}

type FocusedPageTarget = { kind: 'profile'; profile?: VibenessProfile };

export function VibenessApp() {
  const [profiles, setProfiles] = useState<VibenessProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState('default');
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [focusedPage, setFocusedPage] = useState<FocusedPageTarget | null>(null);
  const [loginTerminalOpen, setLoginTerminalOpen] = useState(false);
  const closeLoginTerminal = useCallback(() => setLoginTerminalOpen(false), []);
  const goBack = useCallback(() => setFocusedPage(null), []);
  const [leftSidebarOpen, setLeftSidebarOpen] = useState(true);
  const [leftSidebarWidth, setLeftSidebarWidth] = useSidebarWidth();
  const [panel, setPanel] = useState<WorkspacePanel | 'menu' | null>(null);
  const [taskFocus, setTaskFocus] = useState<string | null>(null);
  const panelPicker = useRef<HTMLDivElement>(null);
  const closePanel = useCallback(() => setPanel(null), []);
  const selectPanel = (next: WorkspacePanel) => {
    panelPicker.current?.hidePopover();
    setTaskFocus(null);
    setPanel(next);
  };
  const [pendingTerminalCmd, setPendingTerminalCmd] = useState<{ id: number; command: string } | null>(null);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [queued, setQueued] = useState<QueuedMessage[]>([]);
  const [tasks, setTasks] = useState<TaskView[]>([]);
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
  // First-run wizard: shown once, to people with no chats yet.
  const [onboardingDone, setOnboardingDone] = useState<boolean | null>(null);
  const [wizard, setWizard] = useState<'unknown' | 'show' | 'hidden'>('unknown');
  const isEmptySession = messages.length === 0;
  const isChat = wizard !== 'show' && !customizeOpen && !isEmptySession;
  const openTerminal = useCallback((command: string) => {
    setPendingTerminalCmd(command ? { id: Date.now(), command } : null);
    if (!focusedPage && (isChat || wizard === 'show')) setPanel('terminal');
    else setLoginTerminalOpen(true);
  }, [focusedPage, isChat, wizard]);

  const [openHarness, setOpenHarness] = useState<string | null>(null);
  const offeredSetup = useRef(false);
  const openHarnessSettings = useCallback((id: string | null) => {
    setOpenHarness(id);
    setCustomizeSection('harnesses');
    setPanel(null);
    setCustomizeOpen(true);
  }, []);
  const closeSettings = useCallback(() => setCustomizeOpen(false), []);
  useEscape(customizeOpen && wizard !== 'show' && !focusedPage && !loginTerminalOpen, closeSettings);

  const [searchOpen, setSearchOpen] = useState(false);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const [tourOpen, setTourOpen] = useState(false);

  const [allTools, setAllTools] = useState<LoadedVibecool[]>(() => getLatestVibecools());
  const [toolSlots, setToolSlots] = useState<Record<string, VibecoolSlot>>({});
  const [highlightedToolId, setHighlightedToolId] = useState<string | null>(null);
  const [newToolToast, setNewToolToast] = useState<{
    toolId: string;
    title: string;
    description?: string;
  } | null>(null);
  const [sessionEpoch, setSessionEpoch] = useState(0);

  const [pendingDraft, setPendingDraft] = useState<{ threadId: string; text: string } | null>(null);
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
      const noneReady = data.providers.length > 0 && data.providers.every((p) => p.health !== 'ready');
      // Once: whoever leaves the settings wants to be somewhere else.
      if (noneReady && !offeredSetup.current) openHarnessSettings(null);
      offeredSetup.current = noneReady;
    }
    if (data.preferredProviderId) setProviderId(data.preferredProviderId);
  }, [openHarnessSettings]);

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
      setUsage(null);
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

  const sidebar = useSidebarLayout(activeProfileId);
  const receiveSidebarRef = useRef(sidebar.receive);
  receiveSidebarRef.current = sidebar.receive;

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
          } else if (parsed.type === 'sidebar') {
            // The order is kept on this machine, also for the chats of others.
            if (activeHostId === 'local') receiveSidebarRef.current(parsed.data);
          } else if (parsed.type === 'moved') {
            if (parsed.data.threadId === activeThreadIdRef.current) setActiveThreadId(parsed.data.nextThreadId);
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

  /** The chat whose message waits until its copy is updated; see `ChatNote`. */
  const [waitsForUpdate, setWaitsForUpdate] = useState<string | null>(null);
  const updateFirstRef = useRef(false);
  const sendSegments = useCallback(
    async (segments: UserMessageSegment[], attachments: FileAttachment[] = [], now = false) => {
      setError(null);
      const threadId = activeThreadIdRef.current;
      setWaitsForUpdate(null);
      const request = apiFetch('/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          threadId: activeThreadIdRef.current || undefined,
          segments,
          attachments,
          now,
          update: updateFirstRef.current,
        }),
      });
      updateFirstRef.current = false;
      const res = await request;
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string; changed?: boolean };
        if (data.changed) setWaitsForUpdate(threadId);
        else setError(data.error || `Request failed (${res.status})`);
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

  const selectThreadRef = useRef<(t: ThreadSummary) => void>(() => {});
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

  /** Something about one chat that changes the list. Throws with a reason for the user. */
  const changeThread = useCallback(async (route: string, body: { threadId?: string; link?: string }) => {
    const res = await apiFetch(route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as { threads?: ThreadSummary[]; threadId?: string; link?: string; error?: string };
    if (!res.ok || !data.threads) throw new Error(data.error ?? `Request failed (${res.status})`);
    setThreads(data.threads);
    return data;
  }, []);
  const showFailure = (err: unknown) => setError(err instanceof Error ? err.message : String(err));

  const moveToDevtools = (thread: MultiHostThreadSummary) => {
    selectThreadRef.current(thread);
    setError(null);
    copyWhenReady(changeThread('/threads/offer', { threadId: thread.id }).then((data) => data.link!)).catch(showFailure);
  };

  /** A chat of Web DevTools comes over. */
  const openLink = (link: string) => {
    setError(null);
    changeThread('/threads/open-link', { link }).then((data) => {
      const thread = data.threads!.find((t) => t.id === data.threadId);
      if (thread) selectThreadRef.current({ ...thread, hostId: activeHostIdRef.current } as MultiHostThreadSummary);
    }, showFailure);
  };

  /** A new chat that has to get the cursor, once its own message field is there. */
  const [focusNew, setFocusNew] = useState<string | null>(null);
  const handleCreateThread = useCallback(
    async (targetCwd?: string, targetHostId?: string, draft?: string) => {
      setCustomizeOpen(false);
      closePanel();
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
        if (draft) setPendingDraft({ threadId: data.threadId, text: draft });
        if (targetCwd) setCwd(targetCwd);
        setFocusNew(data.threadId);
      }
    },
    [switchActiveHost, closePanel],
  );

  const addHarness = async () => {
    const host = activeHostIdRef.current;
    const data = await hostApiFetch(host, '/self-update/status')
      .then((res) => res.ok ? res.json() : null)
      .catch(() => null);
    await handleCreateThread(data?.status?.repoRoot, host, '/vibe Add a CLI harness to Vibeness: ');
  };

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
        closePanel();
        offeredSetup.current = false;
        await refreshProfiles();
        await refreshProviders(true);
        setActiveThreadId(null);
        setSessionEpoch((e) => e + 1);
      }
    },
    [refreshProfiles, refreshProviders, closePanel],
  );

  const handleSaveProfile = useCallback(
    async (input: {
      profileId?: string;
      name: string;
      color: string;
      icon?: string;
      baseDir: string;
      agentAccess: { chats: boolean };
    }) => {
      const endpoint = input.profileId ? '/profiles/update' : '/profiles';
      const res = await apiFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (res.ok) {
        const data = (await res.json()) as { profile?: VibenessProfile };
        offeredSetup.current = false;
        await refreshProfiles();
        await refreshProviders(true);
        if (data.profile?.baseDir) {
          void handleSwitchWorkspace(data.profile.baseDir);
        }
        goBack();
        setActiveThreadId(null);
        setSessionEpoch((e) => e + 1);
      }
    },
    [refreshProfiles, refreshProviders, handleSwitchWorkspace, goBack],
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
        goBack();
        setActiveThreadId(null);
        setSessionEpoch((e) => e + 1);
      }
    },
    [refreshProfiles, refreshProviders, goBack],
  );

  // Close profile dropdown on outside click
  useEffect(() => {
    if (!profileMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(e.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setProfileMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [profileMenuOpen]);

  // Workspace shortcuts only apply to chats that have started.
  useEffect(() => {
    if (focusedPage || loginTerminalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (isChat && e.key === 'Escape' && (panel === 'tools' || panel === 'menu') &&
          !panelPicker.current?.matches(':popover-open')) {
        e.preventDefault();
        setPanel(null);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'Tab' && profiles.length > 1) {
        e.preventDefault();
        e.stopPropagation();
        const idx = profiles.findIndex((p) => p.id === activeProfileId);
        const step = e.shiftKey ? -1 : 1;
        const next = profiles[(idx + step + profiles.length) % profiles.length];
        if (next) void handleSelectProfile(next.id);
      } else if (
        (IS_MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.shiftKey && !e.altKey &&
        (e.code === 'KeyK' || e.code === 'KeyN') &&
        // With Ctrl these belong to the shell.
        (IS_MAC || !(e.target as Element | null)?.closest?.('.xterm'))
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (e.repeat || focusedPage || loginTerminalOpen || wizard === 'show') return;
        if (e.code === 'KeyK') setSearchOpen((open) => !open);
        else {
          setSearchOpen(false);
          void handleCreateThread();
        }
      } else if (isChat && !e.shiftKey && !e.altKey && (
        (e.ctrlKey && e.code === 'Backquote') ||
        ((IS_MAC ? e.metaKey : e.ctrlKey) && e.code === 'KeyJ')
      )) {
        e.preventDefault();
        e.stopPropagation();
        panelPicker.current?.hidePopover();
        setPanel((current) => current === 'terminal' ? null : 'terminal');
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [profiles, activeProfileId, handleSelectProfile, panel, isChat, focusedPage, loginTerminalOpen, wizard, handleCreateThread]);

  const handleSelectProviderAndModel = useCallback(
    (nextProviderId: string, nextModelId: string | null) => {
      if (nextProviderId !== providerId) {
        setProviderId(nextProviderId);
        setUsage(null);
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
      openTerminal(loginCommand);
      // Poll provider status while user signs in
      let ticks = 0;
      const timer = setInterval(() => {
        ticks += 1;
        void refreshProviders(true);
        if (ticks >= 30) clearInterval(timer);
      }, 3000);
    },
    [refreshProviders, openTerminal],
  );

  useEffect(() => {
    if (wizard !== 'unknown' || onboardingDone === null) return;
    if (onboardingDone) return setWizard('hidden');
    if (providers.length > 0) setWizard('show');
  }, [wizard, onboardingDone, providers.length]);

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
  /** `from`: all messages back to this one. */
  const showEarlier = async (from?: string) => {
    if (!from) setVisibleLimit((n) => n + 50);
    if ((!from && notShown >= 50) || earlier === 0) return;
    const threadId = activeThreadIdRef.current;
    const first = messagesRef.current[0]?.id;
    if (!threadId || !first) return;
    const res = await apiFetch(`/messages?threadId=${encodeURIComponent(threadId)}&before=${encodeURIComponent(first)}${from ? `&from=${encodeURIComponent(from)}` : ''}`);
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

  const activeProfile = profiles.find((p) => p.id === activeProfileId) ?? profiles[0];

  useLayoutEffect(() => {
    if (activeProfile?.color) setProfileColor(activeProfile.color);
  }, [activeProfile?.color]);
  const activeThread = threads.find((t) => t.id === activeThreadId) ?? null;
  const branch = useGitBranch(activeHostId, cwd, isRunning, messages.length);
  const selectThread = (
    t: Pick<ThreadSummary, 'id' | 'cwd' | 'guestOrigin' | 'providerId'> & { hostId?: string },
  ) => {
    const targetHost = t.hostId || 'local';
    setCustomizeOpen(false);
    closePanel();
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
    }
  };
  selectThreadRef.current = selectThread;
  // ─── A subagent of the chat, to look at ───
  const [openSubagent, setOpenSubagent] = useState<{ threadId: string; id: string } | null>(null);
  const subagent = openSubagent?.threadId === activeThreadId ? (activeThread?.subagents?.find((a) => a.id === openSubagent?.id) ?? null) : null;
  const closeSubagent = useCallback(() => setOpenSubagent(null), []);
  useEscape(subagent !== null && isChat && !searchOpen, closeSubagent);
  const showSubagent = useCallback((id: string) => {
    if (activeThreadIdRef.current) setOpenSubagent({ threadId: activeThreadIdRef.current, id });
  }, []);
  /** Typed into the field of the chat as soon as that is there again. */
  const [stepIn, setStepIn] = useState<string | null>(null);
  useEffect(() => {
    if (!stepIn || subagent || !composerRef.current) return;
    composerRef.current.append(stepIn);
    setStepIn(null);
  }, [stepIn, subagent]);
  const nameOfSubagent = (id: string | undefined) => {
    const asking = activeThread?.subagents?.find((a) => a.id === id);
    return asking && `Subagent ${asking.number} (${asking.title})`;
  };

  /** `of`: only the requests of this subagent. */
  const permissionCards = (of?: string) =>
    pendingPermissions.filter((perm) => !of || perm.subagent === of).map((perm) => (
      <PermissionCard
        key={perm.requestId}
        permission={perm}
          from={of ? undefined : nameOfSubagent(perm.subagent)}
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
    ));

  /** A result of the search: opens the chat where it was said. */
  const [jump, setJump] = useState<{ threadId: string; messageId: string } | null>(null);
  const openFound: ComponentProps<typeof SearchDialog>['onOpenChat'] = (target, at) => {
    setSearchOpen(false);
    const thread = combinedThreads.find((t) => t.id === target.id && (t.hostId ?? 'local') === target.hostId);
    if (!thread) return;
    setJump(null);
    selectThread(thread);
    if (!at) return;
    const place = new URLSearchParams({ threadId: target.id, chat: at.chat, message: String(at.message), text: at.text });
    void hostApiFetch(target.hostId, `/search/locate?${place}`)
      .then((res) => res.json())
      .then(({ messageId }: { messageId: string | null }) => messageId && setJump({ threadId: target.id, messageId }), () => {});
  };
  useEffect(() => {
    if (!jump) return;
    if (jump.threadId !== activeThreadId) return setJump(null);
    // The first messages of a chat that has just been opened may still be on their way.
    if (!snapshotCacheRef.current.has(`${activeHostId}:${jump.threadId}`)) return;
    const at = messages.findIndex((m) => m.id === jump.messageId);
    if (at === -1) {
      if (earlier > 0) void showEarlier(jump.messageId);
      else setJump(null);
      return;
    }
    if (messages.length - at > visibleLimit) return setVisibleLimit(messages.length - at + 4);
    let tries = 0;
    let marked: Element | null = null;
    // Again after a moment: code and pictures above it still change their height.
    const timer = setInterval(() => {
      const found = document.querySelector(`.dt-viewport [data-message-id="${CSS.escape(jump.messageId)}"]`);
      found?.scrollIntoView({ block: 'center' });
      if (found && !marked) (marked = found).classList.add('vn-found');
      if (++tries > 5) setJump(null);
    }, 80);
    return () => {
      clearInterval(timer);
      const done = marked;
      if (done) setTimeout(() => done.classList.remove('vn-found'), 2_400);
    };
  }, [jump, activeThreadId, activeHostId, messages, earlier, visibleLimit]);

  const importFound: ComponentProps<typeof SearchDialog>['onImport'] = (hostId, chat) => {
    setSearchOpen(false);
    void hostApiFetch(hostId, '/cli-sessions/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ providerId: chat.harness, filePath: chat.filePath }] }),
    })
      .then((res) => res.json())
      .then((data: { threads?: ThreadSummary[]; importedThreadIds?: string[] }) => {
        const threadId = data.importedThreadIds?.[0];
        if (!threadId || !data.threads) throw new Error('Could not open this chat');
        openImported(hostId, threadId, data.threads);
      })
      .catch(showFailure);
  };
  const openImported = (hostId: string, threadId: string, nextThreads: ThreadSummary[]) => {
    setRemoteThreadsByHost((prev) => ({ ...prev, [hostId === 'local' ? '__local__' : hostId]: nextThreads }));
    if (hostId === activeHostIdRef.current) setThreads(nextThreads);
    const thread = nextThreads.find((t) => t.id === threadId);
    if (thread) selectThread({ ...thread, hostId });
  };
  const openSetting: ComponentProps<typeof SearchDialog>['onOpenSetting'] = ({ open }) => {
    setSearchOpen(false);
    if ('profile' in open) {
      if (activeProfile) setFocusedPage({ kind: 'profile', profile: activeProfile });
      return;
    }
    setPanel(null);
    setOpenHarness(open.harness === 'active' ? providerId : null);
    setCustomizeSection(open.section);
    setCustomizeOpen(true);
  };
  const waitingGuest = threads.find(
    (t) => t.guestOrigin && t.pendingPermissionCount > 0 && t.id !== activeThreadId,
  );
  const activeTask = tasks.find((t) => t.threadId === activeThreadId && t.state === 'started') ?? null;
  const waitingTasks = tasks.filter((t) => t.waitsForUser).length;
  useEffect(() => {
    if (!pendingDraft || pendingDraft.threadId !== activeThreadId || !isEmptySession || !composerRef.current) return;
    composerRef.current.loadSegments([{ type: 'text', text: pendingDraft.text }]);
    setPendingDraft(null);
  }, [pendingDraft, activeThreadId, isEmptySession]);

  useEffect(() => {
    if (!focusNew || focusNew !== activeThreadId || !isEmptySession || !composerRef.current) return;
    composerRef.current.focus();
    setFocusNew(null);
  }, [focusNew, activeThreadId, isEmptySession]);

  const topbarTitle = activeThread?.title || 'New session';

  const refreshHarnesses = useCallback(() => { void refreshProviders(true); }, [refreshProviders]);

  const harnesses = (
    <HarnessesPage
      key={activeProfileId}
      profileName={activeProfile?.name || 'Personal'}
      activeProviderId={providerId}
      openId={openHarness}
      onOpen={setOpenHarness}
      onUseHarness={(id) => {
        handleSelectProviderAndModel(id, null);
        closeSettings();
      }}
      onRunInTerminal={openTerminal}
      onAddHarness={() => void addHarness()}
      onChanged={refreshHarnesses}
    />
  );

  const terminal = (
    <TerminalDrawer
      key={activeHostId + ':' + activeProfileId}
      focused={loginTerminalOpen}
      hostId={activeHostId}
      profileId={activeProfile?.id || 'default'}
      profileName={activeProfile?.name || 'Personal'}
      profileColor={activeProfile?.color || '#8b5cf6'}
      cwd={cwd || activeProfile?.baseDir || ''}
      pendingCommand={pendingTerminalCmd}
      onPendingCommandConsumed={() => setPendingTerminalCmd(null)}
      onClose={loginTerminalOpen ? closeLoginTerminal : closePanel}
    />
  );

  const page = focusedPage ? (
    <ProfileEditorPage
      mode={focusedPage.profile ? 'edit' : 'create'}
      initialProfile={focusedPage.profile}
      profiles={profiles}
      onSave={handleSaveProfile}
      onDelete={handleDeleteProfile}
      onOpenTerminal={(pid) => {
        void handleSelectProfile(pid).then(() => setLoginTerminalOpen(true));
      }}
    />
  ) : null;

  const workspace = (
    <div
      className="vn-app-shell"
      style={{ '--left-sidebar-width': `${leftSidebarWidth}px` } as CSSProperties}
    >
      {searchOpen && (
        <SearchDialog
          hosts={[
            { id: 'local', name: 'This machine' },
            ...remoteHosts.filter((h) => hostStatuses[h.id]?.state === 'online').map(({ id, name }) => ({ id, name })),
          ]}
          threads={combinedThreads}
          onClose={closeSearch}
          onOpenChat={openFound}
          onImport={importFound}
          onOpenSetting={openSetting}
        />
      )}
      {/* Unified macOS-native Titlebar (Claude Desktop style) */}
      <header
        className="vn-topbar"
        data-left-open={leftSidebarOpen}
        data-quiet={!isChat}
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
              title={`Switch profile (⌥Tab) · ${activeProfile?.name || 'Personal'}`}
              aria-label={`Profile: ${activeProfile?.name || 'Personal'}`}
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
                        setCustomizeOpen(false);
                        closePanel();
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
                            setFocusedPage({ kind: 'profile', profile: p });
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
                    setFocusedPage({ kind: 'profile' });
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

          <div className="vn-topbar-actions">
            <button
              type="button"
              className="vn-topbar-icon-btn"
              onClick={() => setSearchOpen(true)}
              title={`Search (${IS_MAC ? '⌘K' : 'Ctrl+K'})`}
              aria-label="Search"
              aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'}
            >
              <Search size={15} />
            </button>
            <button
              type="button"
              className="vn-topbar-icon-btn vn-topbar-new-btn"
              onClick={() => void handleCreateThread()}
              title={`New chat (${IS_MAC ? '⌘N' : 'Ctrl+N'})`}
              aria-label="New chat"
              aria-keyshortcuts={IS_MAC ? 'Meta+N' : 'Control+N'}
            >
              <Plus size={15} />
            </button>
          </div>
        </div>

        <div className="vn-topbar-main" data-tauri-drag-region>
          {isChat && (
            <span className="vn-topbar-title" data-tauri-drag-region>
              {topbarTitle}
            </span>
          )}
        </div>
        {isChat && (
          <div className="vn-topbar-right" data-open={!!panel} data-tauri-drag-region>
            {panel && (
              <>
                <button type="button" className="vn-topbar-icon-btn" title="Choose panel"
                  aria-label="Choose panel" popoverTarget="vn-panel-picker">
                  <Plus size={16} />
                </button>
                <div ref={panelPicker} id="vn-panel-picker" popover="auto">
                  <PanelChoices onSelect={selectPanel} toolTitle={newToolToast?.title} />
                </div>
              </>
            )}
            <button type="button" className="vn-topbar-icon-btn vn-panel-toggle"
              title={panel ? 'Hide right sidebar' : 'Show right sidebar'}
              aria-label="Toggle right sidebar" aria-expanded={!!panel}
              data-active={!!panel} onClick={() => setPanel(panel ? null : 'menu')}>
              <PanelRight size={16} />
              {waitingTasks > 0 && <span className="vn-tasks-count" title="Waiting for you">{waitingTasks}</span>}
            </button>
          </div>
        )}
      </header>

      <div className="vn-body">
        {/* Collapsible Left Sidebar */}
        {leftSidebarOpen && wizard !== 'show' && (
          <aside className="vn-sidebar">
            <SidebarResizeHandle width={leftSidebarWidth} onChange={setLeftSidebarWidth} />
            {customizeOpen ? (
              <SettingsNavigation
                section={customizeSection}
                onSelect={(section) => {
                  setOpenHarness(null);
                  setCustomizeSection(section);
                }}
              />
            ) : (
              <>
                <ExtensionSlot slot="sidebar-top" />

                <SidebarThreads
                  threads={combinedThreads}
                  activeThreadId={activeThreadId}
                  activeHostId={activeHostId}
                  hideSelection={!isChat}
                  onSelectThread={(thread) => {
                    setOpenSubagent(null);
                    selectThread(thread);
                  }}
                  layout={sidebar.layout}
                  onArrange={sidebar.change}
                  onRenameThread={(id, title, hostId) => void handleRenameThread(id, title, hostId)}
                  onDeleteThread={(id, opts) => void handleDeleteThread(id, opts)}
                  onMoveThread={moveToDevtools}
                  activeSubagentId={subagent?.id}
                  onOpenSubagent={(thread, id) => {
                    if (thread.id !== activeThreadId || !isChat) selectThread(thread);
                    setOpenSubagent({ threadId: thread.id, id });
                  }}
                />

                <ExtensionSlot slot="sidebar-bottom" />
              </>
            )}
            {/* One button in one place: a second click goes back. */}
            <div className="vn-sidebar-footer">
              {customizeOpen ? (
                <button type="button" className="vn-update-btn" title="Back to chats (Esc)" onClick={closeSettings}>
                  <ArrowLeft size={13} />
                  <span>Chats</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="vn-update-btn"
                  onClick={() => {
                    setCustomizeSection('design-system');
                    closePanel();
                    setCustomizeOpen(true);
                  }}
                >
                  <Settings size={13} />
                  <span>Settings</span>
                </button>
              )}
            </div>
          </aside>
        )}

        {/* Main Chat + Tools Canvas */}
        <main className="dt-shell vn-main" data-stage={isEmptySession && !customizeOpen ? 'welcome' : 'chat'}>
          <ExtensionSlot slot="chat-header" />
          {error && wizard !== 'show' && (
            <div className="dt-error-banner" data-kind={limitKind(error)} role="alert">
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

          {activeTask?.waitsForUser && !activeTask.asks && isChat && (
            <div className="vn-guest-banner" role="status">
              <ListTodo size={14} />
              <span>This chat works on the task “{activeTask.title}”.</span>
              <button type="button" onClick={() => { setTaskFocus(activeTask.id); setPanel('tasks'); }}>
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
              onRunInTerminal={openTerminal}
              setupTerminal={panel === 'terminal' ? terminal : null}
              onImported={(nextThreads) => {
                if (nextThreads.length === 0) return;
                setThreads(nextThreads);
                setRemoteThreadsByHost((prev) => ({ ...prev, __local__: nextThreads }));
              }}
              onFinish={(harnessId, tour) => {
                void apiFetch('/onboarding', { method: 'POST' });
                setWizard('hidden');
                setCustomizeOpen(false);
                setPanel(null);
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
          ) : customizeOpen && customizeSection === 'harnesses' ? (
            harnesses
          ) : customizeOpen && customizeSection !== 'harnesses' ? (
            <CustomizePage
              section={customizeSection}
              profiles={profiles}
              activeProfileId={activeProfileId}
              remoteHosts={remoteHosts}
              allHosts={allHosts}
              hostStatuses={hostStatuses}
              onHostsChanged={() => refreshHosts(activeProfileId)}
              onOpenImported={openImported}
              onCustomizeApp={(repoRoot, prompt) =>
                void handleCreateThread(repoRoot, undefined, '/vibe ' + (prompt || ''))
              }
              onAgentMerge={(repoRoot, prompt) => void handleCreateThread(repoRoot, undefined, prompt)}
            />
          ) : null}

          {subagent && activeThread && isChat && (
            <OpenSubagentContext.Provider value={showSubagent}>
              <SubagentView
                key={subagent.id}
                hostId={activeHostId}
                threadId={activeThread.id}
                agent={subagent}
                chatTitle={activeThread.title}
                components={MESSAGE_COMPONENTS}
                convertMessage={toThreadMessageLike}
                permissions={permissionCards(subagent.id)}
                onBack={closeSubagent}
                onStepIn={() => {
                  setStepIn(`Tell subagent ${subagent.number} (${subagent.title}): `);
                  closeSubagent();
                }}
              />
            </OpenSubagentContext.Provider>
          )}
          {/* Behind the settings the chat keeps what was typed and where it was scrolled. */}
          {wizard !== 'show' && <Activity mode={customizeOpen || subagent ? 'hidden' : 'visible'}>{isEmptySession ? (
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
                  branch={branch}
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
                    setLeftSidebarOpen(true);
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
                  onOpenLink={openLink}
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
                    if (p && p.health !== 'ready') openHarnessSettings(id);
                    void apiFetch('/provider', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ threadId: activeThreadIdRef.current, providerId: id }),
                    });
                  }}
                  onSelectProviderAndModel={handleSelectProviderAndModel}
                  onSignInInTerminal={handleSignInInTerminal}
                  threadId={activeThreadId}
                  onOpenSetup={openHarnessSettings}
                  dockSlotTools={dockSlotTools}
                  aboveComposerTools={aboveComposerTools}
                  plusMenuTools={plusMenuTools}
                />
              </div>
            </div>
          ) : (
            <SessionStatusContext.Provider value={status}>
            <OpenSubagentContext.Provider value={showSubagent}>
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
                {activeThread && (
                  <ChatNote
                    thread={activeThread}
                    waiting={waitsForUpdate === activeThread.id}
                    onUpdate={() => {
                      updateFirstRef.current = waitsForUpdate === activeThread.id;
                      if (updateFirstRef.current) composerRef.current?.submit();
                      // Sending has taken it, unless the field is empty by now.
                      if (updateFirstRef.current || waitsForUpdate !== activeThread.id) {
                        updateFirstRef.current = false;
                        void changeThread('/threads/update-copy', { threadId: activeThread.id }).catch(showFailure);
                      }
                    }}
                    onKeep={() => void changeThread('/threads/withdraw', { threadId: activeThread.id }).catch(showFailure)}
                  />
                )}
                {permissionCards()}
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
                  placeholder="Type / for commands"
                  isRunning={isRunning}
                  picking={false}
                  modHint={MOD_HINT}
                  isMac={IS_MAC}
                  cwd={cwd}
                  branch={branch}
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
                  onOpenLink={openLink}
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
                  threadId={activeThreadId}
                  onOpenSetup={openHarnessSettings}
                  dockSlotTools={dockSlotTools}
                  aboveComposerTools={aboveComposerTools}
                  plusMenuTools={plusMenuTools}
                />
              </div>
            </ThreadPrimitive.Root>
            </OpenSubagentContext.Provider>
            </SessionStatusContext.Provider>
          )}</Activity>}

          {tourOpen && <FeatureTour onClose={() => setTourOpen(false)} />}
          <ImageLightbox />
        </main>

        {isChat && panel && (
          <aside aria-label="Right sidebar" className="vn-right-sidebar" data-panel={panel}>
            {panel === 'menu' && <PanelChoices onSelect={selectPanel} toolTitle={newToolToast?.title} />}
            {panel === 'terminal' && terminal}
            {panel === 'tasks' && (
              <TasksPage
                key={taskFocus ?? ''}
                tasks={tasks}
                providers={providers}
                folder={tasks.find((t) => t.worktree && cwd.startsWith(t.worktree.dir))?.folder ?? cwd}
                focusId={taskFocus}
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
              />
            )}
            {panel === 'tools' && (
              <ToolsPanel
                onNewTool={() => void handleCreateThread(cwd, undefined, '/vibe Create a tool: ')}
                onEditTool={(meta) => void handleCreateThread(cwd, undefined, '/vibe Edit tool ' + meta.clientPath + ': ')}
                onFixToolError={(meta, error) =>
                  void handleCreateThread(cwd, undefined, '/vibe Fix tool ' + meta.clientPath + ': ' + error)
                }
                highlightedToolId={highlightedToolId}
                onClearHighlight={() => setHighlightedToolId(null)}
                slots={toolSlots}
                onSlotChange={handleSlotChange}
                onClose={closePanel}
              />
            )}
          </aside>
        )}
      </div>
    </div>
  );

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <FocusedPage
        page={loginTerminalOpen ? <div className="vn-login-terminal">{terminal}</div> : null}
        onBack={closeLoginTerminal}
      >
        <FocusedPage page={page} onBack={goBack}>{workspace}</FocusedPage>
      </FocusedPage>
    </AssistantRuntimeProvider>
  );
}
