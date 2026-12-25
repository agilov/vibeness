import type { MessagePatch } from './message-patch.ts';
import type { Subagent } from '@vibeness/agent-core';
import type { SidebarLayout } from './sidebar.ts';
import type { ChangedFile, Worktree } from './worktrees.ts';

export interface ElementContext {
  id: string;
  tagName: string;
  domId?: string;
  className?: string;
  selector: string;
  reactComponent?: string;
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
  /** Workspace-relative or absolute path, e.g. "src/App.tsx" or "/Users/me/repo" */
  path: string;
  /** Basename, e.g. "App.tsx" or "repo" */
  name: string;
  /** file:// URI for ACP resource_link */
  uri: string;
  /** True when linking an entire directory as an ACP resource_link */
  isDirectory?: boolean;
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
  /** The subagent that asks, if it is not the agent of the chat. */
  subagent?: string;
}

export type ModelFamily = 'claude' | 'gemini' | 'openai' | 'generic';
export type EffortStrategy = 'model-variant' | 'config-option' | 'none';

export interface NormalizedEffortChoice {
  id: string;
  label: string;
  /** Present when effortStrategy === 'model-variant' (Codex, Antigravity). */
  modelId?: string;
}

export interface NormalizedModelGroup {
  baseName: string;
  family: ModelFamily;
  isLegacy: boolean;
  defaultModelId: string;
  modelIds: string[];
  effortStrategy: EffortStrategy;
  effortLabel: string;
  efforts: NormalizedEffortChoice[];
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
  /** Of its command line program, once known. */
  version?: string;
  installCommand: string;
  installOptions?: InstallOption[];
  adapterInstallCommand?: string;
  loginCommand: string;
  docsUrl: string;
  detail?: string;
}

// ─── Tasks ───
export type TaskState = 'proposed' | 'todo' | 'started' | 'done' | 'dropped';

export interface Task {
  /** Short, for people: `t12`. */
  id: string;
  title: string;
  /** What the agent is told. */
  brief: string;
  /** Folders, files and patterns it may change; empty for all. See `scope.ts`. */
  scope: string[];
  /** Root of the repository. */
  folder: string;
  harness: string;
  state: TaskState;
  /** The chat whose agent came up with it. */
  proposedBy?: string;
  threadId?: string;
  worktree?: Worktree;
  result?: { summary: string; at: number };
  /** On the target branch, once accepted. */
  commit?: string;
  createdAt: number;
  startedAt?: number;
  finishedAt?: number;
}

export interface TaskView extends Task {
  working: boolean;
  /** The agent waits for a permission. */
  asks: boolean;
  waitsForUser: boolean;
  /** Tasks in progress that may change the same files. */
  overlapsWith: string[];
}

export interface TaskReview {
  files: Array<ChangedFile & { outside: boolean }>;
  merge: { state: 'clean' | 'empty' } | { state: 'conflict' | 'dirty'; files: string[] };
}

/** Written while the agent was working. Waits for its turn. */
export interface QueuedMessage {
  id: string;
  text: string;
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
  normalizedModels?: NormalizedModelGroup[];
  capabilitiesSource?: 'none' | 'cached' | 'live';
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
  queued?: QueuedMessage[];
  /** Messages before `messages`, which has only the end of a long chat. See `/messages`. */
  earlier?: number;
}

export type VibecoolSlot = 'none' | 'dock' | 'above-composer' | 'plus-menu';
export type VibecoolLayer = 'project' | 'profile' | 'global';

export interface VibecoolMeta {
  id: string;
  fileName: string;
  scope: VibecoolLayer;
  layer?: VibecoolLayer;
  /** Display or relative path to the client .tool.tsx file */
  clientPath: string;
  /** Optional path to the .server.ts file */
  serverPath?: string;
  hasServer: boolean;
  trusted?: boolean;
  updatedAt: number;
}

export interface VibecoolHistoryEntry {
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
  createdAt: number;
  updatedAt: number;
  cwd: string;
  providerId: string;
  boundTabId: string | null;
  source?: 'vibeness' | 'cli';
  /** Set for chats held by a website, e.g. `https://example.com` */
  guestOrigin?: string;
  /** The chat can be moved to Web DevTools. */
  movable?: boolean;
  /** Its link was copied and not used yet. */
  offered?: boolean;
  copy?: ChatCopy;
  /** Started by the agent of the chat, the last ones. */
  subagents?: Subagent[];
}

/** An imported chat: a copy of a session of a harness. */
export interface ChatCopy {
  /** The harness it was imported from. */
  from: string;
  /** The original is a chat of Web DevTools. */
  fromDevtools: boolean;
  /** Nothing was written here yet, so the session is not copied and the original can still be shown anew. */
  pending: boolean;
  /** The original has gone on since. Only known while `pending`. */
  changed: boolean;
  /** The original was used a moment ago. */
  active: boolean;
  /** The harness cannot copy a session: its agent has got the text of the chat instead. */
  textOnly: boolean;
}

export interface CliSessionSummary {
  externalSessionId: string;
  providerId: string;
  title: string;
  cwd: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  filePath: string;
  origin?: 'cli' | 'gui';
  alreadyImported: boolean;
  importedThreadId?: string;
  /** That chat is a copy, so there can be another one. */
  isCopy?: boolean;
  /** A chat of Web DevTools. It can be moved from there, not imported. */
  inDevtools?: boolean;
}

/** A chat of a harness, for the import page. */
export interface ImportableChat {
  sessionId: string;
  providerId: string;
  title: string;
  cwd: string;
  updatedAt: number;
  filePath: string;
  /** The chat in Vibeness, if it is there already. */
  threadId: string | null;
  /** The chat in Vibeness is a copy, so there can be another one. */
  copied?: boolean;
  /** A chat of Web DevTools. It can be moved from there, not imported. */
  inDevtools?: boolean;
  /** Where a search found something. */
  excerpt?: string;
}

/** A chat the search has found, the best first. */
export interface FoundChat {
  /** For `/search/locate`. */
  id: string;
  key: string;
  harness: string;
  title: string;
  cwd: string;
  updatedAt: number;
  /** Null for a session of a harness that is not in Vibeness. `filePath` is what to import then. */
  threadId: string | null;
  filePath?: string;
  inDevtools?: boolean;
  excerpts: Array<{ message: number; role: string; text: string }>;
}

export type ServerEvent =
  | { type: 'snapshot'; data: SessionSnapshot }
  | { type: 'threads'; data: { threads: ThreadSummary[]; activeThreadId: string } }
  | { type: 'session_bound'; data: { sessionId: string; textOnly?: boolean } }
  /** Another window has changed the order of the chats. */
  | { type: 'sidebar'; data: { profileId: string; layout: SidebarLayout; by: string } }
  /** The chat is in Web DevTools now. */
  | { type: 'moved'; data: { threadId: string; title: string; nextThreadId: string } }
  | { type: 'message_upsert'; data: ChatMessage }
  | { type: 'message_patch'; data: MessagePatch }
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
        normalizedModels?: NormalizedModelGroup[];
        capabilitiesSource?: 'none' | 'cached' | 'live';
        effort: string | null;
        availableEfforts: EffortOption[];
        mode: string;
        availableModes: ModeOption[];
        availableCommands: SlashCommandOption[];
        usage: UsageInfo | null;
        error: string | null;
        pendingPermissions: PendingPermission[];
        queued?: QueuedMessage[];
      };
    }
  | { type: 'tasks'; data: { tasks: TaskView[] } };

export type PickerMessage =
  | { type: 'picker:start'; requesterId: string; tabId?: string }
  | { type: 'picker:stop'; requesterId?: string; tabId?: string }
  | { type: 'picker:picked'; requesterId: string; contexts: ElementContext[] }
  | { type: 'picker:cancelled'; requesterId: string }
  | { type: 'shell:toggle' }
  | { type: 'shell:minimize' }
  | { type: 'shell:expand' };

export const PICKER_CHANNEL_NAME = 'vibeness:picker';
export const API_BASE = '/__vibeness/api';
