import { harnessProcessEnv } from './profiles.ts';
import { checkPromptResult, expandVibe, modelRequest, probeModels, readModels } from '@vibeness/protocol/acp';
import {
  AgentConnection,
  allowingOption,
  applyUpdate,
  describeEarlierChat,
  describePermission,
  findBinaryInPath,
  isSessionInfo,
  openSession,
  permissionOutcome,
  readCommands,
  readPermissionOptions,
  readPlan,
  readUsage,
  type AgentExit,
} from '@vibeness/agent-core';
import type { HarnessInfo, HarnessOffer } from './harness-info.ts';
import { isVibenessToolCall, VIBENESS_MCP } from './vibeness-tools.ts';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import {
  defaultParseEffortConfig,
  getHarnessPlugin,
  normalizeProviderCapabilities,
} from './harnesses/registry.ts';
import { guestMode, guestSetup, isSiteToolCall, type GuestLimits } from './guest-session.ts';
import type { CapabilitiesSource, RawAcpConfigOption } from './harnesses/types.ts';
import { getAcpProvider, type AcpProviderSpec } from './providers.ts';
import type {
  ChatMessage,
  EffortOption,
  ElementContext,
  FileAttachment,
  LiveLink,
  QueuedMessage,
  ModeOption,
  ModelOption,
  PendingPermission,
  ServerEvent,
  SessionSnapshot,
  SessionStatus,
  SlashCommandOption,
  UsageInfo,
  UserMessageSegment,
} from './types.ts';

export interface PersistedSessionState {
  providerId?: string;
  sessionId: string | null;
  sessionTitle: string | null;
  model: string | null;
  mode: string | null;
  usage: UsageInfo | null;
  messages: ChatMessage[];
  queue?: QueuedInput[];
}

interface MessageInput {
  text: string;
  contexts: ElementContext[];
  segments?: UserMessageSegment[];
  attachments: FileAttachment[];
}

type QueuedInput = QueuedMessage & { input: MessageInput };

const DEFAULT_MODES: ModeOption[] = [
  { id: 'default', name: 'Default', description: 'Ask before edits and commands.' },
  { id: 'accept-edits', name: 'Accept edits', description: 'Approve file edits in the workspace without asking.' },
  { id: 'auto', name: 'Auto', description: 'Approve edits and safe commands; ask before irreversible actions.' },
  { id: 'plan', name: 'Plan', description: 'Plan carefully before executing a task.' },
];

interface PendingPermissionEntry {
  rpcId: string | number;
  info: PendingPermission;
}

function formatElementDetails(ctx: ElementContext, index: number): string {
  const lines = [
    `[Element #${index}]`,
    `Selector: ${ctx.selector}`,
    ctx.reactComponent ? `React Component: <${ctx.reactComponent} />` : null,
    `Tag: <${ctx.tagName.toLowerCase()}>${ctx.domId ? ` #${ctx.domId}` : ''}${ctx.className ? ` .${ctx.className.trim().split(/\s+/).join('.')}` : ''}`,
    `Box: ${Math.round(ctx.rect.width)}x${Math.round(ctx.rect.height)} at (${Math.round(ctx.rect.left)}, ${Math.round(ctx.rect.top)})`,
    `Page: ${ctx.pageUrl}`,
    Object.keys(ctx.attributes).length
      ? `Attributes: ${JSON.stringify(ctx.attributes)}`
      : null,
    ctx.textPreview ? `Text: ${JSON.stringify(ctx.textPreview)}` : null,
    `HTML:\n${ctx.htmlSnippet}`,
  ].filter(Boolean);
  return lines.join('\n');
}

function attachmentToAcpBlock(att: FileAttachment): Record<string, unknown> | null {
  if (att.kind === 'image' && att.data) {
    return {
      type: 'image',
      data: att.data,
      mimeType: att.mimeType || 'image/png',
    };
  }
  if (att.kind === 'audio' && att.data) {
    return {
      type: 'audio',
      data: att.data,
      mimeType: att.mimeType || 'audio/mpeg',
    };
  }
  if (att.kind === 'text' && typeof att.text === 'string') {
    return {
      type: 'resource',
      resource: {
        uri: `attachment://${encodeURIComponent(att.name)}`,
        mimeType: att.mimeType || 'text/plain',
        text: att.text,
      },
    };
  }
  if (att.data) {
    return {
      type: 'resource',
      resource: {
        uri: `attachment://${encodeURIComponent(att.name)}`,
        mimeType: att.mimeType || 'application/octet-stream',
        blob: att.data,
      },
    };
  }
  return null;
}

function summarizeAttachmentForUi(att: FileAttachment): FileAttachment {
  return {
    id: att.id,
    name: att.name,
    mimeType: att.mimeType,
    size: att.size,
    kind: att.kind,
    durationSec: att.durationSec,
    data: att.kind === 'image' && att.data && att.data.length <= 2_500_000 ? att.data : undefined,
  };
}

function buildAgentPrompt(
  text: string,
  contexts: ElementContext[],
  segments?: UserMessageSegment[],
  attachments: FileAttachment[] = [],
): {
  promptBlocks: Record<string, unknown>[];
  displayText: string;
  allContexts: ElementContext[];
  uiSegments?: UserMessageSegment[];
  uiAttachments?: FileAttachment[];
} {
  if (segments && segments.length > 0) {
    const promptBlocks: Record<string, unknown>[] = [];
    const orderedContexts: ElementContext[] = [];
    const displayParts: string[] = [];
    const uiSegments: UserMessageSegment[] = [];
    let pendingText = '';

    const flushText = () => {
      if (pendingText) {
        promptBlocks.push({ type: 'text', text: pendingText });
        pendingText = '';
      }
    };

    for (const seg of segments) {
      if (seg.type === 'text') {
        pendingText += seg.text;
        displayParts.push(seg.text);
        uiSegments.push(seg);
      } else if (seg.type === 'element') {
        orderedContexts.push(seg.context);
        const idx = orderedContexts.length;
        const label = seg.context.reactComponent
          ? `<${seg.context.reactComponent}> ${seg.context.selector}`
          : seg.context.selector;
        pendingText += `[Element #${idx}: ${label}]`;
        displayParts.push(`[${label}]`);
        uiSegments.push(seg);
      } else if (seg.type === 'file') {
        flushText();
        const block = attachmentToAcpBlock(seg.attachment);
        if (block) {
          promptBlocks.push(block);
        }
        displayParts.push(`[${seg.attachment.name}]`);
        uiSegments.push({
          type: 'file',
          attachment: summarizeAttachmentForUi(seg.attachment),
        });
      } else if (seg.type === 'mention') {
        flushText();
        promptBlocks.push({
          type: 'resource_link',
          uri: seg.file.uri,
          name: seg.file.path,
          ...(seg.file.isDirectory
            ? { mimeType: 'inode/directory', description: `Folder: ${seg.file.path}` }
            : {}),
        });
        displayParts.push(`@${seg.file.path}`);
        uiSegments.push(seg);
      }
    }

    flushText();

    // Append any legacy top-level attachments if provided
    for (const att of attachments) {
      const block = attachmentToAcpBlock(att);
      if (block) promptBlocks.push(block);
    }

    if (orderedContexts.length > 0) {
      const detailsBlock = orderedContexts
        .map((ctx, i) => formatElementDetails(ctx, i + 1))
        .join('\n\n');
      promptBlocks.push({
        type: 'text',
        text: `\n<attached-elements>\n${detailsBlock}\n</attached-elements>`,
      });
    }

    return {
      promptBlocks,
      displayText: displayParts.join('').trim() || '(Attachment)',
      allContexts: orderedContexts,
      uiSegments,
      uiAttachments:
        attachments.length > 0 ? attachments.map(summarizeAttachmentForUi) : undefined,
    };
  }

  const promptBlocks: Record<string, unknown>[] = [];
  const trimmed = text.trim();
  if (contexts.length > 0) {
    const detailsBlock = contexts
      .map((ctx, i) => formatElementDetails(ctx, i + 1))
      .join('\n\n');
    promptBlocks.push({
      type: 'text',
      text: `<attached-elements>\n${detailsBlock}\n</attached-elements>\n\n${trimmed}`,
    });
  } else if (trimmed) {
    promptBlocks.push({ type: 'text', text: trimmed });
  }

  for (const att of attachments) {
    const block = attachmentToAcpBlock(att);
    if (block) promptBlocks.push(block);
  }

  return {
    promptBlocks,
    displayText: trimmed || (attachments.length > 0 ? `Attached ${attachments.length} file(s)` : ''),
    allContexts: contexts,
    uiAttachments:
      attachments.length > 0 ? attachments.map(summarizeAttachmentForUi) : undefined,
  };
}

const DEVTOOLS_SYSTEM_PROMPT = `You are running inside Vibeness ("Not a harness. Freedom."), a self-customizable Tauri + Bun AI workspace.

VIBENESS SELF-CUSTOMIZATION & EXTENSIONS ARCHITECTURE:
1. Prefer zero-build, conflict-free extensions in \`apps/desktop/src/custom/\` before editing core files:
   - UI extensions: \`apps/desktop/src/custom/ui/<name>.tsx\` (transpiled on the fly by embedded Bun.Transpiler, hot-reloaded via SSE, zero build needed). Export \`export default { id, slot: 'sidebar-top' | 'sidebar-bottom' | 'chat-header', css?, render(ctx) { ... } }\`. Use \`react\`, \`lucide-react\`, or \`virtual:vibeness-sdk\` without installing new npm packages so it works without Node/Bun installed.
   - Server extensions: \`apps/desktop/src/custom/server/<name>.ts\` (executed directly by the compiled Bun binary at \`/__vibeness/ext/<name>/<route>\`). Export \`export const routes = { '/route': (req, res, ctx) => ... }\`.
   - NEVER hardcode API keys in code — always use \`ctx.secrets.get(key) / set(key, val)\` (stored outside git with 0600 permissions).
2. Project-specific tools go in \`.vibeness/tools/<slug>.tool.tsx\` (never in \`.vibeness/devtools/\`, which belongs to the in-browser Web DevTools) using \`defineTool({ id, title, description, category, slot?, slotLabel?, onMenuAction?, render(ctx) })\`.
3. When editing Vibeness core (\`apps/desktop/src/ui/\`, \`apps/desktop/src/server/\` or \`packages/*\`), always work on the user's \`custom\` git branch (never dirty \`main\`), run \`bun run typecheck\` to verify zero errors, and make small atomic commits (\`custom: ...\`) so upstream GitHub updates can be reviewed and merged cleanly.`;

/** Cheap to compare, and changes with everything a transcript can add to a message. */
function fingerprint(m: ChatMessage): string {
  const size = m.parts.reduce(
    (n, p) => n + (p.type === 'tool-call' ? (p.result === undefined ? 0 : 1 + String(p.result).length) : p.text.length),
    0,
  );
  return `${m.id}|${m.status}|${m.parts.length}|${size}`;
}

/** What is known about the harnesses of the profile. */
export interface HarnessInfoAccess {
  get(harness: string): HarnessInfo | null;
  save(harness: string, offer: HarnessOffer): void;
}

export class AcpSessionManager extends EventEmitter {
  private readonly cwd: string;
  /**
   * The chat belongs to a website. Every action must be approved by the user, one by one, so the
   * permission mode and the agent are fixed and rules that allow things in advance do not apply.
   */
  private readonly guest: GuestLimits | null;
  private provider: AcpProviderSpec;
  private readonly getMcpServerUrl?: () => string | null;
  private readonly getEnvOverrides?: (providerId: string) => Record<string, string>;

  private agent: AgentConnection | null = null;
  private initPromise: Promise<string> | null = null;
  private pendingPermissions = new Map<string, PendingPermissionEntry>();

  private messages: ChatMessage[] = [];
  private needsHandoff = false;
  private activeAssistantId: string | null = null;
  private sessionId: string | null = null;
  private sessionTitle: string | null = null;
  private model: string | null = process.env.AGENT_MODEL || null;
  private availableModels: ModelOption[] = [];
  private capabilitiesSource: CapabilitiesSource = 'none';
  private modelConfigId: string | null = null;
  private receivedModels = false;
  private effort: string | null = null;
  private availableEfforts: EffortOption[] = [];
  private effortConfigId: string | null = null;
  private mode: string = process.env.AGENT_MODE || 'auto';
  private availableModes: ModeOption[] = DEFAULT_MODES;
  private availableCommands: SlashCommandOption[] = [];
  private usage: UsageInfo | null = null;
  private status: SessionStatus = 'idle';
  private readonly info: HarnessInfoAccess | null;
  /** The model the harness uses when the user has not chosen one. */
  private agentModel: string | null = null;
  private isRunning = false;
  /** Sent one by one when a turn ends well. After an error or Stop they wait for the user. */
  private queue: QueuedInput[] = [];
  /** Tells the end of the current turn from the late end of a stopped one. */
  private turn = 0;
  private lastPrompt: Promise<unknown> = Promise.resolve();
  /** Set while Claude Code has this session open. It runs the agent then; this only shows the chat. */
  private live: LiveLink | null = null;
  /** Written here and not in the transcript of Claude Code yet. */
  private undelivered: ChatMessage[] = [];
  private error: string | null = null;
  private shuttingDown = false;
  /** ACP sessionId to restore (persisted thread or crashed process) on next start */
  private resumeSessionId: string | null = null;
  private replaying = false;

  constructor(
    cwd: string,
    providerId?: string,
    getMcpServerUrl?: () => string | null,
    restore?: PersistedSessionState,
    getEnvOverrides?: (providerId: string) => Record<string, string>,
    opts: { guest?: GuestLimits; info?: HarnessInfoAccess } = {},
  ) {
    super();
    this.guest = opts.guest ?? null;
    // A website's chat has its own, smaller set of everything.
    this.info = this.guest ? null : (opts.info ?? null);
    this.cwd = cwd;
    this.provider = getAcpProvider(providerId || restore?.providerId);
    this.availableModels = [];
    this.capabilitiesSource = 'none';
    this.model = process.env.AGENT_MODEL || null;
    this.getMcpServerUrl = getMcpServerUrl;
    this.getEnvOverrides = getEnvOverrides;
    if (restore) {
      this.resumeSessionId = restore.sessionId;
      this.queue = restore.queue ?? [];
      this.sessionTitle = restore.sessionTitle;
      if (restore.model) this.model = restore.model;
      if (restore.mode) this.mode = restore.mode;
      this.usage = restore.usage;
      // Turns interrupted by a server restart can never finish — close them cleanly
      this.messages = restore.messages.map((m) =>
        m.status === 'running'
          ? { ...m, status: 'complete' as const, finishedAt: m.finishedAt ?? m.createdAt }
          : m,
      );
    }
    if (this.guest) this.mode = guestMode(this.provider.id);
    this.showKnownOffer();
  }

  /** Until the harness has started, the chat shows what it offered last time. */
  private showKnownOffer(): void {
    const known = this.info?.get(this.provider.id);
    if (!known || known.models.length === 0) return;
    this.availableModels = known.models;
    this.availableEfforts = known.efforts;
    this.availableModes = known.modes;
    this.availableCommands = known.commands;
    this.capabilitiesSource = 'cached';
    this.agentModel = known.defaultModelId;
  }

  private rememberOffer(): void {
    if (this.capabilitiesSource !== 'live') return;
    this.info?.save(this.provider.id, {
      models: this.receivedModels ? this.availableModels : undefined,
      efforts: this.availableEfforts,
      modes: this.availableModes,
      commands: this.availableCommands,
      defaultModelId: this.agentModel,
    });
  }

  /** Switch ACP provider (e.g. agy <-> claude <-> codex) for this thread */
  setProvider(providerId: string): void {
    if (this.guest || this.live) return;
    const next = getAcpProvider(providerId);
    if (next.id === this.provider.id) return;
    this.turn++;
    this.terminateProcess();
    this.finalizeActiveAssistant('complete');
    this.provider = next;
    this.sessionId = null;
    this.resumeSessionId = null;
    this.initPromise = null;
    this.isRunning = false;
    this.status = 'idle';
    this.error = null;
    this.availableModels = [];
    this.capabilitiesSource = 'none';
    this.model = null;
    this.agentModel = null;
    this.modelConfigId = null;
    this.receivedModels = false;
    this.usage = null;
    this.effort = null;
    this.availableEfforts = [];
    this.effortConfigId = null;
    this.availableCommands = [];
    this.availableModes = [];
    this.showKnownOffer();
    this.emitEvent({ type: 'snapshot', data: this.getSnapshot() });
    this.warmUp();
  }

  /** Serializable state used by ThreadRegistry to persist the thread on disk */
  exportState(): PersistedSessionState {
    return {
      providerId: this.provider.id,
      sessionId: this.sessionId ?? this.resumeSessionId,
      sessionTitle: this.sessionTitle,
      model: this.model,
      mode: this.mode,
      usage: this.usage,
      messages: this.messages,
      queue: this.queue.length > 0 ? this.queue : undefined,
    };
  }

  getSnapshot(): SessionSnapshot {
    // Another chat may have learned it in the meantime.
    if (this.capabilitiesSource === 'none') this.showKnownOffer();
    return {
      providerId: this.provider.id,
      providerLabel: this.provider.label,
      cwd: this.cwd,
      status: this.status,
      sessionId: this.sessionId,
      sessionTitle: this.sessionTitle,
      model: this.model ?? this.agentModel,
      availableModels: this.availableModels,
      normalizedModels: normalizeProviderCapabilities(
        this.provider.id,
        this.availableModels,
        this.availableEfforts,
      ),
      capabilitiesSource: this.capabilitiesSource,
      effort: this.effort,
      availableEfforts: this.availableEfforts,
      mode: this.mode,
      availableModes: this.availableModes,
      availableCommands: this.availableCommands,
      usage: this.usage,
      isRunning: this.isRunning,
      error: this.error,
      messages: this.messages,
      pendingPermissions: Array.from(this.pendingPermissions.values()).map((p) => p.info),
      live: this.live,
      queued: this.queued,
    };
  }

  private emitEvent(event: ServerEvent): void {
    this.emit('event', event);
  }

  private emitStatus(): void {
    this.emitEvent({
      type: 'status',
      data: {
        providerId: this.provider.id,
        providerLabel: this.provider.label,
        cwd: this.cwd,
        status: this.status,
        isRunning: this.isRunning,
        sessionId: this.sessionId,
        sessionTitle: this.sessionTitle,
        model: this.model ?? this.agentModel,
        availableModels: this.availableModels,
        normalizedModels: normalizeProviderCapabilities(
          this.provider.id,
          this.availableModels,
          this.availableEfforts,
        ),
        capabilitiesSource: this.capabilitiesSource,
        effort: this.effort,
        availableEfforts: this.availableEfforts,
        mode: this.mode,
        availableModes: this.availableModes,
        availableCommands: this.availableCommands,
        usage: this.usage,
        error: this.error,
        pendingPermissions: Array.from(this.pendingPermissions.values()).map((p) => p.info),
        live: this.live,
        queued: this.queued,
      },
    });
  }

  private upsertMessage(msg: ChatMessage): void {
    const idx = this.messages.findIndex((m) => m.id === msg.id);
    if (idx === -1) {
      this.messages = [...this.messages, msg];
    } else {
      const next = [...this.messages];
      next[idx] = msg;
      this.messages = next;
    }
    this.emitEvent({ type: 'message_upsert', data: msg });
  }

  private getActiveAssistant(): ChatMessage | null {
    if (!this.activeAssistantId) return null;
    return this.messages.find((m) => m.id === this.activeAssistantId) ?? null;
  }

  private finalizeActiveAssistant(finalStatus: 'complete' | 'error'): void {
    const active = this.getActiveAssistant();
    if (!active) return;
    this.upsertMessage({
      ...active,
      finishedAt: Date.now(),
      status: finalStatus,
      failure: finalStatus === 'error' ? this.error ?? undefined : undefined,
    });
    this.activeAssistantId = null;
  }

  warmUp(): void {
    // Without its folder a chat can still be read.
    if (this.live || !existsSync(this.cwd)) return;
    if (!this.sessionId && !this.initPromise && !this.shuttingDown) {
      const provider = this.provider;
      void this.ensureSession().catch((err) => {
        if (provider !== this.provider || this.shuttingDown) return;
        this.status = 'error';
        this.error = err instanceof Error ? err.message : String(err);
        this.emitStatus();
      });
    }
  }

  private ensureSession(): Promise<string> {
    if (!existsSync(this.cwd)) {
      return Promise.reject(new Error(`The folder of this chat is gone, so it can only be read: ${this.cwd}`));
    }
    if (this.sessionId && this.agent?.alive) {
      return Promise.resolve(this.sessionId);
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    const starting = this.startAndInitialize().finally(() => {
      if (this.initPromise === starting) this.initPromise = null;
    });
    this.initPromise = starting;
    return starting;
  }

  private async startAndInitialize(): Promise<string> {
    this.status = 'starting';
    this.receivedModels = false;
    this.error = null;
    this.emitStatus();

    const profileEnv = this.getEnvOverrides ? this.getEnvOverrides(this.provider.id) : {};
    const env = harnessProcessEnv(profileEnv);
    delete env.CLAUDECODE;
    if (this.provider.id === 'claude' && !env.CLAUDE_CODE_EXECUTABLE) {
      const claudeBin = findBinaryInPath('claude');
      if (claudeBin) {
        env.CLAUDE_CODE_EXECUTABLE = claudeBin;
      }
    }

    const guest = this.guest ? guestSetup(this.provider.id, this.guest, this.cwd, env) : null;
    Object.assign(env, guest?.env);
    const agent: AgentConnection = new AgentConnection(
      {
        name: this.provider.id,
        command: this.provider.command,
        args: [...this.provider.args, ...(guest?.args ?? [])],
        cwd: this.cwd,
        env,
      },
      {
        onUpdate: (update) => {
          if (this.agent !== agent || (this.replaying && !isSessionInfo(update))) return;
          this.handleSessionUpdate(update);
        },
        onPermission: (rpcId, params) => this.handlePermissionRequest(agent, rpcId, params),
        onExit: (exit) => this.handleExit(agent, exit),
      },
    );
    this.agent = agent;

    const mcpUrl = guest ? null : this.getMcpServerUrl?.();
    const mcpServers = guest
      ? guest.mcpServers
      : mcpUrl
        ? [{ type: 'http', name: VIBENESS_MCP, url: mcpUrl, headers: [] }]
        : [];
    const sessionMeta =
      guest
        ? guest.meta
        : this.provider.id === 'claude'
        ? {
            claudeCode: {
              systemPrompt: {
                append: DEVTOOLS_SYSTEM_PROMPT,
              },
            },
          }
        : this.provider.id === 'codex'
          ? undefined
          : {
              antigravity: {
                systemPrompt: {
                  append: DEVTOOLS_SYSTEM_PROMPT,
                },
              },
            };

    const restoreId = this.resumeSessionId;
    const opened = await openSession(agent, {
      clientName: 'vibecools',
      cwd: this.cwd,
      mcpServers,
      meta: sessionMeta,
      restoreId,
      // The messages are here already, saved with the chat.
      onReplay: (replaying) => (this.replaying = replaying),
    }).catch((err) => {
      if (this.agent === agent) this.terminateProcess();
      throw err;
    });
    const sessionRes = opened.response;
    const sid = opened.sessionId;
    this.needsHandoff = Boolean(restoreId) && !opened.restored;

    this.sessionId = sid;
    this.resumeSessionId = sid;
    this.emitEvent({ type: 'session_bound', data: { sessionId: sid } });

    const offer = readModels(sessionRes);
    const configOptions = Array.isArray(sessionRes.configOptions) ? sessionRes.configOptions : [];
    if (offer) {
      this.receivedModels = true;
      this.modelConfigId = offer.configId;
      const agentModel = offer.current;
      this.availableModels = offer.models;
      const isAvailable = (id: string | null): id is string =>
        Boolean(id && this.availableModels.some((m) => m.modelId === id));

      const targetModel =
        (isAvailable(this.model) ? this.model : null) ||
        (isAvailable(agentModel) ? agentModel : null) ||
        this.availableModels[0]?.modelId ||
        null;

      this.agentModel = agentModel ?? null;
      if (targetModel && targetModel !== agentModel) {
        try {
          const request = modelRequest(sid, targetModel, this.modelConfigId);
          await agent.request(request.method, request.params);
          this.applyModel(targetModel);
        } catch {
          this.applyModel(agentModel ?? targetModel);
        }
      } else if (targetModel) {
        this.applyModel(targetModel);
      }
    }

    // Extract separate ACP effort/thought_level configOption via HarnessPlugin
    // (works regardless of whether models came from configOptions or sessionRes.models)
    const plugin = getHarnessPlugin(this.provider.id);
    const parseEffort = plugin?.parseEffortConfig ?? defaultParseEffortConfig;
    const parsedEffort = parseEffort(configOptions as RawAcpConfigOption[]);
    if (parsedEffort) {
      this.effortConfigId = parsedEffort.configId;
      this.availableEfforts = parsedEffort.options;
      this.effort = parsedEffort.current || this.availableEfforts[0]?.id || null;
    } else {
      this.effortConfigId = null;
      this.availableEfforts = [];
      this.effort = null;
    }

    this.capabilitiesSource = 'live';

    // Extract available modes & apply selected mode if different from agent default
    const modesObj = sessionRes.modes as
      | { currentModeId?: string; availableModes?: ModeOption[] }
      | undefined;
    if (modesObj) {
      if (Array.isArray(modesObj.availableModes) && modesObj.availableModes.length > 0) {
        const filtered = modesObj.availableModes.filter(
          (m) => m && typeof m.id === 'string' && typeof m.name === 'string',
        );
        const hasNativeAuto = filtered.some((m) =>
          /^(auto|bypass|dontask|yolo|full[-_]?auto)/i.test(m.id) ||
          /\b(auto|bypass|yolo)\b/i.test(m.name),
        );
        if (!hasNativeAuto) {
          filtered.push({
            id: 'vibeness_auto',
            name: 'Auto',
            description: 'Automatically approve all edits and commands.',
          });
        }
        this.availableModes = filtered;
      }
      const agentMode = typeof modesObj.currentModeId === 'string' ? modesObj.currentModeId : 'default';
      // Map default 'auto' to 'vibeness_auto' when harness lacks a native auto mode
      if (
        this.mode === 'auto' &&
        !this.availableModes.some((m) => m.id === 'auto') &&
        this.availableModes.some((m) => m.id === 'vibeness_auto')
      ) {
        this.mode = 'vibeness_auto';
      }

      if (this.mode === 'vibeness_auto') {
        const permissiveNative =
          this.availableModes.find((m) => /accept/i.test(m.id))?.id ?? agentMode;
        if (permissiveNative !== agentMode) {
          try {
            await agent.request('session/set_mode', {
              sessionId: sid,
              modeId: permissiveNative,
            });
          } catch {
            // ignore
          }
        }
      } else if (this.mode && this.mode !== agentMode) {
        try {
          await agent.request('session/set_mode', {
            sessionId: sid,
            modeId: this.mode,
          });
        } catch {
          this.mode = agentMode;
        }
      } else {
        this.mode = agentMode;
      }
    }
    if (this.guest && (!modesObj?.currentModeId || this.mode !== guestMode(this.provider.id))) {
      this.terminateProcess();
      this.sessionId = null;
      throw new Error('This agent cannot be limited to approved actions');
    }

    this.status = this.isRunning ? 'running' : 'idle';
    this.rememberOffer();
    this.emitStatus();
    return sid;
  }

  private handleExit(agent: AgentConnection, exit: AgentExit): void {
    // A new agent was started, or the provider was switched, in the meantime.
    if (this.agent !== agent) return;
    this.agent = null;
    this.pendingPermissions.clear();

    const wasRunning = this.isRunning;
    this.isRunning = false;
    this.status = exit.failed ? 'error' : 'idle';
    if (exit.failed) this.error = exit.reason;
    if (wasRunning) this.finalizeActiveAssistant(exit.failed ? 'error' : 'complete');
    this.emitStatus();
  }

  private handlePermissionRequest(
    agent: AgentConnection,
    rpcId: string | number,
    params: Record<string, unknown>,
  ): void {
    const toolCall = (params.toolCall ?? {}) as Record<string, unknown>;
    const options = readPermissionOptions(params).filter((o) => !(this.guest && o.kind === 'allow_always'));

    // The user has allowed these in the profile, and they only read.
    const isOwnTool = isVibenessToolCall(this.provider.id, toolCall);

    if (this.guest?.tools === 'site') {
      // Nobody is asked: the site's own tools may run, and anything else may not.
      const answer = isSiteToolCall(this.provider.id, toolCall) ? 'allow_once' : 'reject_once';
      const option = options.find((o) => o.kind === answer);
      agent.respond(rpcId, permissionOutcome(option?.optionId));
      return;
    }

    // Auto-approve built-in local MCP tools or all requests when Vibeness Auto mode is active
    if (!this.guest && (isOwnTool || this.mode === 'vibeness_auto')) {
      agent.respond(rpcId, permissionOutcome(allowingOption(options)));
      return;
    }

    const info = describePermission(rpcId, toolCall, options);
    this.pendingPermissions.set(info.requestId, { rpcId, info });
    this.status = 'waiting_permission';
    this.emitStatus();
  }

  respondPermission(requestId: string, optionId?: string, cancelled = false): boolean {
    const entry = this.pendingPermissions.get(requestId);
    if (!entry) return false;
    this.pendingPermissions.delete(requestId);

    this.agent?.respond(entry.rpcId, permissionOutcome(cancelled ? undefined : optionId));

    this.status =
      this.pendingPermissions.size > 0
        ? 'waiting_permission'
        : this.isRunning
          ? 'running'
          : 'idle';
    this.emitStatus();
    return true;
  }

  private handleSessionUpdate(update: Record<string, unknown>): void {
    const kind = update.sessionUpdate;

    if (kind === 'config_option_update') {
      const offer = readModels(update);
      // Never mix a legacy variant ID with a config selector for bare model IDs.
      if (offer && (this.modelConfigId || !this.availableModels.length)) {
        this.modelConfigId = offer.configId;
        this.availableModels = offer.models;
        if (offer.current) this.applyModel(offer.current);
        this.rememberOffer();
        this.emitStatus();
      }
      return;
    }

    if (kind === 'available_commands_update') {
      this.availableCommands = readCommands(update);
      this.rememberOffer();
      this.emitStatus();
      return;
    }

    if (kind === 'current_mode_update') {
      if (typeof update.currentModeId === 'string') {
        if (this.guest && update.currentModeId !== guestMode(this.provider.id) && this.sessionId && this.agent) {
          // The agent left the mode by itself, e.g. after a plan: bring it back.
          this.agent.request('session/set_mode', {
            sessionId: this.sessionId,
            modeId: guestMode(this.provider.id),
          }).catch(() => this.cancel());
          return;
        }
        this.mode = update.currentModeId;
        this.emitStatus();
      }
      return;
    }

    if (kind === 'session_info_update') {
      if (typeof update.title === 'string' && update.title.trim()) {
        this.sessionTitle = update.title;
        this.emitStatus();
      }
      return;
    }

    if (kind === 'usage_update') {
      const usage = readUsage(update);
      if (usage) {
        this.usage = usage;
        this.emitStatus();
      }
      return;
    }

    // Nobody asked for the rest: a greeting of the agent, or the late end of a stopped answer.
    const active = this.getActiveAssistant();
    if (!active) return;
    if (kind === 'plan') {
      this.upsertMessage({ ...active, plan: readPlan(update) });
      return;
    }
    const parts = applyUpdate(active.parts, update);
    if (parts) this.upsertMessage({ ...active, parts });
  }

  private get queued(): QueuedMessage[] {
    return this.queue.map(({ id, text }) => ({ id, text }));
  }

  /** Sends a message, or queues it while the agent is working. `now` stops the agent for it. */
  submit(input: MessageInput, now = false): void {
    if (this.isRunning && !now) {
      const { promptBlocks, displayText } = buildAgentPrompt(input.text, input.contexts, input.segments, input.attachments);
      if (promptBlocks.length === 0) return;
      this.queue.push({ id: `queued_${randomUUID()}`, text: displayText || '(Attachment)', input });
      this.emitStatus();
      return;
    }
    if (this.isRunning) this.cancel();
    void this.sendMessage(input.text, input.contexts, input.segments, input.attachments);
  }

  /** The user takes a message out of the queue, to drop it or to send it at once. */
  takeQueued(id: string, send: boolean): boolean {
    const item = this.queue.find((q) => q.id === id);
    if (!item) return false;
    this.queue = this.queue.filter((q) => q !== item);
    if (send) this.submit(item.input, true);
    this.emitStatus();
    return true;
  }

  private sendNextQueued(): void {
    const next = this.queue.shift();
    if (next) this.submit(next.input);
  }

  async sendMessage(
    text: string,
    contexts: ElementContext[] = [],
    segments?: UserMessageSegment[],
    attachments: FileAttachment[] = [],
  ): Promise<void> {
    const {
      promptBlocks,
      displayText,
      allContexts,
      uiSegments,
      uiAttachments,
    } = buildAgentPrompt(text, contexts, segments, attachments);
    if (promptBlocks.length === 0) return;

    const firstTextBlock = promptBlocks.find(
      (b) => b.type === 'text' && typeof b.text === 'string',
    ) as { type: 'text'; text: string } | undefined;
    if (firstTextBlock && !this.guest) firstTextBlock.text = expandVibe(firstTextBlock.text, 'desktop');

    const userMsg: ChatMessage = {
      id: `user_${randomUUID()}`,
      role: 'user',
      createdAt: Date.now(),
      parts: [{ type: 'text', text: displayText || '(Attachment)' }],
      contexts: allContexts.length > 0 ? allContexts : undefined,
      segments: uiSegments && uiSegments.length > 0 ? uiSegments : undefined,
      attachments: uiAttachments,
      status: 'complete',
    };
    this.upsertMessage(userMsg);

    const turn = ++this.turn;
    this.isRunning = true;
    this.status = 'running';
    this.error = null;
    this.emitStatus();
    // A stopped turn may still be writing. Its words must not end up in this answer.
    await Promise.race([this.lastPrompt, new Promise((resolve) => setTimeout(resolve, 5_000).unref())]);
    if (turn !== this.turn) return;

    const assistantMsg: ChatMessage = {
      id: `asst_${randomUUID()}`,
      role: 'assistant',
      createdAt: Date.now(),
      parts: [],
      status: 'running',
    };
    this.activeAssistantId = assistantMsg.id;
    this.upsertMessage(assistantMsg);

    try {
      const sid = await this.ensureSession();
      if (turn !== this.turn || !this.agent) return;
      this.status = 'running';
      this.emitStatus();

      let outgoingBlocks = promptBlocks;
      if (this.needsHandoff) {
        this.needsHandoff = false;
        const prior = this.messages.filter(
          (m) => m.id !== userMsg.id && m.id !== assistantMsg.id,
        );
        const handoff = describeEarlierChat(prior);
        if (handoff) {
          outgoingBlocks = [{ type: 'text', text: handoff }, ...promptBlocks];
        }
      }

      const prompt = this.agent.request('session/prompt', {
        sessionId: sid,
        prompt: outgoingBlocks,
      });
      this.lastPrompt = prompt.catch(() => {});
      checkPromptResult(await prompt);
      if (turn !== this.turn) return;

      this.isRunning = false;
      this.status = 'idle';
      this.error = null;
      this.finalizeActiveAssistant('complete');
      this.emitStatus();
      this.sendNextQueued();
    } catch (err) {
      if (turn !== this.turn) return;
      this.isRunning = false;
      this.status = 'error';
      this.error = err instanceof Error ? err.message : String(err);
      this.finalizeActiveAssistant('error');
      this.emitStatus();
    }
  }

  /** A new handshake, without a prompt, leaves the conversation and running agent intact. */
  async refreshModels(): Promise<void> {
    if (this.guest || this.live) throw new Error('Cannot refresh models in a shared chat.');
    const provider = this.provider;
    const probe = new AcpSessionManager(this.cwd, provider.id, undefined, undefined, this.getEnvOverrides);
    await probeModels(() => probe.ensureSession(), () => probe.dispose());
    if (this.shuttingDown || this.provider !== provider) return;
    if (!probe.receivedModels) throw new Error('The harness returned no models.');
    this.availableModels = probe.availableModels;
    this.availableEfforts = probe.availableEfforts;
    this.receivedModels = true;
    if (!this.sessionId) {
      this.modelConfigId = probe.modelConfigId;
      this.effortConfigId = probe.effortConfigId;
    }
    this.agentModel = probe.agentModel;
    this.capabilitiesSource = 'live';
    this.rememberOffer();
    this.emitStatus();
  }

  private applyModel(modelId: string): void {
    // ACP reports usage for the current model, sometimes only after the next turn.
    if (this.model !== modelId) this.usage = null;
    this.model = modelId;
  }

  async setModel(modelId: string): Promise<void> {
    if (!modelId || this.live) return;
    const previous = this.model;
    const previousUsage = this.usage;
    this.applyModel(modelId);
    this.emitStatus();
    if (this.sessionId && this.agent?.alive) {
      try {
        const request = modelRequest(this.sessionId, modelId, this.modelConfigId);
        await this.agent.request(request.method, request.params);
      } catch (err) {
        if (this.model === modelId) {
          this.model = previous;
          this.usage = previousUsage;
        }
        this.error = err instanceof Error ? err.message : String(err);
        this.emitStatus();
      }
    }
  }

  async setEffort(effortId: string): Promise<void> {
    if (!effortId || this.live) return;
    this.effort = effortId;
    this.emitStatus();
    if (
      this.sessionId &&
      this.effortConfigId &&
      this.agent?.alive
    ) {
      try {
        await this.agent.request('session/set_config_option', {
          sessionId: this.sessionId,
          configId: this.effortConfigId,
          value: effortId,
        });
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err);
        this.emitStatus();
      }
    }
  }

  async setMode(modeId: string): Promise<void> {
    if (!modeId) return;
    if (this.guest || this.live) {
      this.emitStatus(); // the interface may already show the other mode
      return;
    }
    this.mode = modeId;
    this.emitStatus();

    if (modeId === 'vibeness_auto') {
      // Immediately approve any currently waiting permissions
      for (const [reqId, pending] of Array.from(this.pendingPermissions.entries())) {
        const preferred =
          pending.info.options.find((o) => o.kind === 'allow_always') ??
          pending.info.options.find((o) => o.kind === 'allow_once') ??
          pending.info.options.find((o) => /allow|approve/i.test(o.name)) ??
          pending.info.options[0];
        this.respondPermission(reqId, preferred?.optionId, false);
      }
      if (this.sessionId && this.agent?.alive) {
        const permissiveNative = this.availableModes.find((m) => /accept/i.test(m.id))?.id;
        if (permissiveNative) {
          try {
            await this.agent.request('session/set_mode', {
              sessionId: this.sessionId,
              modeId: permissiveNative,
            });
          } catch {
            // ignore
          }
        }
      }
      return;
    }

    if (this.sessionId && this.agent?.alive) {
      try {
        await this.agent.request('session/set_mode', {
          sessionId: this.sessionId,
          modeId,
        });
      } catch (err) {
        this.error = err instanceof Error ? err.message : String(err);
        this.emitStatus();
      }
    }
  }

  cancel(): void {
    if (this.live) return;
    // Reject any waiting permissions as cancelled
    for (const [reqId] of this.pendingPermissions) {
      this.respondPermission(reqId, undefined, true);
    }

    if (this.sessionId && this.agent?.alive) {
      this.agent.notify('session/cancel', { sessionId: this.sessionId });
    }

    this.turn++;
    this.isRunning = false;
    this.status = 'idle';
    this.finalizeActiveAssistant('complete');
    this.emitStatus();
  }

  /** Shows the messages of the transcript. Sends only what changed, the chat may be very long. */
  syncExternalMessages(messages: ChatMessage[], title?: string | null): boolean {
    if ((this.isRunning && !this.live) || messages.length === 0) return false;
    if (title?.trim() && !this.sessionTitle) this.sessionTitle = title.trim();

    const next = [...messages];
    const known = new Set(next.map((m) => m.id));
    this.undelivered = this.undelivered.filter((m) => !known.has(m.id));
    const last = next.at(-1)!;
    if (this.live && this.isRunning && last.role === 'assistant') next[next.length - 1] = { ...last, status: 'running' };
    next.push(...this.undelivered);

    const before = this.messages;
    const changed = next.filter((m, i) => !before[i] || fingerprint(before[i]) !== fingerprint(m));
    if (changed.length === 0 && next.length === before.length) return false;
    this.messages = next;
    // Same chat with news at the end, or another history, e.g. after rewinding.
    if (before.length <= next.length && before.every((m, i) => m.id === next[i].id)) {
      for (const message of changed) this.emitEvent({ type: 'message_upsert', data: message });
    } else {
      this.emitEvent({ type: 'snapshot', data: this.getSnapshot() });
    }
    return true;
  }

  get liveLink(): LiveLink | null {
    return this.live;
  }

  /**
   * Hands the chat over to Claude Code, or takes it back with `null`. Two agents must never run one
   * session: each would miss what the other did. Returns false while the agent here is working.
   */
  setLive(link: LiveLink | null, busy: boolean): boolean {
    if (link && !this.live && (this.isRunning || this.initPromise)) return false;
    const was = this.live;
    if (link && !was) {
      this.resumeSessionId = this.sessionId ?? this.resumeSessionId;
      this.sessionId = null;
      this.terminateProcess();
      this.activeAssistantId = null;
    }
    const running = Boolean(link) && busy;
    const same = was?.app === link?.app && was?.listening === link?.listening && this.isRunning === running;
    if (same && Boolean(was) === Boolean(link)) return true;

    this.live = link;
    this.isRunning = running;
    this.status = running ? 'running' : 'idle';
    this.error = null;
    if (!running) {
      const answer = this.messages.find((m) => m.status === 'running');
      if (answer) this.upsertMessage({ ...answer, status: 'complete' });
    }
    if (!link && this.undelivered.length > 0) {
      const lost = this.undelivered.map((m) => m.id);
      this.undelivered = [];
      this.messages = this.messages.filter((m) => !lost.includes(m.id));
      this.error = 'Claude Code was closed before it took your last message. Send it again.';
      this.emitEvent({ type: 'snapshot', data: this.getSnapshot() });
    }
    this.emitStatus();
    return true;
  }

  /** Ends the process of the agent. The chat goes on with the next message. */
  stopAgent(): void {
    if (this.live || this.isRunning) return;
    this.resumeSessionId = this.sessionId ?? this.resumeSessionId;
    this.sessionId = null;
    this.terminateProcess();
    this.emitStatus();
  }

  /** Sends a message through `deliver`, which returns its id, and shows it at once. */
  sendToLive(
    input: { text: string; contexts: ElementContext[]; segments?: UserMessageSegment[]; attachments: FileAttachment[] },
    deliver: (prompt: string) => string,
  ): void {
    const { promptBlocks, displayText } = buildAgentPrompt(input.text, input.contexts, input.segments, input.attachments);
    const texts = promptBlocks.flatMap((b) => (b.type === 'text' && typeof b.text === 'string' ? [b.text] : []));
    if (texts.length < promptBlocks.length) {
      throw new Error('While this chat is open in Claude Code, only text can be sent from here. Add pictures there.');
    }
    const prompt = texts.join('\n\n').trim();
    if (!prompt) return;
    const message: ChatMessage = {
      id: deliver(expandVibe(prompt, 'desktop')),
      role: 'user',
      createdAt: Date.now(),
      parts: [{ type: 'text', text: displayText || prompt }],
      status: 'complete',
    };
    this.undelivered.push(message);
    this.upsertMessage(message);
  }

  reset(): void {
    this.turn++;
    this.terminateProcess();
    this.queue = [];
    this.messages = [];
    this.activeAssistantId = null;
    this.pendingPermissions.clear();
    this.sessionId = null;
    this.resumeSessionId = null;
    this.sessionTitle = null;
    this.usage = null;
    this.isRunning = false;
    this.status = 'idle';
    this.error = null;
    this.emitEvent({ type: 'snapshot', data: this.getSnapshot() });
  }

  private terminateProcess(): void {
    const { agent } = this;
    this.agent = null;
    this.pendingPermissions.clear();
    agent?.close();
  }

  dispose(): void {
    this.shuttingDown = true;
    this.terminateProcess();
    this.removeAllListeners();
  }
}
