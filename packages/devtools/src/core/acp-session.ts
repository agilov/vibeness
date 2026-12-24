import { checkPromptResult, expandVibe, modelRequest, probeModels, readModels, readEffort } from '@vibeness/protocol/acp';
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
  withLogin,
  type AgentExit,
} from '@vibeness/agent-core';
import { randomUUID } from 'node:crypto';
import { compare, takeSnapshot, toggleChanges } from './changes.ts';
import { EventEmitter } from 'node:events';
import { getAcpProvider, type AcpProviderSpec } from './providers.ts';
import type {
  ChatMessage,
  EffortOption,
  ElementContext,
  FileAttachment,
  ModeOption,
  ModelOption,
  PendingPermission,
  ServerEvent,
  SessionSnapshot,
  SessionStatus,
  SlashCommandOption,
  SourceLocation,
  TurnChanges,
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
}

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

export function describeSources(sources: SourceLocation[] = []): string[] {
  return sources.map(({ name, file, line }, i) =>
    i === 0 && !name ? `Source: ${file}${line ? `:${line}` : ''}` : `<${name ?? 'Component'}> is used at: ${file}${line ? `:${line}` : ''}`,
  );
}

function formatElementDetails(ctx: ElementContext, index: number): string {
  const lines = [
    `[Element #${index}]`,
    ...describeSources(ctx.sources),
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

const DEVTOOLS_SYSTEM_PROMPT = `You are running inside the Vibeness Web DevTools floating DevTools panel directly on top of the developer's live browser tab.
A built-in local MCP server named "vite-page" is already connected to this exact live tab (all its tools are auto-approved and drive a visible animated cursor on the page).

Available "vite-page" MCP tools:
- page_list_tabs / page_get_state / page_hover / page_click / page_type / page_scroll / page_screenshot / page_get_dom / page_get_console_logs
- page_wait_for_update: wait until the page runs the code you just changed; reports what broke.
- web_devtools_list: list all Vibeness Web DevTools dev tools in .vibeness/devtools/local and .vibeness/devtools/shared.
- web_devtools_get_history: inspect recent Vibeness Web DevTools tool invocations (client & server actions) in this session.

WEB DEVTOOLS TOOLS AUTHORING:
When the user asks to create a dev tool/panel widget (e.g. theme switcher, user/subscription switcher, mock data seeder, state inspector) — unless it is ambiguous whether they mean a business-logic entity in their app, in which case ask briefly to clarify — create a tool:
1. Default location: \`.vibeness/devtools/local/<slug>.tool.tsx\` (gitignored). Only put in \`.vibeness/devtools/shared/\` if the user asks to share/commit it.
2. If server/Node logic is needed (files, DB, API, env), ALSO create \`.vibeness/devtools/<scope>/<slug>.server.ts\` exporting named async functions: \`export async function myAction(payload, { root, env }) { ... }\`.
3. Client file format:
\`\`\`tsx
import { useState } from 'react';
import { defineTool } from 'virtual:vibeness-web-sdk';

export default defineTool({
  id: 'my-slug',
  title: 'Short Title',
  description: 'One-line description',
  category: 'UI', // Keep total categories <= 5 (e.g. UI, Auth, Data, Network, Debug)
  // Optional chat slot placement (user can also pin/unpin any tool in the UI):
  // slot: 'dock' (compact popover chip next to Tools button) | 'above-composer' (live bar above input) | 'plus-menu' (item in composer '+' menu)
  // slotLabel: 'Theme', // Optional short label for chip / + menu item
  // onMenuAction(ctx) { ctx.insertText('...'); }, // Optional direct action for 'plus-menu' slot
  render(ctx) {
    // ctx.page: { window, document, querySelector, querySelectorAll, reload, emit }
    // ctx.server: { call(actionName, payload) } -> invokes .server.ts export
    // ctx.storage: { get(key, fallback), set(key, value) }
    // ctx.log(action, detail) -> records usage in session history
    // ctx.ui: { Button, Toggle, Select, Input, Badge, Row, Stack, Notice, Code }
    return <ctx.ui.Stack>...</ctx.ui.Stack>;
  },
});
\`\`\`
4. Always use \`ctx.ui\` components so the tool matches the Vibeness Web DevTools design system, and call \`ctx.log(...)\` on meaningful client actions. Check \`web_devtools_list\` first to avoid duplicates.

IMPORTANT RULES:
1. Whenever the user asks to look at, inspect, hover, click, type, scroll, screenshot, test, or check errors on the page, IMMEDIATELY use the "vite-page" MCP tools (start with page_get_state to discover selectors).
2. Do NOT waste turns reading source files just to see what is on the page — inspect the live page directly with "vite-page" first.
3. Attached elements come with their source file and line: start there instead of searching for the element in the code.
4. After you changed code, call page_wait_for_update before you look at the page or say that it works.
5. Do NOT launch external browser_subagent / Chrome tools for the current Vite dev page — always prefer the built-in "vite-page" MCP server.`;

export class AcpSessionManager extends EventEmitter {
  private readonly cwd: string;
  private provider: AcpProviderSpec;
  private readonly getMcpServerUrl?: () => string | null;

  private agent: AgentConnection | null = null;
  private initPromise: Promise<string> | null = null;
  private pendingPermissions = new Map<string, PendingPermissionEntry>();

  private messages: ChatMessage[] = [];
  private activeAssistantId: string | null = null;
  private sessionId: string | null = null;
  private sessionTitle: string | null = null;
  private model: string | null = null;
  private availableModels: ModelOption[] = [];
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
  private isRunning = false;
  private error: string | null = null;
  private shuttingDown = false;
  /** ACP sessionId to restore (persisted thread or crashed process) on next start */
  private resumeSessionId: string | null = null;
  private replaying = false;
  /** The user has a link that moves this chat to Vibeness. */
  offered = false;
  /** The agent does not know what was said before. */
  private needsHandoff = false;
  /** Tells the end of the current turn from the late end of a stopped one. */
  private turn = 0;
  private lastTurn: Promise<void> = Promise.resolve();

  constructor(
    cwd: string,
    providerId?: string,
    getMcpServerUrl?: () => string | null,
    restore?: PersistedSessionState,
    /** Moved here: the agent must continue this session with this login, never quietly start another. */
    private readonly linked: { providerId: string; login: Record<string, string> | null } | null = null,
  ) {
    super();
    this.cwd = cwd;
    this.provider = getAcpProvider(providerId || restore?.providerId);
    this.availableModels = [...this.provider.defaultModels];
    this.model = process.env.AGENT_MODEL || this.provider.defaultModels[0]?.modelId || null;
    this.getMcpServerUrl = getMcpServerUrl;
    if (restore) {
      this.resumeSessionId = restore.sessionId;
      this.sessionTitle = restore.sessionTitle;
      if (restore.model) this.model = restore.model;
      else if (linked) this.model = null; // Whatever the session uses.
      if (restore.mode) this.mode = restore.mode;
      this.usage = restore.usage;
      // Turns interrupted by a server restart can never finish — close them cleanly
      this.messages = restore.messages.map((m) =>
        m.status === 'running'
          ? { ...m, status: 'complete' as const, finishedAt: m.finishedAt ?? m.createdAt }
          : m,
      );
    }
  }

  /** Switch ACP provider (e.g. agy <-> claude <-> codex) for this thread */
  setProvider(providerId: string): void {
    const next = getAcpProvider(providerId);
    if (next.id === this.provider.id) return;
    this.turn++;
    this.terminateProcess();
    this.finalizeActiveAssistant('complete');
    this.provider = next;
    this.sessionId = null;
    this.resumeSessionId = null;
    this.offered = false;
    this.initPromise = null;
    this.isRunning = false;
    this.status = 'idle';
    this.error = null;
    this.availableModels = [...next.defaultModels];
    this.model = next.defaultModels[0]?.modelId || null;
    this.modelConfigId = null;
    this.receivedModels = false;
    this.usage = null;
    this.effort = null;
    this.availableEfforts = [];
    this.effortConfigId = null;
    this.availableCommands = [];
    this.emitEvent({ type: 'snapshot', data: this.getSnapshot() });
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
    };
  }

  getSnapshot(): SessionSnapshot {
    return {
      providerId: this.provider.id,
      providerLabel: this.provider.label,
      cwd: this.cwd,
      status: this.status,
      sessionId: this.sessionId,
      sessionTitle: this.sessionTitle,
      model: this.model,
      availableModels: this.availableModels,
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
        model: this.model,
        availableModels: this.availableModels,
        effort: this.effort,
        availableEfforts: this.availableEfforts,
        mode: this.mode,
        availableModes: this.availableModes,
        availableCommands: this.availableCommands,
        usage: this.usage,
        error: this.error,
        pendingPermissions: Array.from(this.pendingPermissions.values()).map((p) => p.info),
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

  seedAvailableCommands(cmds: SlashCommandOption[]): void {
    if (this.availableCommands.length === 0 && cmds.length > 0) {
      this.availableCommands = cmds;
    }
  }

  warmUp(): void {
    if (this.offered) return;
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

  /** The environment of the agent. A chat that was moved here keeps its login, but not for another harness. */
  private get env(): NodeJS.ProcessEnv {
    const { linked } = this;
    return linked?.login && linked.providerId === this.provider.id ? withLogin(process.env, linked.login) : { ...process.env };
  }

  private ensureSession(): Promise<string> {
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

    const { env } = this;
    delete env.CLAUDECODE;
    if (this.provider.id === 'claude' && !env.CLAUDE_CODE_EXECUTABLE) {
      const claudeBin = findBinaryInPath('claude');
      if (claudeBin) {
        env.CLAUDE_CODE_EXECUTABLE = claudeBin;
      }
    }

    const agent: AgentConnection = new AgentConnection(
      {
        name: this.provider.id,
        command: this.provider.command,
        args: this.provider.args,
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

    const mcpUrl = this.getMcpServerUrl?.();
    const mcpServers = mcpUrl
      ? [{ type: 'http', name: 'vite-page', url: mcpUrl, headers: [] }]
      : [];
    const sessionMeta =
      this.provider.id === 'claude'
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
      clientName: 'vibeness-web-devtools',
      cwd: this.cwd,
      mcpServers,
      meta: sessionMeta,
      restoreId,
      mustRestore: this.linked?.providerId === this.provider.id,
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

    const effort = readEffort(configOptions);
    this.effortConfigId = effort?.configId ?? null;
    // Don't show a second control for effort already encoded in model IDs.
    this.availableEfforts = offer?.models.some((m) => /\((low|medium|high|xhigh|max)\)$/i.test(m.name))
      ? [] : effort?.options ?? [];
    this.effort = effort?.current ?? null;

    // Extract available modes & apply selected mode if different from agent default
    const modesObj = sessionRes.modes as
      | { currentModeId?: string; availableModes?: ModeOption[] }
      | undefined;
    if (modesObj) {
      if (Array.isArray(modesObj.availableModes) && modesObj.availableModes.length > 0) {
        this.availableModes = modesObj.availableModes.filter(
          (m) => m && typeof m.id === 'string' && typeof m.name === 'string',
        );
      }
      const agentMode = typeof modesObj.currentModeId === 'string' ? modesObj.currentModeId : 'default';
      if (this.mode && this.mode !== agentMode) {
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

    this.status = this.isRunning ? 'running' : 'idle';
    this.emitStatus();
    return sid;
  }

  private handleExit(agent: AgentConnection, exit: AgentExit): void {
    // A new agent was started, or the provider was switched, in the meantime.
    if (this.agent !== agent) return;
    this.agent = null;
    this.sessionId = null;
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
    const options = readPermissionOptions(params);

    const rawInput = toolCall.rawInput ?? toolCall.args;
    const isBuiltInVitePageMcp =
      Boolean(
        rawInput &&
          typeof rawInput === 'object' &&
          (rawInput as Record<string, unknown>).ServerName === 'vite-page',
      );

    // Auto-approve our own built-in local Vite page MCP tools so the agent can
    // inspect DOM, console, click, type, and take screenshots without nagging.
    if (isBuiltInVitePageMcp) {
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
        this.emitStatus();
      }
      return;
    }

    if (kind === 'available_commands_update') {
      this.availableCommands = readCommands(update);
      this.emitStatus();
      return;
    }

    if (kind === 'current_mode_update') {
      if (typeof update.currentModeId === 'string') {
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
    if (firstTextBlock) firstTextBlock.text = expandVibe(firstTextBlock.text, 'devtools');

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
    const previous = this.lastTurn;
    this.lastTurn = this.runTurn(turn, previous, userMsg, promptBlocks);
    await this.lastTurn;
  }

  private async runTurn(
    turn: number,
    previous: Promise<void>,
    userMsg: ChatMessage,
    promptBlocks: Array<Record<string, unknown>>,
  ): Promise<void> {
    // A stopped turn may still be writing. Its words and changes must not end up in this answer.
    await Promise.race([previous, new Promise((resolve) => setTimeout(resolve, 5_000).unref())]);
    if (turn !== this.turn) return;

    const before = takeSnapshot(this.cwd);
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
      await before; // The agent must not be faster.
      if (turn !== this.turn || !this.agent) return;
      this.status = 'running';
      this.emitStatus();

      let blocks = promptBlocks;
      if (this.needsHandoff) {
        this.needsHandoff = false;
        const handoff = describeEarlierChat(
          this.messages.filter((m) => m.id !== userMsg.id && m.id !== assistantMsg.id),
        );
        if (handoff) blocks = [{ type: 'text', text: handoff }, ...promptBlocks];
      }
      checkPromptResult(await this.agent.request('session/prompt', { sessionId: sid, prompt: blocks }));
      if (turn === this.turn) {
        this.isRunning = false;
        this.status = 'idle';
        this.error = null;
        this.finalizeActiveAssistant('complete');
        this.emitStatus();
      }
    } catch (err) {
      if (turn === this.turn) {
        this.isRunning = false;
        this.status = 'error';
        this.error = err instanceof Error ? err.message : String(err);
        this.finalizeActiveAssistant('error');
        this.emitStatus();
      }
    } finally {
      // Codex lets only one program have a session open, and the link may be used now.
      if (this.offered && this.provider.id === 'codex' && !this.isRunning) this.release();
    }
    const changes = await compare(await before, await takeSnapshot(this.cwd)).catch(() => undefined);
    const answer = this.messages.find((m) => m.id === assistantMsg.id);
    if (changes && answer) this.upsertMessage({ ...answer, changes });
  }

  /** A new handshake, without a prompt, leaves the conversation and running agent intact. */
  async refreshModels(): Promise<void> {
    const provider = this.provider;
    const probe = new AcpSessionManager(this.cwd, provider.id, undefined, undefined, this.linked);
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
    this.emitStatus();
  }

  private applyModel(modelId: string): void {
    // ACP reports usage for the current model, sometimes only after the next turn.
    if (this.model !== modelId) this.usage = null;
    this.model = modelId;
  }

  async setModel(modelId: string): Promise<void> {
    if (!modelId) return;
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
    if (!effortId) return;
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
    this.mode = modeId;
    this.emitStatus();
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

  reset(): void {
    this.turn++;
    this.terminateProcess();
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

  changesOf(messageId: string): TurnChanges {
    const changes = this.messages.find((m) => m.id === messageId)?.changes;
    if (!changes) throw new Error('There are no changes to show for this answer.');
    return changes;
  }

  /** Undoes the changes of an answer, or brings them back. */
  async toggleChanges(messageId: string): Promise<void> {
    if (this.isRunning) throw new Error('Wait until the agent is done, or stop it first.');
    const changes = await toggleChanges(this.changesOf(messageId));
    const message = this.messages.find((m) => m.id === messageId);
    if (message) this.upsertMessage({ ...message, changes });
  }

  /** Ends the process of the agent. The next message starts it again in the same session. */
  release(): void {
    this.resumeSessionId = this.sessionId ?? this.resumeSessionId;
    this.sessionId = null;
    this.terminateProcess();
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
