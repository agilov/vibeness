export interface SourceLocation {
  /** The component that is used here; not set for the element itself. */
  name?: string;
  file: string;
  line?: number;
}

/** Files that changed in the project while the agent was answering. */
export interface TurnChanges {
  root: string;
  /** Trees in git. */
  before: string;
  after: string;
  files: Array<{ path: string; added: number; removed: number; binary: boolean }>;
  undone: boolean;
}

export interface ElementContext {
  id: string;
  tagName: string;
  domId?: string;
  className?: string;
  selector: string;
  reactComponent?: string;
  /** From the page, where React wrote the element and its owners; turned into `sources` on the server. */
  sourceStacks?: Array<{ name?: string; stack: string }>;
  sources?: SourceLocation[];
  textPreview: string;
  htmlSnippet: string;
  attributes: Record<string, string>;
  rect: {
    width: number;
    height: number;
    top: number;
    left: number;
  };
  pageUrl: string;
}

export interface ProjectFileMention {
  id: string;
  /** Workspace-relative path, e.g. "src/App.tsx" */
  path: string;
  /** Basename, e.g. "App.tsx" */
  name: string;
  /** file:// URI for ACP resource_link */
  uri: string;
}

export type UserMessageSegment =
  | { type: 'text'; text: string }
  | { type: 'element'; context: ElementContext }
  | { type: 'file'; attachment: FileAttachment }
  | { type: 'mention'; file: ProjectFileMention };

export interface FileAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'audio' | 'text' | 'binary';
  /** Optional duration in seconds for recorded voice notes */
  durationSec?: number;
  /** Base64 payload (no data: prefix) for image, audio, or binary files */
  data?: string;
  /** UTF-8 text payload for text/code files */
  text?: string;
}

export interface ToolDiff {
  path: string;
  oldText?: string | null;
  newText?: string | null;
}

export type ChatPart =
  | {
      type: 'text';
      text: string;
    }
  | {
      type: 'reasoning';
      text: string;
    }
  | {
      type: 'tool-call';
      toolCallId: string;
      toolName: string;
      title?: string;
      kind?: string;
      args: Record<string, unknown>;
      argsText: string;
      result?: unknown;
      diffs?: ToolDiff[];
      isError?: boolean;
    };

export interface PlanEntry {
  content: string;
  priority?: 'high' | 'medium' | 'low' | string;
  status: 'pending' | 'in_progress' | 'completed' | string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  createdAt: number;
  finishedAt?: number;
  parts: ChatPart[];
  /** Live ACP execution plan (sessionUpdate: "plan"); full list replaced on every update */
  plan?: PlanEntry[];
  contexts?: ElementContext[];
  segments?: UserMessageSegment[];
  attachments?: FileAttachment[];
  changes?: TurnChanges;
  status?: 'running' | 'complete' | 'error';
  failure?: string;
}

export interface PermissionOption {
  optionId: string;
  name: string;
  kind?: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always' | string;
}

export interface PendingPermission {
  requestId: string;
  toolCallId?: string;
  title: string;
  kind?: string;
  rawInput?: unknown;
  options: PermissionOption[];
}

export interface ModelOption {
  modelId: string;
  name: string;
}

export interface EffortOption {
  id: string;
  name: string;
}

export interface ModeOption {
  id: string;
  name: string;
  description?: string;
}

export interface SlashCommandOption {
  name: string;
  description?: string;
  inputHint?: string;
}

export interface UsageInfo {
  used: number;
  size: number;
}

export type SessionStatus = 'idle' | 'starting' | 'running' | 'waiting_permission' | 'error';

export type ProviderHealth = 'ready' | 'not_logged_in' | 'not_installed';

export interface InstallOption {
  id: string;
  label: string;
  command: string;
}

export interface ProviderStatus {
  id: string;
  name: string;
  subtitle: string;
  health: ProviderHealth;
  installed: boolean;
  loggedIn: boolean;
  adapterInstalled?: boolean;
  accountLabel?: string;
  installCommand: string;
  installOptions?: InstallOption[];
  adapterInstallCommand?: string;
  loginCommand: string;
  docsUrl: string;
  detail?: string;
}

export interface SessionSnapshot {
  providerId: string;
  providerLabel: string;
  cwd: string;
  status: SessionStatus;
  sessionId: string | null;
  sessionTitle: string | null;
  model: string | null;
  availableModels: ModelOption[];
  effort: string | null;
  availableEfforts: EffortOption[];
  mode: string;
  availableModes: ModeOption[];
  availableCommands: SlashCommandOption[];
  usage: UsageInfo | null;
  isRunning: boolean;
  error: string | null;
  messages: ChatMessage[];
  pendingPermissions: PendingPermission[];
}

export type WebToolSlot = 'none' | 'dock' | 'above-composer' | 'plus-menu';

export interface WebToolMeta {
  id: string;
  fileName: string;
  scope: 'local' | 'shared';
  /** Workspace-relative path to the client .tool.tsx file */
  clientPath: string;
  /** Workspace-relative path to the optional .server.ts file */
  serverPath?: string;
  hasServer: boolean;
  updatedAt: number;
}

export interface WebToolHistoryEntry {
  id: string;
  toolId: string;
  action: string;
  source: 'client' | 'server';
  payload?: unknown;
  result?: unknown;
  error?: string;
  timestamp: number;
}

export interface ThreadSummary {
  id: string;
  title: string;
  status: SessionStatus;
  isRunning: boolean;
  messageCount: number;
  pendingPermissionCount: number;
  updatedAt: number;
  boundTabId: string | null;
  /** The chat can be moved to Vibeness. */
  movable: boolean;
  /** Its link was copied and not used yet. */
  offered: boolean;
}

export type ServerEvent =
  /** The chat is in Vibeness now. */
  | { type: 'moved'; data: { threadId: string; nextThreadId: string } }
  | { type: 'snapshot'; data: SessionSnapshot }
  | { type: 'threads'; data: { threads: ThreadSummary[]; activeThreadId: string } }
  | { type: 'session_bound'; data: { sessionId: string } }
  | { type: 'message_upsert'; data: ChatMessage }
  | {
      type: 'status';
      data: {
        providerId: string;
        providerLabel: string;
        cwd: string;
        status: SessionStatus;
        isRunning: boolean;
        sessionId: string | null;
        sessionTitle: string | null;
        model: string | null;
        availableModels: ModelOption[];
        effort: string | null;
        availableEfforts: EffortOption[];
        mode: string;
        availableModes: ModeOption[];
        availableCommands: SlashCommandOption[];
        usage: UsageInfo | null;
        error: string | null;
        pendingPermissions: PendingPermission[];
      };
    };

export type PickerMessage =
  | { type: 'picker:start'; requesterId: string; tabId?: string }
  | { type: 'picker:stop'; requesterId?: string; tabId?: string }
  | { type: 'picker:picked'; requesterId: string; contexts: ElementContext[] }
  | { type: 'picker:cancelled'; requesterId: string }
  | { type: 'shell:toggle' }
  | { type: 'shell:minimize' }
  | { type: 'shell:expand' };

export const PICKER_CHANNEL_NAME = 'vibeness-web:picker';
export const API_BASE = '/__vibeness-web/api';
