import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  ArrowUp,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crop,
  Crosshair,
  FileCode,
  Folder,
  FolderOpen,
  Laptop,
  Loader2,
  Mic,
  MicOff,
  Paperclip,
  Plus,
  Server,
  Shield,
  SlashSquare,
  Sparkles,
  Square,
  Wrench,
} from 'lucide-react';
import type {
  EffortOption,
  ElementContext,
  FileAttachment,
  ModeOption,
  ModelOption,
  NormalizedModelGroup,
  ProjectFileMention,
  ProviderStatus,
  SlashCommandOption,
  UsageInfo,
  UserMessageSegment,
} from '../../server/types';
import { apiFetch } from '../api';
import { HarnessModelPicker } from './HarnessModelPicker';
import { openImagePreview } from './ImageLightbox';
import {
  VibecoolRenderer,
  createToolContext,
  type LoadedVibecool,
} from './ToolsPanel';

export interface RichChipComposerHandle {
  insertElementsAtCursor: (contexts: ElementContext[]) => void;
  insertAttachmentAtCursor: (attachment: FileAttachment) => void;
  loadSegments: (segments: UserMessageSegment[]) => void;
  focus: () => void;
  clear: () => void;
}

interface RichChipComposerProps {
  layout: 'welcome' | 'docked';
  placeholder: string;
  isRunning: boolean;
  picking: boolean;
  modHint: string;
  isMac: boolean;
  cwd: string;
  profileName?: string;
  recentFolders?: string[];
  onSelectFolder?: (path: string) => void;
  onPickFolder?: () => void;
  activeHostId?: string;
  hostOptions?: Array<{ id: string; name: string; online: boolean; latencyMs?: number }>;
  onSelectHost?: (hostId: string) => void;
  onAddHost?: () => void;
  providerId: string;
  providers?: ProviderStatus[];
  mode: string;
  availableModes: ModeOption[];
  model: string | null;
  availableModels: ModelOption[];
  normalizedModels?: NormalizedModelGroup[];
  isLoadingModels?: boolean;
  effort?: string | null;
  availableEfforts?: EffortOption[];
  availableCommands: SlashCommandOption[];
  usage: UsageInfo | null;
  onSend: (
    segments: UserMessageSegment[],
    attachments: FileAttachment[],
  ) => Promise<void> | void;
  onQueue?: (segments: UserMessageSegment[]) => void;
  onSendNow?: (segments: UserMessageSegment[]) => Promise<void> | void;
  /** The chat is open in Claude Code, which takes messages at any time and owns the settings. */
  live?: boolean;
  onCancel: () => Promise<void> | void;
  onTogglePick?: () => void;
  onCapturePageScreenshot?: () => void;
  onCaptureAreaScreenshot?: () => void;
  onModeChange: (modeId: string) => void;
  onModelChange: (modelId: string) => void;
  onEffortChange?: (effortId: string) => void;
  onProviderChange?: (providerId: string) => void;
  onSelectProviderAndModel?: (providerId: string, modelId: string | null) => void;
  onSignInInTerminal?: (providerId: string, loginCommand: string) => void;
  onOpenSetup?: (providerId: string) => void;
  onWarmup?: () => void;
  toolsOpen?: boolean;
  toolsPopover?: React.ReactNode;
  onCloseTools?: () => void;
  toolsCount?: number;
  hasNewTool?: boolean;
  newToolToast?: { toolId: string; title: string; description?: string } | null;
  dockSlotTools?: LoadedVibecool[];
  aboveComposerTools?: LoadedVibecool[];
  plusMenuTools?: LoadedVibecool[];
  onOpenTools?: (toolId?: string) => void;
  onPauseNewToolToast?: (paused: boolean) => void;
  onFixToolError?: (meta: LoadedVibecool['meta'], errorText: string) => void;
}

const MAX_FILE_BYTES = 15 * 1024 * 1024;

const FALLBACK_COMMANDS: SlashCommandOption[] = [
  { name: 'plan', description: 'Plan carefully before executing a task.' },
  { name: 'compact', description: 'Compact conversation context window.' },
  { name: 'goal', description: 'Run until the specified goal is finished.' },
];

const FALLBACK_PROVIDERS: ProviderStatus[] = [
  {
    id: 'claude',
    name: 'Claude Code',
    subtitle: 'claude-agent-acp',
    health: 'ready',
    installed: true,
    loggedIn: true,
    installCommand: 'curl -fsSL https://claude.ai/install.sh | bash',
    loginCommand: 'claude auth login',
    docsUrl: 'https://docs.anthropic.com/en/docs/claude-code',
  },
  {
    id: 'codex',
    name: 'Codex',
    subtitle: 'codex-acp',
    health: 'ready',
    installed: true,
    loggedIn: true,
    installCommand: 'npm install -g @openai/codex',
    loginCommand: 'codex login',
    docsUrl: 'https://developers.openai.com/codex/cli',
  },
  {
    id: 'agy',
    name: 'Antigravity',
    subtitle: 'agy acp',
    health: 'ready',
    installed: true,
    loggedIn: true,
    installCommand: 'npm install -g @google/antigravity',
    loginCommand: 'agy',
    docsUrl: 'https://antigravity.google',
  },
];

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'json', 'yaml', 'yml', 'toml', 'xml', 'csv', 'tsv',
  'html', 'htm', 'css', 'scss', 'less', 'js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs',
  'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'cpp', 'h', 'hpp', 'cs',
  'sh', 'bash', 'zsh', 'sql', 'graphql', 'gql', 'env', 'ini', 'conf', 'log',
  'svg', 'vue', 'svelte', 'astro', 'dockerfile',
]);

function isTextFile(file: File): boolean {
  if (file.type.startsWith('text/')) return true;
  if (
    file.type === 'application/json' ||
    file.type === 'application/xml' ||
    file.type === 'application/javascript' ||
    file.type === 'application/typescript' ||
    file.type === 'image/svg+xml'
  ) {
    return true;
  }
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return TEXT_EXTENSIONS.has(ext);
}

function readAsBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = res.indexOf(',');
      resolve(commaIdx !== -1 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

async function fileToAttachment(file: File): Promise<FileAttachment | null> {
  if (file.size > MAX_FILE_BYTES) return null;

  const id = `file_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const mimeType = file.type || 'application/octet-stream';

  if (mimeType.startsWith('image/') && mimeType !== 'image/svg+xml') {
    const data = await readAsBase64(file);
    return { id, name: file.name || 'image.png', mimeType, size: file.size, kind: 'image', data };
  }

  if (mimeType.startsWith('audio/')) {
    const data = await readAsBase64(file);
    return { id, name: file.name || 'audio', mimeType, size: file.size, kind: 'audio', data };
  }

  if (isTextFile(file)) {
    const text = await file.text();
    return {
      id,
      name: file.name,
      mimeType: mimeType === 'application/octet-stream' ? 'text/plain' : mimeType,
      size: file.size,
      kind: 'text',
      text,
    };
  }

  const data = await readAsBase64(file);
  return { id, name: file.name, mimeType, size: file.size, kind: 'binary', data };
}

function formatClock(sec: number): string {
  const s = Math.max(1, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}k`;
  return String(n);
}

function getFolderName(cwd: string): string {
  if (!cwd) return 'workspace';
  const trimmed = cwd.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || cwd;
}

function formatEffortLabel(raw: string): string {
  const lower = raw.toLowerCase();
  if (lower === 'default') return 'Default';
  if (lower === 'max') return 'Max';
  if (lower === 'xhigh' || lower === 'extra high') return 'Extra High';
  if (lower === 'high') return 'High';
  if (lower === 'medium') return 'Medium';
  if (lower === 'low') return 'Low';
  return raw;
}

function effortOrder(effort: string): number {
  const lower = effort.toLowerCase();
  if (lower === 'default') return -1;
  if (lower === 'low') return 0;
  if (lower === 'medium') return 1;
  if (lower === 'high') return 2;
  if (lower === 'extra high' || lower === 'xhigh') return 3;
  if (lower === 'max') return 4;
  return 10;
}

interface ModelGroup {
  base: string;
  family: 'gemini' | 'claude' | 'orchestrator' | 'other';
  variants: Array<{ modelId: string; effort: string }>;
}

function splitModelLabel(name: string): { base: string; tier?: string } {
  const match = name.match(/^(.+?)\s*\(([^)]+)\)$/);
  if (match) {
    const inner = match[2].trim();
    // Strip non-effort parentheticals like "Default (recommended)"
    if (/^recommended$/i.test(inner)) {
      return { base: match[1].trim() };
    }
    return { base: match[1].trim(), tier: formatEffortLabel(inner) };
  }
  return { base: name };
}

function groupModels(models: ModelOption[]): ModelGroup[] {
  const map = new Map<string, ModelGroup>();
  for (const m of models) {
    const { base, tier } = splitModelLabel(m.name);
    let group = map.get(base);
    if (!group) {
      const lower = base.toLowerCase();
      const family: ModelGroup['family'] = lower.includes('orchestrator')
        ? 'orchestrator'
        : lower.includes('claude')
          ? 'claude'
          : lower.includes('gemini')
            ? 'gemini'
            : 'other';
      group = { base, family, variants: [] };
      map.set(base, group);
    }
    group.variants.push({ modelId: m.modelId, effort: tier ?? '' });
  }

  for (const group of map.values()) {
    group.variants.sort((a, b) => effortOrder(a.effort) - effortOrder(b.effort));
  }
  return Array.from(map.values());
}

function ModelFamilyIcon({ family }: { family: ModelGroup['family'] }) {
  if (family === 'gemini') {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" className="dt-model-icon" aria-hidden="true">
        <defs>
          <linearGradient id="vv-gem-ico" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#41d1ff" />
            <stop offset="50%" stopColor="#8b5cf6" />
            <stop offset="100%" stopColor="#ec4899" />
          </linearGradient>
        </defs>
        <path d="M12 2L14.8 9.2L22 12L14.8 14.8L12 22L9.2 14.8L2 12L9.2 9.2L12 2Z" fill="url(#vv-gem-ico)" />
      </svg>
    );
  }
  if (family === 'claude') {
    return (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" className="dt-model-icon" aria-hidden="true">
        <path
          d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07"
          stroke="var(--harness-claude)"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return <span className="dt-model-icon-spacer" aria-hidden="true" />;
}

function getElementChipLabel(ctx: ElementContext): string {
  if (ctx.reactComponent) {
    return `<${ctx.reactComponent}> ${ctx.selector}`;
  }
  return ctx.selector || `<${ctx.tagName.toLowerCase()}>`;
}

function getCaretRangeFromPoint(x: number, y: number): Range | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (
      x: number,
      y: number,
    ) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };

  if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) {
      const range = document.createRange();
      range.setStart(pos.offsetNode, pos.offset);
      range.collapse(true);
      return range;
    }
  }
  if (typeof doc.caretRangeFromPoint === 'function') {
    return doc.caretRangeFromPoint(x, y);
  }
  return null;
}

type SpeechRecCtor = new () => {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: {
    resultIndex?: number;
    results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
  }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getSpeechRecognitionCtor(): SpeechRecCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecCtor;
    webkitSpeechRecognition?: SpeechRecCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const RichChipComposer = forwardRef<RichChipComposerHandle, RichChipComposerProps>(
  function RichChipComposer(
    {
      layout,
      placeholder,
      isRunning,
      picking,
      modHint,
      isMac,
      cwd,
      profileName,
      recentFolders = [],
      onSelectFolder,
      onPickFolder,
      activeHostId = 'local',
      hostOptions = [],
      onSelectHost,
      onAddHost,
      providerId,
      providers,
      mode,
      availableModes,
      model,
      availableModels,
      normalizedModels = [],
      isLoadingModels = false,
      effort,
      availableEfforts = [],
      availableCommands,
      usage,
      onSend,
      onQueue,
      onSendNow,
      live = false,
      onCancel,
      onTogglePick,
      onCapturePageScreenshot,
      onCaptureAreaScreenshot,
      onModeChange,
      onModelChange,
      onEffortChange,
      onProviderChange,
      onSelectProviderAndModel,
      onSignInInTerminal,
      onOpenSetup,
      onWarmup,
      toolsOpen = false,
      toolsPopover = null,
      onCloseTools,
      toolsCount = 0,
      hasNewTool = false,
      newToolToast = null,
      dockSlotTools = [],
      aboveComposerTools = [],
      plusMenuTools = [],
      onOpenTools,
      onPauseNewToolToast,
      onFixToolError,
    },
    ref,
  ) {
    const editorRef = useRef<HTMLDivElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);
    const modelMenuRef = useRef<HTMLDivElement | null>(null);
    const providerMenuRef = useRef<HTMLDivElement | null>(null);
    const contextPopoverRef = useRef<HTMLDivElement | null>(null);
    const savedRangeRef = useRef<Range | null>(null);
    const contextsMapRef = useRef<Map<string, ElementContext>>(new Map());
    const filesMapRef = useRef<Map<string, FileAttachment>>(new Map());
    const mentionsMapRef = useRef<Map<string, ProjectFileMention>>(new Map());
    const draggedChipIdRef = useRef<string | null>(null);

    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const mediaChunksRef = useRef<Blob[]>([]);
    const recStartTimeRef = useRef<number>(0);

    const [hasContent, setHasContent] = useState(false);
    const [isMultiline, setIsMultiline] = useState(false);
    /** Length of the text when it first did not fit into one line. */
    const wrappedAtRef = useRef<number | null>(null);
    const [showSideLines, setShowSideLines] = useState(false);
    const [isDraggingFile, setIsDraggingFile] = useState(false);
    const [slashMatch, setSlashMatch] = useState<{
      query: string;
      node: Text;
      startOffset: number;
      endOffset: number;
    } | null>(null);
    const [slashIndex, setSlashIndex] = useState(0);
    const [slashAllOpen, setSlashAllOpen] = useState(false);
    const [slashAllHoverIdx, setSlashAllHoverIdx] = useState<number | null>(null);
    const [slashPlacement, setSlashPlacement] = useState<{ dir: 'up' | 'down'; maxHeight: number }>({
      dir: 'up',
      maxHeight: 240,
    });
    const [mentionMatch, setMentionMatch] = useState<{
      query: string;
      node: Text;
      startOffset: number;
      endOffset: number;
    } | null>(null);
    const [mentionFiles, setMentionFiles] = useState<Array<{ path: string; name: string; uri: string }>>([]);
    const [mentionIndex, setMentionIndex] = useState(0);
    const [activeCommandHint, setActiveCommandHint] = useState<{
      name: string;
      hint: string;
    } | null>(null);
    const mentionItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const warmupRequestedRef = useRef(false);
    const slashItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const composerCardRef = useRef<HTMLDivElement | null>(null);
    const [menuOpen, setMenuOpen] = useState(false);
    const [menuView, setMenuView] = useState<'main' | 'commands' | 'modes' | `tool:${string}`>('main');
    const [footerModeOpen, setFooterModeOpen] = useState(false);
    const footerModeRef = useRef<HTMLDivElement | null>(null);
    const [footerHostOpen, setFooterHostOpen] = useState(false);
    const footerHostRef = useRef<HTMLDivElement | null>(null);
    const [footerFolderOpen, setFooterFolderOpen] = useState(false);
    const [folderBrowseMode, setFolderBrowseMode] = useState(false);
    const [browsePath, setBrowsePath] = useState('');
    const [browseParent, setBrowseParent] = useState<string | null>(null);
    const [browseDirs, setBrowseDirs] = useState<Array<{ name: string; path: string }>>([]);
    const [browseLoading, setBrowseLoading] = useState(false);
    const [browseError, setBrowseError] = useState<string | null>(null);
    const [manualPathDraft, setManualPathDraft] = useState('');
    const footerFolderRef = useRef<HTMLDivElement | null>(null);

    const loadBrowseDirs = useCallback(async (targetPath?: string) => {
      setBrowseLoading(true);
      setBrowseError(null);
      try {
        const q = targetPath ? `/fs/dirs?path=${encodeURIComponent(targetPath)}` : '/fs/dirs';
        const res = await apiFetch(q);
        const data = (await res.json()) as {
          ok: boolean;
          path?: string;
          parent?: string | null;
          dirs?: Array<{ name: string; path: string }>;
          error?: string;
        };
        if (!data.ok || !data.path) {
          setBrowseError(data.error || 'Could not list directory');
          return;
        }
        setBrowsePath(data.path);
        setManualPathDraft(data.path);
        setBrowseParent(data.parent ?? null);
        setBrowseDirs(data.dirs || []);
      } catch (err) {
        setBrowseError(err instanceof Error ? err.message : 'Failed to browse folders');
      } finally {
        setBrowseLoading(false);
      }
    }, []);
    const toolsPopoverRef = useRef<HTMLDivElement | null>(null);
    const [openDockToolId, setOpenDockToolId] = useState<string | null>(null);
    const dockChipsRef = useRef<HTMLDivElement | null>(null);
    const [modelMenuOpen, setModelMenuOpen] = useState(false);
    const [showLegacyModels, setShowLegacyModels] = useState(false);
    const [expandedGroupBase, setExpandedGroupBase] = useState<string | null>(null);
    const [providerMenuOpen, setProviderMenuOpen] = useState(false);
    const [contextOpen, setContextOpen] = useState(false);
    const [isDictating, setIsDictating] = useState(false);
    const [recordingSec, setRecordingSec] = useState(0);

    useEffect(() => {
      if (!isDictating) {
        setRecordingSec(0);
        return;
      }
      const id = setInterval(() => setRecordingSec((s) => s + 1), 1000);
      return () => clearInterval(id);
    }, [isDictating]);

    const isWelcome = layout === 'welcome';
    const popoverDir = isWelcome ? 'down' : 'up';

    // Close popovers on outside click or Esc
    useEffect(() => {
      if (!menuOpen && !modelMenuOpen && !providerMenuOpen && !contextOpen) return;
      const onDown = (e: MouseEvent) => {
        const target = e.target as Node;
        if (menuOpen && menuRef.current && !menuRef.current.contains(target)) {
          setMenuOpen(false);
          setMenuView('main');
        }
        if (modelMenuOpen && modelMenuRef.current && !modelMenuRef.current.contains(target)) {
          setModelMenuOpen(false);
        }
        if (providerMenuOpen && providerMenuRef.current && !providerMenuRef.current.contains(target)) {
          setProviderMenuOpen(false);
        }
        if (contextOpen && contextPopoverRef.current && !contextPopoverRef.current.contains(target)) {
          setContextOpen(false);
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setMenuOpen(false);
          setMenuView('main');
          setModelMenuOpen(false);
          setProviderMenuOpen(false);
          setContextOpen(false);
        }
      };
      document.addEventListener('mousedown', onDown);
      document.addEventListener('keydown', onKey);
      return () => {
        document.removeEventListener('mousedown', onDown);
        document.removeEventListener('keydown', onKey);
      };
    }, [menuOpen, modelMenuOpen, providerMenuOpen, contextOpen]);

    useEffect(() => {
      if (!footerModeOpen && !footerHostOpen && !footerFolderOpen) return;
      const onDown = (e: MouseEvent) => {
        if (footerModeOpen && footerModeRef.current && !footerModeRef.current.contains(e.target as Node)) {
          setFooterModeOpen(false);
        }
        if (footerHostOpen && footerHostRef.current && !footerHostRef.current.contains(e.target as Node)) {
          setFooterHostOpen(false);
        }
        if (footerFolderOpen && footerFolderRef.current && !footerFolderRef.current.contains(e.target as Node)) {
          setFooterFolderOpen(false);
          setFolderBrowseMode(false);
        }
      };
      document.addEventListener('mousedown', onDown);
      return () => document.removeEventListener('mousedown', onDown);
    }, [footerModeOpen, footerHostOpen, footerFolderOpen]);

    useEffect(() => {
      if (!toolsOpen || !onCloseTools) return;
      const onDown = (e: MouseEvent) => {
        const target = e.target as Node;
        if (
          toolsPopoverRef.current &&
          !toolsPopoverRef.current.contains(target) &&
          dockChipsRef.current &&
          !dockChipsRef.current.contains(target)
        ) {
          onCloseTools();
        }
      };
      document.addEventListener('mousedown', onDown);
      return () => document.removeEventListener('mousedown', onDown);
    }, [toolsOpen, onCloseTools]);

    const recomputeHasContent = useCallback(() => {
      const el = editorRef.current;
      if (!el) {
        setHasContent(false);
        return;
      }
      const hasChip = Boolean(el.querySelector('[data-chip-id]'));
      const rawText = (el.textContent || '').replace(/\u200B/g, '');
      const hasAny = hasChip || rawText.length > 0;
      setHasContent(hasAny);
      const newlineCount = (rawText.match(/\n/g) || []).length;
      // With two lines the field is wider, and the same text may fit into one again. So it goes back only
      // when the text gets shorter than it was then, not with every letter.
      const wraps = wrappedAtRef.current !== null ? rawText.length >= wrappedAtRef.current : el.scrollHeight > 34;
      wrappedAtRef.current = hasAny && wraps ? (wrappedAtRef.current ?? rawText.length) : null;
      const multi = newlineCount >= 1 || Boolean(el.querySelector('br, div, p')) || wraps;
      setIsMultiline(hasAny && multi);
      const threePlus = newlineCount >= 2 || el.scrollHeight >= 64;
      setShowSideLines(hasAny && threePlus);
    }, []);

    const saveSelection = useCallback(() => {
      const el = editorRef.current;
      const sel = window.getSelection();
      if (!el || !sel || sel.rangeCount === 0) return;
      const range = sel.getRangeAt(0);
      if (el.contains(range.commonAncestorContainer)) {
        savedRangeRef.current = range.cloneRange();
      }
    }, []);

    // Panel-wide keyboard shortcuts (work whenever the Vibetools panel has focus)
    useEffect(() => {
      const onGlobalKeyDown = (e: KeyboardEvent) => {
        const mod = isMac ? e.metaKey : e.ctrlKey;
        const key = e.key.toLowerCase();

        // Cmd+E / Ctrl+E -> Pick element (only when host provides onTogglePick)
        if (onTogglePick && mod && !e.shiftKey && !e.altKey && key === 'e') {
          e.preventDefault();
          saveSelection();
          setMenuOpen(false);
          onTogglePick();
          return;
        }

        // Shift+Tab -> Cycle harness permission modes (when editor is focused)
        if (
          e.shiftKey &&
          e.key === 'Tab' &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          availableModes.length > 1 &&
          editorRef.current?.contains(document.activeElement)
        ) {
          e.preventDefault();
          const idx = availableModes.findIndex((m) => m.id === mode);
          const next = availableModes[(idx + 1) % availableModes.length];
          if (next) onModeChange(next.id);
          return;
        }

        // Cmd+U / Ctrl+U -> Add files or photos
        if (mod && !e.shiftKey && !e.altKey && key === 'u') {
          e.preventDefault();
          saveSelection();
          setMenuOpen(false);
          fileInputRef.current?.click();
          return;
        }

        // Cmd+/ / Ctrl+/ -> Open Slash commands menu
        if (mod && !e.shiftKey && !e.altKey && key === '/') {
          e.preventDefault();
          saveSelection();
          setMenuOpen(true);
          setMenuView('commands');
        }
      };

      window.addEventListener('keydown', onGlobalKeyDown);
      return () => window.removeEventListener('keydown', onGlobalKeyDown);
    }, [isMac, saveSelection, onTogglePick]);

    const placeCaretAfter = useCallback((node: Node) => {
      const sel = window.getSelection();
      if (!sel) return;
      const range = document.createRange();
      range.setStartAfter(node);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      savedRangeRef.current = range.cloneRange();
    }, []);

    const insertTextAtCursor = useCallback(
      (text: string) => {
        const el = editorRef.current;
        if (!el || !text) return;
        el.focus();
        const sel = window.getSelection();
        let range: Range;

        if (savedRangeRef.current && el.contains(savedRangeRef.current.commonAncestorContainer)) {
          range = savedRangeRef.current.cloneRange();
        } else if (sel && sel.rangeCount > 0 && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
          range = sel.getRangeAt(0).cloneRange();
        } else {
          range = document.createRange();
          range.selectNodeContents(el);
          range.collapse(false);
        }

        const parentChip =
          range.startContainer.nodeType === Node.ELEMENT_NODE
            ? (range.startContainer as Element).closest('[data-chip-id]')
            : range.startContainer.parentElement?.closest('[data-chip-id]');
        if (parentChip) {
          range.setStartAfter(parentChip);
          range.collapse(true);
        }

        range.deleteContents();
        const node = document.createTextNode(text);
        range.insertNode(node);
        placeCaretAfter(node);
        recomputeHasContent();
      },
      [placeCaretAfter, recomputeHasContent],
    );

    const wireCommonChipHandlers = useCallback(
      (chip: HTMLSpanElement, id: string, dragLabel: string, onRemove: () => void) => {
        chip.contentEditable = 'false';
        chip.draggable = true;
        chip.dataset.chipId = id;

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'dt-inline-chip-remove';
        removeBtn.textContent = '×';
        removeBtn.setAttribute('aria-label', `Remove ${dragLabel}`);
        removeBtn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        removeBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          chip.remove();
          onRemove();
          recomputeHasContent();
          editorRef.current?.focus();
        });

        chip.addEventListener('dragstart', (e) => {
          draggedChipIdRef.current = id;
          chip.classList.add('dt-inline-chip-dragging');
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('application/x-vibetools-chip', id);
            e.dataTransfer.setData('text/plain', dragLabel);
          }
        });

        chip.addEventListener('dragend', () => {
          draggedChipIdRef.current = null;
          chip.classList.remove('dt-inline-chip-dragging');
        });

        chip.appendChild(removeBtn);
      },
      [recomputeHasContent],
    );

    const createElementChip = useCallback(
      (ctx: ElementContext): HTMLSpanElement => {
        contextsMapRef.current.set(ctx.id, ctx);

        const chip = document.createElement('span');
        chip.className = 'dt-inline-chip';
        chip.dataset.chipKind = 'element';
        chip.title = `${ctx.selector}\nDrag to move · Click × to remove\n\n${ctx.htmlSnippet}`;

        const icon = document.createElement('span');
        icon.className = 'dt-inline-chip-icon';
        icon.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="22" y1="12" x2="18" y2="12"/><line x1="6" y1="12" x2="2" y2="12"/><line x1="12" y1="6" x2="12" y2="2"/><line x1="12" y1="22" x2="12" y2="18"/></svg>`;

        const label = document.createElement('span');
        label.className = 'dt-inline-chip-label';
        label.textContent = getElementChipLabel(ctx);

        chip.appendChild(icon);
        chip.appendChild(label);
        wireCommonChipHandlers(chip, ctx.id, getElementChipLabel(ctx), () => {
          contextsMapRef.current.delete(ctx.id);
        });
        return chip;
      },
      [wireCommonChipHandlers],
    );

    const createFileChip = useCallback(
      (att: FileAttachment): HTMLSpanElement => {
        filesMapRef.current.set(att.id, att);

        const isVoiceNote = att.kind === 'audio' && typeof att.durationSec === 'number';
        const displayLabel = isVoiceNote
          ? `Voice · ${formatClock(att.durationSec!)}`
          : att.name;

        const chip = document.createElement('span');
        chip.className = isVoiceNote
          ? 'dt-inline-chip dt-inline-voice-chip'
          : 'dt-inline-chip dt-inline-file-chip';
        chip.dataset.chipKind = 'file';
        chip.title = isVoiceNote
          ? `Voice dictation (${formatClock(att.durationSec!)}, ${formatFileSize(att.size)})\nDrag to move · Click × to remove`
          : `${att.name} (${att.mimeType}, ${formatFileSize(att.size)})\n${att.kind === 'image' && att.data ? 'Click to open · ' : ''}Drag to move · Click × to remove`;

        if (att.kind === 'image' && att.data) {
          const thumb = document.createElement('img');
          thumb.className = 'dt-inline-file-thumb';
          thumb.src = `data:${att.mimeType};base64,${att.data}`;
          thumb.alt = att.name;
          chip.appendChild(thumb);
          chip.classList.add('dt-image-chip');
          chip.addEventListener('click', (e) => {
            if ((e.target as HTMLElement).closest('.dt-inline-chip-remove')) return;
            e.preventDefault();
            openImagePreview(thumb.src, att.name);
          });
        } else if (isVoiceNote) {
          const icon = document.createElement('span');
          icon.className = 'dt-inline-chip-icon';
          icon.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" x2="12" y1="19" y2="22"/></svg>`;
          chip.appendChild(icon);
        } else {
          const icon = document.createElement('span');
          icon.className = 'dt-inline-chip-icon';
          icon.textContent = att.kind === 'audio' ? '♪' : '📄';
          chip.appendChild(icon);
        }

        const label = document.createElement('span');
        label.className = 'dt-inline-chip-label';
        label.textContent = displayLabel;
        chip.appendChild(label);

        wireCommonChipHandlers(chip, att.id, displayLabel, () => {
          filesMapRef.current.delete(att.id);
        });
        return chip;
      },
      [wireCommonChipHandlers],
    );

    const createMentionChip = useCallback(
      (file: ProjectFileMention) => {
        mentionsMapRef.current.set(file.id, file);
        const chip = document.createElement('span');
        chip.className = 'dt-inline-chip dt-inline-mention-chip';
        chip.contentEditable = 'false';
        chip.draggable = true;
        chip.dataset.chipId = file.id;
        chip.dataset.chipKind = 'mention';
        chip.title = file.path;

        const icon = document.createElement('span');
        icon.className = 'dt-inline-chip-icon';
        icon.innerHTML = file.isDirectory
          ? '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>'
          : '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="m10 13-2 2 2 2"/><path d="m14 17 2-2-2-2"/></svg>';
        chip.appendChild(icon);

        const label = document.createElement('span');
        label.className = 'dt-inline-chip-label';
        label.textContent = `@${file.name}`;
        chip.appendChild(label);

        wireCommonChipHandlers(chip, file.id, `@${file.path}`, () => {
          mentionsMapRef.current.delete(file.id);
        });
        return chip;
      },
      [wireCommonChipHandlers],
    );

    const insertNodesAtRange = useCallback(
      (nodes: HTMLElement[], explicitRange?: Range | null) => {
        const el = editorRef.current;
        if (!el || nodes.length === 0) return;

        el.focus();
        const sel = window.getSelection();
        let range: Range;

        if (explicitRange && el.contains(explicitRange.commonAncestorContainer)) {
          range = explicitRange.cloneRange();
        } else if (
          savedRangeRef.current &&
          el.contains(savedRangeRef.current.commonAncestorContainer)
        ) {
          range = savedRangeRef.current.cloneRange();
        } else if (
          sel &&
          sel.rangeCount > 0 &&
          el.contains(sel.getRangeAt(0).commonAncestorContainer)
        ) {
          range = sel.getRangeAt(0).cloneRange();
        } else {
          range = document.createRange();
          range.selectNodeContents(el);
          range.collapse(false);
        }

        const parentChip =
          range.startContainer.nodeType === Node.ELEMENT_NODE
            ? (range.startContainer as Element).closest('[data-chip-id]')
            : range.startContainer.parentElement?.closest('[data-chip-id]');
        if (parentChip) {
          range.setStartAfter(parentChip);
          range.collapse(true);
        }

        range.deleteContents();

        let lastInserted: Node | null = null;
        for (const chip of nodes) {
          range.insertNode(chip);
          const space = document.createTextNode(' ');
          chip.after(space);
          range.setStartAfter(space);
          range.collapse(true);
          lastInserted = space;
        }

        if (lastInserted) {
          placeCaretAfter(lastInserted);
        }
        recomputeHasContent();
      },
      [placeCaretAfter, recomputeHasContent],
    );

    const insertElementsAtCursor = useCallback(
      (contexts: ElementContext[]) => {
        if (contexts.length === 0) return;
        const chips = contexts.map((ctx) => createElementChip(ctx));
        insertNodesAtRange(chips);
      },
      [createElementChip, insertNodesAtRange],
    );

    const insertAttachmentAtCursor = useCallback(
      (attachment: FileAttachment) => {
        const chip = createFileChip(attachment);
        insertNodesAtRange([chip]);
      },
      [createFileChip, insertNodesAtRange],
    );

    const addFilesAtCursor = useCallback(
      async (fileList: FileList | File[], explicitRange?: Range | null) => {
        const files = Array.from(fileList);
        if (files.length === 0) return;
        const converted = await Promise.all(files.map((f) => fileToAttachment(f).catch(() => null)));
        const valid = converted.filter((a): a is FileAttachment => a !== null);
        if (valid.length === 0) return;
        const chips = valid.map((att) => createFileChip(att));
        insertNodesAtRange(chips, explicitRange);
      },
      [createFileChip, insertNodesAtRange],
    );

    const startAudioRecording = useCallback(async () => {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        setIsDictating(false);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : '';
        const mr = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);
        mediaChunksRef.current = [];
        recStartTimeRef.current = Date.now();

        mr.ondataavailable = (ev) => {
          if (ev.data.size > 0) mediaChunksRef.current.push(ev.data);
        };
        mr.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          const durationSec = Math.max(1, Math.round((Date.now() - recStartTimeRef.current) / 1000));
          const mime = (mr.mimeType || 'audio/webm').split(';')[0];
          const blob = new Blob(mediaChunksRef.current, { type: mime });
          if (blob.size > 0) {
            const data = await readAsBase64(blob);
            const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
            const att: FileAttachment = {
              id: `audio_${Date.now()}`,
              name: `voice-${formatClock(durationSec).replace(':', 'm')}s.${ext}`,
              mimeType: mime,
              size: blob.size,
              kind: 'audio',
              durationSec,
              data,
            };
            insertNodesAtRange([createFileChip(att)]);
          }
          mediaRecorderRef.current = null;
          setIsDictating(false);
        };
        mediaRecorderRef.current = mr;
        setIsDictating(true);
        mr.start(250);
      } catch {
        setIsDictating(false);
      }
    }, [insertNodesAtRange, createFileChip]);

    const toggleDictation = useCallback(async () => {
      if (isDictating) {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        } else {
          setIsDictating(false);
        }
        return;
      }

      await startAudioRecording();
    }, [isDictating, startAudioRecording]);

    const clear = useCallback(() => {
      const el = editorRef.current;
      if (el) el.innerHTML = '';
      contextsMapRef.current.clear();
      filesMapRef.current.clear();
      mentionsMapRef.current.clear();
      savedRangeRef.current = null;
      setHasContent(false);
      wrappedAtRef.current = null;
      setIsMultiline(false);
      setShowSideLines(false);
      setActiveCommandHint(null);
    }, []);

    const loadSegments = useCallback(
      (segments: UserMessageSegment[]) => {
        const el = editorRef.current;
        if (!el) return;
        el.innerHTML = '';
        contextsMapRef.current.clear();
        filesMapRef.current.clear();
        mentionsMapRef.current.clear();

        let lastNode: Node | null = null;
        for (const seg of segments) {
          if (seg.type === 'text') {
            const node = document.createTextNode(seg.text);
            el.appendChild(node);
            lastNode = node;
          } else if (seg.type === 'element') {
            const chip = createElementChip(seg.context);
            el.appendChild(chip);
            const space = document.createTextNode(' ');
            el.appendChild(space);
            lastNode = space;
          } else if (seg.type === 'file') {
            const chip = createFileChip(seg.attachment);
            el.appendChild(chip);
            const space = document.createTextNode(' ');
            el.appendChild(space);
            lastNode = space;
          } else if (seg.type === 'mention') {
            const chip = createMentionChip(seg.file);
            el.appendChild(chip);
            const space = document.createTextNode(' ');
            el.appendChild(space);
            lastNode = space;
          }
        }

        el.focus();
        if (lastNode) {
          placeCaretAfter(lastNode);
        }
        recomputeHasContent();
      },
      [createElementChip, createFileChip, createMentionChip, placeCaretAfter, recomputeHasContent],
    );

    useImperativeHandle(
      ref,
      () => ({
        insertElementsAtCursor,
        insertAttachmentAtCursor,
        loadSegments,
        focus: () => editorRef.current?.focus(),
        clear,
      }),
      [insertElementsAtCursor, insertAttachmentAtCursor, loadSegments, clear],
    );

    const serializeSegments = useCallback((): UserMessageSegment[] => {
      const el = editorRef.current;
      if (!el) return [];

      const segments: UserMessageSegment[] = [];
      const pushText = (text: string) => {
        if (!text) return;
        const last = segments[segments.length - 1];
        if (last && last.type === 'text') {
          last.text += text;
        } else {
          segments.push({ type: 'text', text });
        }
      };

      const walk = (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) {
          pushText(node.textContent || '');
          return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return;

        const elem = node as HTMLElement;
        const chipId = elem.dataset.chipId;
        if (chipId) {
          if (elem.dataset.chipKind === 'file') {
            const att = filesMapRef.current.get(chipId);
            if (att) segments.push({ type: 'file', attachment: att });
          } else if (elem.dataset.chipKind === 'mention') {
            const file = mentionsMapRef.current.get(chipId);
            if (file) segments.push({ type: 'mention', file });
          } else {
            const ctx = contextsMapRef.current.get(chipId);
            if (ctx) segments.push({ type: 'element', context: ctx });
          }
          return;
        }

        if (elem.tagName === 'BR') {
          pushText('\n');
          return;
        }

        const isBlock = elem.tagName === 'DIV' || elem.tagName === 'P';
        if (isBlock && segments.length > 0) {
          pushText('\n');
        }
        for (const child of Array.from(elem.childNodes)) {
          walk(child);
        }
      };

      for (const child of Array.from(el.childNodes)) {
        walk(child);
      }

      return segments;
    }, []);

    const handleSubmit = useCallback(
      async (forceSendNow = false) => {
        const segments = serializeSegments();
        const nonEmpty = segments.some(
          (s) =>
            s.type === 'element' ||
            s.type === 'file' ||
            s.type === 'mention' ||
            (s.type === 'text' && s.text.trim().length > 0),
        );
        if (!nonEmpty) return;

        clear();
        if (isRunning && !live) {
          if (forceSendNow && onSendNow) {
            await onSendNow(segments);
          } else if (onQueue) {
            onQueue(segments);
          }
          return;
        }
        await onSend(segments, []);
      },
      [isRunning, live, serializeSegments, clear, onSend, onQueue, onSendNow],
    );

    const commandsList = availableCommands.length > 0 ? availableCommands : FALLBACK_COMMANDS;

    const filteredSlashCommands = (() => {
      if (!slashMatch) return [];
      const q = slashMatch.query.toLowerCase();
      if (!q) return commandsList;
      const prefix: SlashCommandOption[] = [];
      const nameSub: SlashCommandOption[] = [];
      const descSub: SlashCommandOption[] = [];
      for (const cmd of commandsList) {
        const nameLower = cmd.name.toLowerCase();
        const descLower = (cmd.description || '').toLowerCase();
        if (nameLower.startsWith(q)) prefix.push(cmd);
        else if (nameLower.includes(q)) nameSub.push(cmd);
        else if (descLower.includes(q)) descSub.push(cmd);
      }
      return [...prefix, ...nameSub, ...descSub];
    })();

    const SLASH_PREVIEW_LIMIT = 4;
    const hasMoreSlashCommands = filteredSlashCommands.length > SLASH_PREVIEW_LIMIT;
    const visibleSlashCommands = hasMoreSlashCommands
      ? filteredSlashCommands.slice(0, SLASH_PREVIEW_LIMIT)
      : filteredSlashCommands;
    const totalLeftRows = visibleSlashCommands.length + (hasMoreSlashCommands ? 1 : 0);

    const clampedSlashIndex =
      totalLeftRows > 0 ? Math.min(slashIndex, totalLeftRows - 1) : 0;
    const isAllRowActive = hasMoreSlashCommands && clampedSlashIndex === visibleSlashCommands.length;
    const activeLeftCommand =
      !isAllRowActive && visibleSlashCommands[clampedSlashIndex]
        ? visibleSlashCommands[clampedSlashIndex]
        : null;
    const showAllPane = hasMoreSlashCommands && (slashAllOpen || isAllRowActive);

    const clampedMentionIndex =
      mentionFiles.length > 0 ? Math.min(mentionIndex, mentionFiles.length - 1) : 0;

    useEffect(() => {
      if (!mentionMatch) return;
      let cancelled = false;
      const q = mentionMatch.query;
      const timer = setTimeout(() => {
        apiFetch(`/files?q=${encodeURIComponent(q)}`)
          .then((r) => (r.ok ? r.json() : { files: [] }))
          .then((data: { files?: Array<{ path: string; name: string; uri: string }> }) => {
            if (!cancelled) {
              setMentionFiles(Array.isArray(data.files) ? data.files : []);
              setMentionIndex(0);
            }
          })
          .catch(() => {
            if (!cancelled) setMentionFiles([]);
          });
      }, 60);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }, [mentionMatch?.query, Boolean(mentionMatch)]);

    useEffect(() => {
      if (!mentionMatch) return;
      mentionItemRefs.current[clampedMentionIndex]?.scrollIntoView({ block: 'nearest' });
    }, [mentionMatch, clampedMentionIndex]);

    useEffect(() => {
      if (!slashMatch && !mentionMatch) {
        setSlashAllOpen(false);
        setSlashAllHoverIdx(null);
        return;
      }
      const updatePlacement = () => {
        const card = composerCardRef.current;
        if (!card) return;
        const rect = card.getBoundingClientRect();
        const spaceAbove = Math.max(0, rect.top - 10);
        const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - 10);
        if (spaceAbove >= 150 || spaceAbove >= spaceBelow) {
          setSlashPlacement({ dir: 'up', maxHeight: Math.max(110, Math.floor(spaceAbove)) });
        } else {
          setSlashPlacement({ dir: 'down', maxHeight: Math.max(110, Math.floor(spaceBelow)) });
        }
      };
      updatePlacement();
      window.addEventListener('resize', updatePlacement);
      return () => window.removeEventListener('resize', updatePlacement);
    }, [slashMatch, mentionMatch, layout]);

    useEffect(() => {
      if (!slashMatch) return;
      const btn = slashItemRefs.current[clampedSlashIndex];
      btn?.scrollIntoView({ block: 'nearest' });
    }, [slashMatch, clampedSlashIndex]);

    const detectSlashCommand = useCallback(() => {
      const editor = editorRef.current;
      const sel = window.getSelection();
      if (!editor || !sel || sel.rangeCount === 0 || !sel.isCollapsed) {
        setSlashMatch(null);
        setMentionMatch(null);
        return;
      }
      const range = sel.getRangeAt(0);
      if (
        range.startContainer.nodeType !== Node.TEXT_NODE ||
        !editor.contains(range.startContainer)
      ) {
        setSlashMatch(null);
        setMentionMatch(null);
        return;
      }
      const textNode = range.startContainer as Text;
      const before = (textNode.textContent || '').slice(0, range.startOffset);

      const mMatch = /(^|\s)@([^\s]*)$/.exec(before);
      if (mMatch) {
        const leadingSpaceLen = mMatch[1].length;
        const startOffset = range.startOffset - mMatch[0].length + leadingSpaceLen;
        const query = mMatch[2] || '';
        setSlashMatch(null);
        setMentionMatch((prev) => {
          if (!prev || prev.query !== query) setMentionIndex(0);
          return { query, node: textNode, startOffset, endOffset: range.startOffset };
        });
        return;
      }
      setMentionMatch(null);

      const match = /(^|\s)\/([^\s]*)$/.exec(before);
      if (!match) {
        setSlashMatch(null);
        // If user just typed "/<cmd> " with no arguments yet, surface its ACP input.hint
        const fullText = editor.textContent || '';
        const argMatch = /^\/([^\s]+)\s+$/.exec(fullText);
        if (argMatch) {
          const cmdName = argMatch[1];
          const found = availableCommands.find(
            (c) => c.name.toLowerCase() === cmdName.toLowerCase() && c.inputHint,
          );
          setActiveCommandHint(
            found && found.inputHint ? { name: found.name, hint: found.inputHint } : null,
          );
        } else {
          setActiveCommandHint(null);
        }
        return;
      }
      setActiveCommandHint(null);
      const leadingSpaceLen = match[1].length;
      const startOffset = range.startOffset - match[0].length + leadingSpaceLen;
      const query = match[2] || '';
      setSlashMatch((prev) => {
        if (!prev || prev.query !== query) {
          setSlashIndex(0);
          setSlashAllOpen(false);
          setSlashAllHoverIdx(null);
        }
        return { query, node: textNode, startOffset, endOffset: range.startOffset };
      });
      if (availableCommands.length === 0 && !warmupRequestedRef.current) {
        warmupRequestedRef.current = true;
        onWarmup?.();
      }
    }, [availableCommands, onWarmup]);

    const applyMentionFile = useCallback(
      (file: { path: string; name: string; uri: string }) => {
        const editor = editorRef.current;
        if (!editor || !mentionMatch) return;
        const { node, startOffset, endOffset } = mentionMatch;
        if (editor.contains(node)) {
          const range = document.createRange();
          range.setStart(node, startOffset);
          range.setEnd(node, endOffset);
          const mention: ProjectFileMention = {
            id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            path: file.path,
            name: file.name,
            uri: file.uri,
          };
          const chip = createMentionChip(mention);
          insertNodesAtRange([chip], range);
        }
        setMentionMatch(null);
        setMentionIndex(0);
        recomputeHasContent();
        editor.focus();
      },
      [mentionMatch, createMentionChip, insertNodesAtRange, recomputeHasContent],
    );

    const applySlashCommand = useCallback(
      (cmd: SlashCommandOption) => {
        const editor = editorRef.current;
        if (!editor || !slashMatch) return;
        const { node, startOffset, endOffset } = slashMatch;
        if (editor.contains(node)) {
          const text = node.textContent || '';
          const replacement = `/${cmd.name} `;
          node.textContent = text.slice(0, startOffset) + replacement + text.slice(endOffset);
          const nextPos = startOffset + replacement.length;
          const range = document.createRange();
          range.setStart(node, nextPos);
          range.collapse(true);
          const sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(range);
          }
          savedRangeRef.current = range.cloneRange();
        }
        setSlashMatch(null);
        setSlashIndex(0);
        setActiveCommandHint(
          cmd.inputHint ? { name: cmd.name, hint: cmd.inputHint } : null,
        );
        recomputeHasContent();
        editor.focus();
      },
      [slashMatch, recomputeHasContent],
    );

    const handleKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (mentionMatch && mentionFiles.length > 0) {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setMentionIndex((prev) => (prev + 1) % mentionFiles.length);
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            setMentionIndex((prev) => (prev - 1 + mentionFiles.length) % mentionFiles.length);
            return;
          }
          if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
            e.preventDefault();
            const chosen = mentionFiles[clampedMentionIndex];
            if (chosen) applyMentionFile(chosen);
            return;
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            setMentionMatch(null);
            return;
          }
        } else if (mentionMatch && e.key === 'Escape') {
          e.preventDefault();
          setMentionMatch(null);
          return;
        }

        if (slashMatch && totalLeftRows > 0) {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setSlashAllOpen(false);
            setSlashIndex((prev) => (prev + 1) % totalLeftRows);
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            setSlashAllOpen(false);
            setSlashIndex((prev) => (prev - 1 + totalLeftRows) % totalLeftRows);
            return;
          }
          if (e.key === 'ArrowRight' && isAllRowActive) {
            e.preventDefault();
            setSlashAllOpen(true);
            return;
          }
          if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
            e.preventDefault();
            if (isAllRowActive) {
              setSlashAllOpen(true);
              return;
            }
            if (activeLeftCommand) applySlashCommand(activeLeftCommand);
            return;
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            setSlashMatch(null);
            return;
          }
        } else if (slashMatch && e.key === 'Escape') {
          e.preventDefault();
          setSlashMatch(null);
          return;
        }

        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          const mod = isMac ? e.metaKey : e.ctrlKey;
          void handleSubmit(mod);
        }
      },
      [
        mentionMatch,
        mentionFiles,
        clampedMentionIndex,
        applyMentionFile,
        slashMatch,
        totalLeftRows,
        isAllRowActive,
        activeLeftCommand,
        applySlashCommand,
        isMac,
        handleSubmit,
      ],
    );

    const handlePaste = useCallback(
      (e: React.ClipboardEvent<HTMLDivElement>) => {
        const pastedFiles = Array.from(e.clipboardData.files || []);
        if (pastedFiles.length > 0) {
          e.preventDefault();
          saveSelection();
          void addFilesAtCursor(pastedFiles);
          return;
        }

        e.preventDefault();
        const text = e.clipboardData.getData('text/plain');
        if (!text) return;
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const textNode = document.createTextNode(text);
        range.insertNode(textNode);
        placeCaretAfter(textNode);
        recomputeHasContent();
      },
      [addFilesAtCursor, placeCaretAfter, recomputeHasContent, saveSelection],
    );

    const handleContainerDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
      if (draggedChipIdRef.current) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        return;
      }
      if (e.dataTransfer.types.includes('Files')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setIsDraggingFile(true);
      }
    }, []);

    const handleContainerDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
        setIsDraggingFile(false);
      }
    }, []);

    useEffect(() => {
      if (!openDockToolId) return;
      const onDown = (e: MouseEvent) => {
        if (dockChipsRef.current && !dockChipsRef.current.contains(e.target as Node)) {
          setOpenDockToolId(null);
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          setOpenDockToolId(null);
        }
      };
      document.addEventListener('mousedown', onDown);
      document.addEventListener('keydown', onKey, true);
      return () => {
        document.removeEventListener('mousedown', onDown);
        document.removeEventListener('keydown', onKey, true);
      };
    }, [openDockToolId]);

    const handleContainerDrop = useCallback(
      (e: React.DragEvent<HTMLDivElement>) => {
        setIsDraggingFile(false);
        const editor = editorRef.current;

        if (!draggedChipIdRef.current && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          const dropRange = getCaretRangeFromPoint(e.clientX, e.clientY);
          void addFilesAtCursor(e.dataTransfer.files, dropRange);
          return;
        }

        const chipId =
          draggedChipIdRef.current || e.dataTransfer.getData('application/x-vibetools-chip');
        if (!chipId || !editor) return;

        e.preventDefault();
        const existingChip = editor.querySelector<HTMLElement>(
          `[data-chip-id="${CSS.escape(chipId)}"]`,
        );
        if (!existingChip) return;

        let dropRange = getCaretRangeFromPoint(e.clientX, e.clientY);
        if (!dropRange || !editor.contains(dropRange.startContainer)) {
          dropRange = document.createRange();
          dropRange.selectNodeContents(editor);
          dropRange.collapse(false);
        }

        const targetChip =
          dropRange.startContainer.nodeType === Node.ELEMENT_NODE
            ? (dropRange.startContainer as Element).closest('[data-chip-id]')
            : dropRange.startContainer.parentElement?.closest('[data-chip-id]');

        if (targetChip === existingChip) {
          draggedChipIdRef.current = null;
          return;
        }

        if (targetChip) {
          const rect = targetChip.getBoundingClientRect();
          if (e.clientX < rect.left + rect.width / 2) {
            dropRange.setStartBefore(targetChip);
          } else {
            dropRange.setStartAfter(targetChip);
          }
          dropRange.collapse(true);
        }

        existingChip.remove();
        dropRange.insertNode(existingChip);
        if (!existingChip.nextSibling) {
          const space = document.createTextNode(' ');
          existingChip.after(space);
          placeCaretAfter(space);
        } else {
          placeCaretAfter(existingChip);
        }

        draggedChipIdRef.current = null;
        recomputeHasContent();
        editor.focus();
      },
      [addFilesAtCursor, placeCaretAfter, recomputeHasContent],
    );

    const commands = availableCommands.length > 0 ? availableCommands : FALLBACK_COMMANDS;
    const activeModeObj = availableModes.find((m) => m.id === mode);
    const activeModeLabel = activeModeObj?.name ?? mode;

    const activeModelObj =
      availableModels.find((m) => m.modelId === model) ?? availableModels[0] ?? null;
    const activeModelSplit = activeModelObj
      ? splitModelLabel(activeModelObj.name)
      : { base: 'Model' };
    const modelGroups = groupModels(availableModels);

    const usagePct =
      usage && usage.size > 0 ? Math.min(100, Math.round((usage.used / usage.size) * 100)) : 0;
    const usageTone = usagePct >= 90 ? 'danger' : usagePct >= 70 ? 'warn' : 'normal';

    const leftControls = (
      <div className="dt-plus-wrap" ref={menuRef}>
        <button
          type="button"
          className="dt-plus-btn"
          data-open={menuOpen}
          data-picking={picking}
          onMouseDown={(e) => {
            e.preventDefault();
            saveSelection();
          }}
          onClick={() => {
            setMenuOpen((v) => !v);
            setMenuView('main');
          }}
          aria-label="Add context or options"
          aria-expanded={menuOpen}
          title="Pick element, add files, slash commands, permission mode"
        >
          <Plus size={15} />
        </button>

        {menuOpen && (
          <div className="dt-menu-popover" data-dir={popoverDir} data-view={menuView} role="menu">
            {menuView === 'main' && (
              <>
                {onTogglePick && (
                  <button
                    type="button"
                    className="dt-menu-item"
                    role="menuitem"
                    title={`Pick element on page (${modHint} for multi-select)`}
                    onClick={() => {
                      setMenuOpen(false);
                      onTogglePick();
                    }}
                  >
                    <Crosshair size={14} className="dt-menu-icon" />
                    <span className="dt-menu-label">Pick element</span>
                    <span className="dt-menu-hint">{isMac ? '⌘ E' : 'Ctrl E'}</span>
                  </button>
                )}

                {onCapturePageScreenshot && (
                  <button
                    type="button"
                    className="dt-menu-item"
                    role="menuitem"
                    title="Capture current visible page and attach to prompt"
                    onClick={() => {
                      setMenuOpen(false);
                      onCapturePageScreenshot();
                    }}
                  >
                    <Camera size={14} className="dt-menu-icon" />
                    <span className="dt-menu-label">Attach page screenshot</span>
                  </button>
                )}

                {onCaptureAreaScreenshot && (
                  <button
                    type="button"
                    className="dt-menu-item"
                    role="menuitem"
                    title="Fold panel and drag to capture a region of the page"
                    onClick={() => {
                      setMenuOpen(false);
                      onCaptureAreaScreenshot();
                    }}
                  >
                    <Crop size={14} className="dt-menu-icon" />
                    <span className="dt-menu-label">Screenshot area</span>
                  </button>
                )}

                <button
                  type="button"
                  className="dt-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                >
                  <Paperclip size={14} className="dt-menu-icon" />
                  <span className="dt-menu-label">Add files or photos</span>
                  <span className="dt-menu-hint">{isMac ? '⌘ U' : 'Ctrl U'}</span>
                </button>

                <button
                  type="button"
                  className="dt-menu-item"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    void (async () => {
                      const res = await apiFetch('/pick-directory', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ defaultPath: cwd || undefined }),
                      });
                      if (!res.ok) return;
                      const data = (await res.json()) as {
                        ok: boolean;
                        path?: string;
                        name?: string;
                        uri?: string;
                      };
                      if (!data.ok || !data.path || !data.uri) return;
                      const mention: ProjectFileMention = {
                        id: `dir_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                        path: data.path,
                        name: data.name || getFolderName(data.path),
                        uri: data.uri,
                        isDirectory: true,
                      };
                      insertNodesAtRange([createMentionChip(mention)]);
                    })();
                  }}
                >
                  <Folder size={14} className="dt-menu-icon" />
                  <span className="dt-menu-label">Add folder</span>
                </button>

                <button
                  type="button"
                  className="dt-menu-item"
                  role="menuitem"
                  onClick={() => setMenuView('commands')}
                >
                  <SlashSquare size={14} className="dt-menu-icon" />
                  <span className="dt-menu-label">Slash commands</span>
                  <span className="dt-menu-hint">{isMac ? '⌘ /' : 'Ctrl /'}</span>
                  <ChevronRight size={13} className="dt-menu-chevron" />
                </button>

                {plusMenuTools.length > 0 && (
                  <>
                    <div className="dt-menu-divider" />
                    {plusMenuTools.map((tool) => {
                      if (!tool.definition) return null;
                      const label = tool.definition.slotLabel || tool.definition.title;
                      const hasDirectAction = typeof tool.definition.onMenuAction === 'function';
                      return (
                        <button
                          key={tool.meta.id}
                          type="button"
                          className="dt-menu-item"
                          role="menuitem"
                          data-plus-tool={tool.meta.id}
                          title={tool.definition.description || tool.definition.title}
                          onClick={() => {
                            if (hasDirectAction && tool.definition?.onMenuAction) {
                              setMenuOpen(false);
                              setMenuView('main');
                              const baseCtx = createToolContext(tool.meta, false);
                              void Promise.resolve(
                                tool.definition.onMenuAction({
                                  ...baseCtx,
                                  insertText: insertTextAtCursor,
                                  insertAttachment: insertAttachmentAtCursor,
                                }),
                              ).catch(() => {});
                            } else {
                              setMenuView(`tool:${tool.meta.id}`);
                            }
                          }}
                        >
                          <Wrench size={13} className="dt-menu-icon" />
                          <span className="dt-menu-label">{label}</span>
                          {!hasDirectAction && <ChevronRight size={13} className="dt-menu-chevron" />}
                        </button>
                      );
                    })}
                  </>
                )}
              </>
            )}

            {menuView.startsWith('tool:') && (() => {
              const tid = menuView.slice('tool:'.length);
              const tool = plusMenuTools.find((t) => t.meta.id === tid);
              if (!tool || !tool.definition) return null;
              return (
                <>
                  <button
                    type="button"
                    className="dt-menu-back"
                    onClick={() => setMenuView('main')}
                  >
                    <ChevronLeft size={13} />
                    <span>{tool.definition.title}</span>
                  </button>
                  <div className="dt-menu-tool-body">
                    <VibecoolRenderer
                      meta={tool.meta}
                      definition={tool.definition}
                      onFixToolError={onFixToolError}
                    />
                  </div>
                </>
              );
            })()}

            {menuView === 'commands' && (
              <>
                <button
                  type="button"
                  className="dt-menu-back"
                  onClick={() => setMenuView('main')}
                >
                  <ChevronLeft size={13} />
                  <span>Slash commands</span>
                </button>
                <div className="dt-menu-scroll">
                  {commands.map((cmd) => (
                    <button
                      key={cmd.name}
                      type="button"
                      className="dt-menu-item dt-menu-item-col"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setMenuView('main');
                        insertTextAtCursor(`/${cmd.name} `);
                      }}
                    >
                      <span className="dt-menu-cmd">/{cmd.name}</span>
                      {cmd.description && (
                        <span className="dt-menu-desc">{cmd.description}</span>
                      )}
                    </button>
                  ))}
                </div>
              </>
            )}

            {menuView === 'modes' && (
              <>
                <button
                  type="button"
                  className="dt-menu-back"
                  onClick={() => setMenuView('main')}
                >
                  <ChevronLeft size={13} />
                  <span>Permission mode</span>
                </button>
                {availableModes.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className="dt-menu-item"
                    role="menuitemradio"
                    aria-checked={mode === m.id}
                    onClick={() => {
                      onModeChange(m.id);
                      setMenuOpen(false);
                      setMenuView('main');
                    }}
                  >
                    <div className="dt-menu-mode-col">
                      <span className="dt-menu-label">{m.name}</span>
                      {m.description && (
                        <span className="dt-menu-desc">{m.description}</span>
                      )}
                    </div>
                    {mode === m.id && <Check size={13} className="dt-menu-check" />}
                  </button>
                ))}
              </>
            )}
          </div>
        )}
      </div>
    );

    const rightActionControl = (
      <div className="dt-composer-actions">
        <button
          type="button"
          className="dt-mic-btn"
          data-recording={isDictating}
          onMouseDown={(e) => {
            e.preventDefault();
            saveSelection();
          }}
          onClick={() => void toggleDictation()}
          title={
            isDictating
              ? 'Stop recording and insert voice chip'
              : 'Record voice dictation (inserts inline audio chip)'
          }
          aria-label={isDictating ? 'Stop dictation' : 'Voice dictation'}
        >
          {isDictating ? (
            <>
              <MicOff size={14} />
              <span className="dt-rec-timer">
                {Math.floor(recordingSec / 60)}:{String(recordingSec % 60).padStart(2, '0')}
              </span>
            </>
          ) : (
            <Mic size={15} />
          )}
        </button>

        {hasContent && (
          <button
            type="button"
            className="dt-send-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void handleSubmit(false)}
            title={isRunning && !live ? 'Queue message (Enter)' : 'Send message (Enter)'}
            aria-label={isRunning && !live ? 'Queue message' : 'Send message'}
          >
            <ArrowUp size={15} strokeWidth={2.25} />
          </button>
        )}

        {isRunning && !live && (
          <button
            type="button"
            className="dt-mic-btn dt-stop-pill"
            onClick={() => void onCancel()}
            title="Stop generation"
            aria-label="Stop generation"
          >
            <Square size={12} />
          </button>
        )}
      </div>
    );

    const activePlaceholder = live
      ? 'Write to this session in Claude Code'
      : isRunning
      ? isMac
        ? 'Enter to queue · ⌘↵ to send now'
        : 'Enter to queue · Ctrl↵ to send now'
      : placeholder;

    const editorSurface = (
      <div
        ref={editorRef}
        className="dt-composer-editor"
        contentEditable
        // What the user types stays as it is.
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        role="textbox"
        aria-multiline="true"
        aria-label="Chat message input"
        data-placeholder={activePlaceholder}
        data-empty={!hasContent}
        onInput={() => {
          recomputeHasContent();
          saveSelection();
          detectSlashCommand();
        }}
        onKeyUp={() => {
          saveSelection();
          detectSlashCommand();
        }}
        onMouseUp={() => {
          saveSelection();
          detectSlashCommand();
        }}
        onBlur={() => {
          saveSelection();
          setTimeout(() => {
            setSlashMatch(null);
            setMentionMatch(null);
          }, 150);
        }}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        suppressContentEditableWarning
      />
    );

    return (
      <div
        className="dt-composer-box"
        data-layout={layout}
        data-file-drop={isDraggingFile}
        onDragOver={handleContainerDragOver}
        onDragLeave={handleContainerDragLeave}
        onDrop={handleContainerDrop}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) {
              void addFilesAtCursor(e.target.files);
              e.target.value = '';
            }
          }}
        />

        {mentionMatch && (
          <div
            className="dt-slash-shell"
            data-dir={slashPlacement.dir}
            style={{ maxHeight: `${slashPlacement.maxHeight}px` }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <div
              className="dt-slash-popover dt-mention-popover"
              role="listbox"
              aria-label="Project files"
              style={{ maxHeight: `${slashPlacement.maxHeight}px` }}
            >
              <div className="dt-slash-header">
                <span>Project files</span>
              </div>
              {mentionFiles.length === 0 ? (
                <div className="dt-slash-empty">No matching files</div>
              ) : (
                <div className="dt-slash-list">
                  {mentionFiles.map((f, idx) => {
                    const isActive = idx === clampedMentionIndex;
                    const dir = f.path.includes('/')
                      ? f.path.slice(0, f.path.lastIndexOf('/'))
                      : '';
                    return (
                      <button
                        key={f.path}
                        ref={(el) => {
                          mentionItemRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        className="dt-slash-item dt-mention-item"
                        data-active={isActive}
                        title={f.path}
                        onMouseEnter={() => setMentionIndex(idx)}
                        onClick={() => applyMentionFile(f)}
                      >
                        <FileCode size={13} className="dt-mention-icon" />
                        <span className="dt-mention-name">{f.name}</span>
                        {dir && <span className="dt-mention-dir">{dir}</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {slashMatch && (
          <div
            className="dt-slash-shell"
            data-dir={slashPlacement.dir}
            style={{ maxHeight: `${slashPlacement.maxHeight}px` }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <div
              className="dt-slash-popover"
              role="listbox"
              aria-label="Slash commands"
              style={{ maxHeight: `${slashPlacement.maxHeight}px` }}
            >
              <div className="dt-slash-header">
                <span>Commands</span>
                {availableCommands.length === 0 && (
                  <span className="dt-slash-hint">Loading ACP…</span>
                )}
              </div>
              {filteredSlashCommands.length === 0 ? (
                <div className="dt-slash-empty">No matching commands</div>
              ) : (
                <div className="dt-slash-list">
                  {visibleSlashCommands.map((cmd, idx) => {
                    const isActive = !showAllPane && idx === clampedSlashIndex;
                    return (
                      <button
                        key={cmd.name}
                        ref={(el) => {
                          slashItemRefs.current[idx] = el;
                        }}
                        type="button"
                        role="option"
                        aria-selected={isActive}
                        className="dt-slash-item"
                        data-active={isActive}
                        onMouseEnter={() => {
                          setSlashAllOpen(false);
                          setSlashIndex(idx);
                        }}
                        onClick={() => applySlashCommand(cmd)}
                      >
                        <span className="dt-slash-name">{cmd.name}</span>
                      </button>
                    );
                  })}

                  {hasMoreSlashCommands && (
                    <button
                      ref={(el) => {
                        slashItemRefs.current[visibleSlashCommands.length] = el;
                      }}
                      type="button"
                      className="dt-slash-all-row"
                      data-active={showAllPane}
                      onMouseEnter={() => {
                        setSlashIndex(visibleSlashCommands.length);
                        setSlashAllOpen(true);
                      }}
                      onClick={() => {
                        setSlashIndex(visibleSlashCommands.length);
                        setSlashAllOpen(true);
                      }}
                    >
                      <span>All matching commands</span>
                      <ChevronRight size={13} />
                    </button>
                  )}
                </div>
              )}
            </div>

            {showAllPane ? (
              <div
                className="dt-slash-side-pane dt-slash-all-pane"
                role="listbox"
                aria-label="All matching commands"
                style={{ maxHeight: `${slashPlacement.maxHeight}px` }}
              >
                <div className="dt-slash-list">
                  {filteredSlashCommands.map((cmd, idx) => (
                    <button
                      key={cmd.name}
                      type="button"
                      role="option"
                      aria-selected={slashAllHoverIdx === idx}
                      className="dt-slash-item"
                      data-active={slashAllHoverIdx === idx}
                      title={cmd.description || `/${cmd.name}`}
                      onMouseEnter={() => setSlashAllHoverIdx(idx)}
                      onClick={() => applySlashCommand(cmd)}
                    >
                      <span className="dt-slash-name">{cmd.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              (activeLeftCommand?.description || activeLeftCommand?.inputHint) && (
                <div
                  className="dt-slash-side-pane dt-slash-desc-pane"
                  style={{ maxHeight: `${slashPlacement.maxHeight}px` }}
                >
                  {activeLeftCommand.inputHint && (
                    <div className="dt-slash-usage">
                      /{activeLeftCommand.name} {activeLeftCommand.inputHint}
                    </div>
                  )}
                  {activeLeftCommand.description && (
                    <div>{activeLeftCommand.description}</div>
                  )}
                </div>
              )
            )}
          </div>
        )}

        {activeCommandHint && !slashMatch && !mentionMatch && (
          <div className="dt-cmd-hint-bar" aria-live="polite">
            <code>/{activeCommandHint.name}</code>
            <span>{activeCommandHint.hint}</span>
          </div>
        )}

        {onOpenTools && (
          <div className="dt-welcome-tools-row vn-tools-anchor-row" data-layout={layout}>
            {toolsOpen && toolsPopover && (
              <div
                ref={toolsPopoverRef}
                className="vn-tools-anchored-popover"
                role="dialog"
                aria-label="Tools"
              >
                {toolsPopover}
              </div>
            )}

            <div className="dt-tools-strip" ref={dockChipsRef}>
              <button
                type="button"
                className="dt-tools-btn"
                data-testid="tools-btn"
                data-open={toolsOpen}
                data-new-tool-pulse={Boolean(newToolToast && !toolsOpen)}
                aria-expanded={toolsOpen}
                aria-label="Tools"
                title="Open Vibeness tools"
                onClick={() => onOpenTools(newToolToast?.toolId)}
              >
                <Wrench size={12} />
                <span>Tools</span>
                {toolsCount > 0 && <span className="dt-tools-count">{toolsCount}</span>}
                {hasNewTool && !toolsOpen && <span className="dt-tools-dot" aria-hidden="true" />}
              </button>

              {newToolToast && !toolsOpen && (
                <button
                  type="button"
                  className="vn-new-tool-inline-chip"
                  data-testid="new-tool-toast"
                  onMouseEnter={() => onPauseNewToolToast?.(true)}
                  onMouseLeave={() => onPauseNewToolToast?.(false)}
                  onClick={() => onOpenTools(newToolToast.toolId)}
                  title={newToolToast.description || newToolToast.title}
                >
                  <span className="dt-new-tool-chip-dot" aria-hidden="true" />
                  <span className="dt-new-tool-chip-name">{newToolToast.title}</span>
                  <span className="dt-new-tool-chip-tag">New →</span>
                </button>
              )}

              {dockSlotTools.map((tool) => {
                if (!tool.definition) return null;
                const isOpen = openDockToolId === tool.meta.id;
                const label = tool.definition.slotLabel || tool.definition.title;
                return (
                  <div key={tool.meta.id} className="dt-dock-chip-wrap">
                    <button
                      type="button"
                      className="dt-dock-chip"
                      data-tool-slot-chip={tool.meta.id}
                      data-open={isOpen}
                      aria-expanded={isOpen}
                      title={tool.definition.description || tool.definition.title}
                      onClick={() => setOpenDockToolId((cur) => (cur === tool.meta.id ? null : tool.meta.id))}
                    >
                      <span className="dt-dock-chip-label">{label}</span>
                      <ChevronDown size={11} className="dt-dock-chip-caret" />
                    </button>
                    {isOpen && (
                      <div
                        className="dt-custom-popover dt-dock-chip-popover dt-popover-left"
                        data-dir="up"
                        role="menu"
                      >
                        <div className="dt-dock-chip-popover-head">{tool.definition.title}</div>
                        <div className="dt-dock-chip-popover-body">
                          <VibecoolRenderer
                            meta={tool.meta}
                            definition={tool.definition}
                            onFixToolError={onFixToolError}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {aboveComposerTools.length > 0 && (
          <div className="dt-above-composer-bar" data-testid="above-composer-slot">
            {aboveComposerTools.map((tool) =>
              tool.definition ? (
                <div
                  key={tool.meta.id}
                  className="dt-above-composer-item"
                  data-above-tool={tool.meta.id}
                  title={tool.definition.title}
                >
                  <VibecoolRenderer
                    meta={tool.meta}
                    definition={tool.definition}
                    compactMode
                    onFixToolError={onFixToolError}
                  />
                </div>
              ) : null,
            )}
          </div>
        )}

        <div
          ref={composerCardRef}
          className={isWelcome ? 'dt-composer dt-composer-welcome' : 'dt-composer dt-composer-docked'}
          data-multiline={isWelcome || isMultiline}
          data-side-lines={isWelcome || showSideLines}
        >
          <span className="dt-xhair dt-xhair-top" aria-hidden="true" />
          <span className="dt-xhair dt-xhair-bottom" aria-hidden="true" />
          <span className="dt-xhair dt-xhair-left" aria-hidden="true" />
          <span className="dt-xhair dt-xhair-right" aria-hidden="true" />
          {/* The same elements for one line and for several: what is typed lives in the DOM of the editor. */}
          <div className="vn-composer-fields">
            {leftControls}
            {editorSurface}
            {rightActionControl}
          </div>
        </div>

        {/* Footer metadata bar */}
        <div className="dt-footer-bar">
          <div className="dt-footer-left">
            <div className="vn-env-breadcrumb">
              {/* Host segment */}
              {isWelcome && onSelectHost ? (
                <div className="dt-dropdown-wrap" ref={footerHostRef}>
                  {(() => {
                    const activeHost = hostOptions.find((h) => h.id === activeHostId);
                    const isRemote = activeHostId !== 'local';
                    const label = isRemote ? activeHost?.name || activeHostId : 'Local';
                    return (
                      <>
                        <button
                          type="button"
                          className="dt-meta-trigger vn-env-part vn-footer-host-btn"
                          data-open={footerHostOpen}
                          data-remote={isRemote}
                          onClick={() => {
                            setFooterFolderOpen(false);
                            setFooterHostOpen((v) => !v);
                          }}
                          title={
                            isRemote
                              ? `Remote host: ${label}${activeHost?.latencyMs ? ` (${activeHost.latencyMs}ms)` : ''} — click to switch`
                              : 'Target machine: Local — click to switch'
                          }
                        >
                          {isRemote ? (
                            <span className="vn-host-icon-wrap">
                              <Server size={12} />
                              <span
                                className={`vn-host-led ${activeHost?.online ? 'is-online' : 'is-offline'}`}
                              />
                            </span>
                          ) : (
                            <Laptop size={12} />
                          )}
                          <span className="vn-footer-host-name">{label}</span>
                        </button>
                        {footerHostOpen && (
                          <div className="dt-custom-popover dt-popover-left vn-host-popover" data-dir="up" role="menu">
                            <button
                              type="button"
                              className="dt-menu-item vn-host-menu-item"
                              onClick={() => {
                                onSelectHost('local');
                                setFooterHostOpen(false);
                              }}
                            >
                              <span className="vn-host-menu-row">
                                <span className="vn-host-icon-wrap">
                                  <Laptop size={13} />
                                </span>
                                <span className="dt-menu-label">Local</span>
                              </span>
                              <span className="vn-host-menu-right">
                                {activeHostId === 'local' && <Check size={13} className="dt-menu-check" />}
                              </span>
                            </button>
                            {hostOptions.map((h) => (
                              <button
                                key={h.id}
                                type="button"
                                className="dt-menu-item vn-host-menu-item"
                                onClick={() => {
                                  onSelectHost(h.id);
                                  setFooterHostOpen(false);
                                }}
                              >
                                <span className="vn-host-menu-row">
                                  <span className="vn-host-icon-wrap">
                                    <Server size={13} />
                                    <span
                                      className={`vn-host-led ${h.online ? 'is-online' : 'is-offline'}`}
                                    />
                                  </span>
                                  <span className="dt-menu-label">{h.name}</span>
                                </span>
                                <span className="vn-host-menu-right">
                                  {h.online && h.latencyMs ? (
                                    <span className="vn-host-menu-rtt">{h.latencyMs}ms</span>
                                  ) : !h.online ? (
                                    <span className="vn-host-menu-rtt">offline</span>
                                  ) : null}
                                  {activeHostId === h.id && <Check size={13} className="dt-menu-check" />}
                                </span>
                              </button>
                            ))}
                            {onAddHost && (
                              <>
                                <div className="vn-host-menu-sep" />
                                <button
                                  type="button"
                                  className="dt-menu-item vn-host-menu-item vn-host-menu-add"
                                  onClick={() => {
                                    setFooterHostOpen(false);
                                    onAddHost();
                                  }}
                                >
                                  <span className="vn-host-menu-row">
                                    <span className="vn-host-icon-wrap">
                                      <Plus size={13} />
                                    </span>
                                    <span className="dt-menu-label">Add remote host…</span>
                                  </span>
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              ) : !isWelcome && activeHostId !== 'local' ? (
                <span
                  className="vn-footer-cwd vn-footer-host-static"
                  title={`Running on remote host: ${hostOptions.find((h) => h.id === activeHostId)?.name || activeHostId}`}
                >
                  <Server size={11} />
                  <span className="vn-footer-host-name">
                    {hostOptions.find((h) => h.id === activeHostId)?.name || activeHostId}
                  </span>
                </span>
              ) : null}

              {(isWelcome && onSelectHost) || (!isWelcome && activeHostId !== 'local') ? (
                <span className="vn-env-sep" aria-hidden="true">/</span>
              ) : null}

              {/* Folder segment with per-host Recents + Browse */}
              {isWelcome && (onPickFolder || onSelectFolder) ? (
                <div className="dt-dropdown-wrap" ref={footerFolderRef}>
                  <button
                    type="button"
                    className="dt-meta-trigger vn-env-part"
                    data-open={footerFolderOpen}
                    onClick={() => {
                      setFooterHostOpen(false);
                      const next = !footerFolderOpen;
                      setFooterFolderOpen(next);
                      if (!next) setFolderBrowseMode(false);
                    }}
                    title={cwd ? `${cwd} — click to choose folder` : 'Choose working folder'}
                  >
                    <span className="dt-footer-folder">{getFolderName(cwd)}</span>
                    <ChevronDown size={11} className="dt-meta-caret" />
                  </button>
                  {footerFolderOpen && (
                    <div
                      className={`dt-custom-popover dt-popover-left vn-folder-popover ${folderBrowseMode ? 'is-browsing' : ''}`}
                      data-dir="up"
                      role="menu"
                    >
                      {!folderBrowseMode ? (
                        <>
                          {recentFolders.length > 0 && (
                            <>
                              <div className="vn-folder-pop-header">
                                Recent on{' '}
                                {activeHostId === 'local'
                                  ? 'Local'
                                  : hostOptions.find((h) => h.id === activeHostId)?.name || activeHostId}
                              </div>
                              {recentFolders.slice(0, 5).map((dirPath) => {
                                const isCurrent = dirPath === cwd;
                                const parts = dirPath.replace(/[\\/]+$/, '').split(/[\\/]/);
                                const leaf = parts[parts.length - 1] || dirPath;
                                const parentHint = parts.length > 2 ? parts.slice(-3, -1).join('/') : dirPath;
                                return (
                                  <button
                                    key={dirPath}
                                    type="button"
                                    className="dt-menu-item vn-folder-recent-item"
                                    title={dirPath}
                                    onClick={() => {
                                      setFooterFolderOpen(false);
                                      onSelectFolder?.(dirPath);
                                    }}
                                  >
                                    <div className="vn-folder-recent-col">
                                      <span className="dt-menu-label">{leaf}</span>
                                      <span className="vn-folder-recent-path">{parentHint}</span>
                                    </div>
                                    {isCurrent && <Check size={13} className="dt-menu-check" />}
                                  </button>
                                );
                              })}
                              <div className="vn-host-menu-sep" />
                            </>
                          )}

                          {activeHostId === 'local' && onPickFolder ? (
                            <button
                              type="button"
                              className="dt-menu-item"
                              onClick={() => {
                                setFooterFolderOpen(false);
                                onPickFolder();
                              }}
                            >
                              <span className="vn-host-menu-row">
                                <FolderOpen size={13} />
                                <span className="dt-menu-label">Choose from computer…</span>
                              </span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="dt-menu-item"
                              onClick={() => {
                                setFolderBrowseMode(true);
                                void loadBrowseDirs(cwd || undefined);
                              }}
                            >
                              <span className="vn-host-menu-row">
                                <FolderOpen size={13} />
                                <span className="dt-menu-label">
                                  Browse on{' '}
                                  {hostOptions.find((h) => h.id === activeHostId)?.name || activeHostId}…
                                </span>
                              </span>
                            </button>
                          )}
                        </>
                      ) : (
                        <div className="vn-folder-browser">
                          <div className="vn-folder-browser-top">
                            <button
                              type="button"
                              className="vn-folder-browser-back"
                              onClick={() => setFolderBrowseMode(false)}
                              title="Back to recents"
                            >
                              <ChevronLeft size={13} />
                            </button>
                            <input
                              type="text"
                              className="vn-folder-path-input"
                              value={manualPathDraft}
                              onChange={(e) => setManualPathDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void loadBrowseDirs(manualPathDraft.trim());
                                }
                              }}
                              placeholder="/path/to/folder"
                            />
                            {browseParent && (
                              <button
                                type="button"
                                className="vn-folder-browser-up"
                                onClick={() => void loadBrowseDirs(browseParent)}
                                title={`Up to ${browseParent}`}
                              >
                                ..
                              </button>
                            )}
                          </div>

                          {browseError && <div className="vn-folder-browser-err">{browseError}</div>}

                          <div className="vn-folder-browser-list">
                            {browseLoading ? (
                              <div className="vn-folder-browser-empty">
                                <Loader2 size={13} className="vn-spin" /> Loading…
                              </div>
                            ) : browseDirs.length === 0 ? (
                              <div className="vn-folder-browser-empty">No subfolders</div>
                            ) : (
                              browseDirs.map((d) => (
                                <div key={d.path} className="vn-folder-browser-row">
                                  <button
                                    type="button"
                                    className="vn-folder-browser-open"
                                    onClick={() => void loadBrowseDirs(d.path)}
                                    title={`Open ${d.path}`}
                                  >
                                    <Folder size={12} />
                                    <span>{d.name}</span>
                                  </button>
                                  <button
                                    type="button"
                                    className="vn-folder-browser-pick"
                                    onClick={() => {
                                      setFooterFolderOpen(false);
                                      setFolderBrowseMode(false);
                                      onSelectFolder?.(d.path);
                                    }}
                                  >
                                    Select
                                  </button>
                                </div>
                              ))
                            )}
                          </div>

                          <div className="vn-folder-browser-foot">
                            <button
                              type="button"
                              className="vn-folder-use-current"
                              disabled={!browsePath}
                              onClick={() => {
                                if (!browsePath) return;
                                setFooterFolderOpen(false);
                                setFolderBrowseMode(false);
                                onSelectFolder?.(browsePath);
                              }}
                            >
                              Use {getFolderName(browsePath || cwd)}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <span className="vn-footer-cwd" title={cwd || 'Current workspace'}>
                  {activeHostId === 'local' && <Folder size={12} />}
                  <span className="dt-footer-folder">{getFolderName(cwd)}</span>
                </span>
              )}
            </div>
          </div>

          <div className="dt-footer-right" hidden={live}>
            {/* Unified Harness + Permission Mode + Model Picker */}
            <HarnessModelPicker
              profileName={profileName}
              providerId={providerId}
              providers={providers}
              model={model}
              normalizedModels={normalizedModels}
              isLoadingModels={isLoadingModels}
              effort={effort ?? null}
              lockHarness={!isWelcome}
              direction="up"
              betweenSlot={
                availableModes.length > 1 ? (
                  <div className="dt-dropdown-wrap" ref={footerModeRef}>
                    <button
                      type="button"
                      className="dt-meta-trigger vn-footer-mode-btn"
                      data-open={footerModeOpen}
                      data-custom={mode !== 'auto' && mode !== 'default'}
                      onClick={() => setFooterModeOpen((v) => !v)}
                      title="Permission mode (Shift+Tab to cycle)"
                    >
                      <Shield size={12} />
                      <span className="vn-footer-mode-label">{activeModeLabel}</span>
                      <ChevronDown size={11} className="dt-meta-caret" />
                    </button>
                    {footerModeOpen && (
                      <div className="dt-custom-popover dt-popover-right" data-dir="up" role="menu">
                        {availableModes.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            className="dt-menu-item"
                            onClick={() => {
                              onModeChange(m.id);
                              setFooterModeOpen(false);
                            }}
                          >
                            <div className="dt-menu-mode-col">
                              <span className="dt-menu-label">{m.name}</span>
                              {m.description && <span className="dt-menu-desc">{m.description}</span>}
                            </div>
                            {m.id === mode && <Check size={13} className="dt-menu-check" />}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : null
              }
              onSelect={(nextPid, nextMid) => {
                if (onSelectProviderAndModel) {
                  onSelectProviderAndModel(nextPid, nextMid);
                } else {
                  if (nextPid !== providerId) onProviderChange?.(nextPid);
                  if (nextMid) onModelChange(nextMid);
                }
              }}
              onEffortChange={(effId) => onEffortChange?.(effId)}
              onSignInInTerminal={onSignInInTerminal}
              onOpenSetup={onOpenSetup}
            />

            {/* Context progress capsule (only in active chat state) */}
            {!isWelcome && (
              <div className="dt-context-wrap" ref={contextPopoverRef}>
                <button
                  type="button"
                  className="dt-context-bar-btn"
                  data-tone={usageTone}
                  onClick={() => setContextOpen((v) => !v)}
                  title={
                    usage
                      ? `Context: ${formatTokens(usage.used)} / ${formatTokens(usage.size)} (${usagePct}%)`
                      : 'Context window usage'
                  }
                  aria-label="Context usage"
                >
                  <span className="dt-context-track">
                    <span
                      className="dt-context-fill"
                      style={{
                        width: usage && usage.used > 0 ? `${Math.max(22, usagePct)}%` : '22%',
                      }}
                    />
                  </span>
                </button>

                {contextOpen && (
                  <div className="dt-context-popover">
                    <div className="dt-context-popover-title">Context Window</div>
                    <div className="dt-context-popover-row">
                      <span>Used</span>
                      <code>
                        {usage
                          ? `${formatTokens(usage.used)} / ${formatTokens(usage.size)} (${usagePct}%)`
                          : '0 / 1M (0%)'}
                      </code>
                    </div>
                    <div className="dt-context-popover-row">
                      <span>Mode</span>
                      <code>{activeModeLabel}</code>
                    </div>
                    <button
                      type="button"
                      className="dt-context-compact-btn"
                      onClick={() => {
                        setContextOpen(false);
                        void onSend([{ type: 'text', text: '/compact' }], []);
                      }}
                    >
                      Compact context (/compact)
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  },
);
