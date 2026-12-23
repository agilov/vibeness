import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { compare, takeSnapshot, toggleChanges } from './changes.ts';
import { EventEmitter } from 'node:events';
import { findBinaryInPath, getAcpProvider, type AcpProviderSpec } from './providers.ts';
import type {
  ChatMessage,
  EffortOption,
  ElementContext,
  FileAttachment,
  ModeOption,
  ModelOption,
  PendingPermission,
  PermissionOption,
  PlanEntry,
  ServerEvent,
  SessionSnapshot,
  SessionStatus,
  SlashCommandOption,
  SourceLocation,
  ToolDiff,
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

const DEFAULT_MODELS: ModelOption[] = [
  { modelId: 'gemini-4-neon-high', name: 'Gemini Neon (High)' },
  { modelId: 'gemini-4-neon-medium', name: 'Gemini Neon (Medium)' },
  { modelId: 'gemini-4-neon-low', name: 'Gemini Neon (Low)' },
  { modelId: 'gemini-4-carbon-high', name: 'Gemini Carbon (High)' },
  { modelId: 'gemini-4-carbon-medium', name: 'Gemini Carbon (Medium)' },
  { modelId: 'gemini-4-hydrogen-medium', name: 'Gemini Hydrogen (Medium)' },
  { modelId: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
  { modelId: 'claude-opus-5-5-medium', name: 'Claude Opus 5.5 (Medium)' },
  { modelId: 'claude-sonnet-5-5-medium', name: 'Claude Sonnet 5.5 (Medium)' },
];

const DEFAULT_MODES: ModeOption[] = [
  { id: 'default', name: 'Default', description: 'Ask before edits and commands.' },
  { id: 'accept-edits', name: 'Accept edits', description: 'Approve file edits in the workspace without asking.' },
  { id: 'auto', name: 'Auto', description: 'Approve edits and safe commands; ask before irreversible actions.' },
  { id: 'plan', name: 'Plan', description: 'Plan carefully before executing a task.' },
];

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string; data?: unknown };
}

interface PendingRpcCall {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
}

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

function extractToolOutput(
  rawOutput: unknown,
  content: unknown,
): { result: unknown; diffs: ToolDiff[] } {
  const diffs: ToolDiff[] = [];
  const textParts: string[] = [];

  if (Array.isArray(content)) {
    for (const item of content) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (rec.type === 'diff' && typeof rec.path === 'string') {
        diffs.push({
          path: rec.path,
          oldText: typeof rec.oldText === 'string' ? rec.oldText : null,
          newText: typeof rec.newText === 'string' ? rec.newText : null,
        });
      } else if (rec.type === 'content' && rec.content && typeof rec.content === 'object') {
        const inner = rec.content as Record<string, unknown>;
        if (inner.type === 'text' && typeof inner.text === 'string') {
          textParts.push(inner.text);
        }
      } else if (rec.type === 'text' && typeof rec.text === 'string') {
        textParts.push(rec.text);
      }
    }
  }

  if (rawOutput !== undefined) {
    if (
      rawOutput &&
      typeof rawOutput === 'object' &&
      'output' in (rawOutput as Record<string, unknown>) &&
      typeof (rawOutput as Record<string, unknown>).output === 'string'
    ) {
      return { result: (rawOutput as Record<string, unknown>).output, diffs };
    }
    return { result: rawOutput, diffs };
  }

  if (textParts.length > 0) {
    return { result: textParts.join('\n'), diffs };
  }

  return { result: diffs.length > 0 ? `Updated ${diffs.length} file(s)` : undefined, diffs };
}

const DEVTOOLS_SYSTEM_PROMPT = `You are running inside the Vibeness Web DevTools floating DevTools panel directly on top of the developer's live browser tab.
A built-in local MCP server named "vite-page" is already connected to this exact live tab (all its tools are auto-approved and drive a visible animated cursor on the page).

Available "vite-page" MCP tools:
- page_list_tabs / page_get_state / page_hover / page_click / page_type / page_scroll / page_screenshot / page_get_dom / page_get_console_logs
- page_wait_for_update: wait until the page runs the code you just changed; reports what broke.
- web_devtools_list: list all Vibeness Web DevTools dev tools in .vibeness/devtools/local and .vibeness/devtools/shared.
- web_devtools_get_history: inspect recent Vibeness Web DevTools tool invocations (client & server actions) in this session.

WEB DEVTOOLS TOOLS AUTHORING:
When the user uses /vibeness-create or asks to create a dev tool/panel widget (e.g. theme switcher, user/subscription switcher, mock data seeder, state inspector) — unless it is ambiguous whether they mean a business-logic entity in their app, in which case ask briefly to clarify — create a tool tool:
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

  private proc: ChildProcessWithoutNullStreams | null = null;
  private initPromise: Promise<string> | null = null;
  private stdoutBuffer = '';
  private stderrBuffer = '';
  private nextRpcId = 1;
  private pendingRpc = new Map<number, PendingRpcCall>();
  private pendingPermissions = new Map<string, PendingPermissionEntry>();

  private messages: ChatMessage[] = [];
  private activeAssistantId: string | null = null;
  private sessionId: string | null = null;
  private sessionTitle: string | null = null;
  private model: string | null = process.env.AGENT_MODEL || 'gemini-4-neon-high';
  private availableModels: ModelOption[] = DEFAULT_MODELS;
  private usesConfigOptionModel = false;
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
  private suppressReplay = false;

  constructor(
    cwd: string,
    providerId?: string,
    getMcpServerUrl?: () => string | null,
    restore?: PersistedSessionState,
    /** Opened from a link: the agent must continue this session, never quietly start another. */
    private readonly linked = false,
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
    const oldProc = this.proc;
    this.proc = null;
    if (oldProc) {
      try {
        oldProc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    this.rejectAllPending(new Error('Provider switched'));
    this.provider = next;
    this.sessionId = null;
    this.resumeSessionId = null;
    this.initPromise = null;
    this.isRunning = false;
    this.status = 'idle';
    this.error = null;
    this.stdoutBuffer = '';
    this.stderrBuffer = '';
    this.availableModels = [...next.defaultModels];
    this.model = next.defaultModels[0]?.modelId || null;
    this.usesConfigOptionModel = false;
    this.effort = null;
    this.availableEfforts = [];
    this.effortConfigId = null;
    this.availableCommands = [];
    this.pendingPermissions.clear();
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

  private ensureActiveAssistant(): ChatMessage {
    const existing = this.getActiveAssistant();
    if (existing) return existing;

    const created: ChatMessage = {
      id: `asst_${randomUUID()}`,
      role: 'assistant',
      createdAt: Date.now(),
      parts: [],
      status: 'running',
    };
    this.activeAssistantId = created.id;
    this.upsertMessage(created);
    return created;
  }

  private finalizeActiveAssistant(finalStatus: 'complete' | 'error'): void {
    const active = this.getActiveAssistant();
    if (!active) return;
    this.upsertMessage({
      ...active,
      finishedAt: Date.now(),
      status: finalStatus,
    });
    this.activeAssistantId = null;
  }

  private sendRaw(payload: Record<string, unknown>): void {
    if (!this.proc || this.proc.killed || this.proc.exitCode !== null) {
      throw new Error(`${this.provider.label} ACP process is not running`);
    }
    this.proc.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private sendRpcRequest(
    method: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const id = this.nextRpcId++;
    return new Promise((resolve, reject) => {
      this.pendingRpc.set(id, { resolve, reject });
      try {
        this.sendRaw({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        this.pendingRpc.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private sendRpcNotification(method: string, params: Record<string, unknown>): void {
    this.sendRaw({ jsonrpc: '2.0', method, params });
  }

  seedAvailableCommands(cmds: SlashCommandOption[]): void {
    if (this.availableCommands.length === 0 && cmds.length > 0) {
      this.availableCommands = cmds;
    }
  }

  warmUp(): void {
    if (this.mustShare) return;
    if (!this.sessionId && !this.initPromise && !this.shuttingDown) {
      void this.ensureSession().catch(() => {
        // Error is surfaced via emitStatus if startup fails
      });
    }
  }

  private ensureSession(): Promise<string> {
    if (this.sessionId && this.proc && !this.proc.killed && this.proc.exitCode === null) {
      return Promise.resolve(this.sessionId);
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = this.startAndInitialize().finally(() => {
      this.initPromise = null;
    });
    return this.initPromise;
  }

  private async startAndInitialize(): Promise<string> {
    this.status = 'starting';
    this.error = null;
    this.emitStatus();

    const env = { ...process.env };
    delete env.CLAUDECODE;
    if (this.provider.id === 'claude' && !env.CLAUDE_CODE_EXECUTABLE) {
      const claudeBin = findBinaryInPath('claude');
      if (claudeBin) {
        env.CLAUDE_CODE_EXECUTABLE = claudeBin;
      }
    }

    const child = spawn(this.provider.command, this.provider.args, {
      cwd: this.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
    });

    this.proc = child;
    this.stdoutBuffer = '';
    this.stderrBuffer = '';

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (this.proc !== child) return;
      this.stdoutBuffer += chunk;
      let newlineIdx = this.stdoutBuffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = this.stdoutBuffer.slice(0, newlineIdx).trim();
        this.stdoutBuffer = this.stdoutBuffer.slice(newlineIdx + 1);
        if (line) {
          this.handleStdoutLine(line);
        }
        newlineIdx = this.stdoutBuffer.indexOf('\n');
      }
    });

    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      if (this.proc !== child) return;
      this.stderrBuffer = (this.stderrBuffer + chunk).slice(-4000);
    });

    child.on('error', (err) => {
      if (this.proc !== child) return;
      this.rejectAllPending(new Error(`Failed to start ${this.provider.command}: ${err.message}`));
      this.proc = null;
      this.isRunning = false;
      this.status = 'error';
      this.error = `Failed to start ${this.provider.command}: ${err.message}`;
      this.finalizeActiveAssistant('error');
      this.emitStatus();
    });

    child.on('exit', (code, signal) => {
      if (this.proc !== child) return;
      this.proc = null;
      this.rejectAllPending(new Error(`${this.provider.id} ACP exited (${code ?? signal})`));
      this.pendingPermissions.clear();
      if (this.shuttingDown) return;

      const wasRunning = this.isRunning;
      this.isRunning = false;

      if (code !== 0 && code !== null && signal !== 'SIGINT' && signal !== 'SIGTERM') {
        this.status = 'error';
        const stderrTail = this.stderrBuffer.trim();
        this.error = stderrTail
          ? `${this.provider.id} exited (${code}): ${stderrTail}`
          : `${this.provider.id} exited with code ${code}`;
        if (wasRunning) this.finalizeActiveAssistant('error');
      } else {
        this.status = 'idle';
        if (wasRunning) this.finalizeActiveAssistant('complete');
      }
      this.emitStatus();
    });

    // 1. ACP initialize handshake
    const initRes = await this.sendRpcRequest('initialize', {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: { name: 'vibeness-web-devtools', version: '0.0.1' },
    });
    const agentCaps = (initRes.agentCapabilities ?? {}) as Record<string, unknown>;
    const sessionCaps = (agentCaps.sessionCapabilities ?? {}) as Record<string, unknown>;
    const canResume = Boolean(sessionCaps.resume);
    const canLoad = Boolean(agentCaps.loadSession || sessionCaps.load);

    // 2. Create (or restore) the ACP session in the Vite project root + attach our live page MCP server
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

    let sessionRes: Record<string, unknown> | null = null;
    let sid: string | null = null;
    let failure = '';

    // Restore agent context for a persisted thread (or after the ACP process crashed):
    // prefer session/resume (no replay), fall back to session/load (replay is suppressed
    // because our UI history is already persisted), and finally to a fresh session/new.
    const restoreId = this.resumeSessionId;
    if (restoreId && (canResume || canLoad)) {
      const attempts: Array<'session/resume' | 'session/load'> = [];
      if (canResume) attempts.push('session/resume');
      if (canLoad) attempts.push('session/load');
      for (const method of attempts) {
        try {
          this.suppressReplay = method === 'session/load';
          sessionRes = await this.sendRpcRequest(method, {
            sessionId: restoreId,
            cwd: this.cwd,
            mcpServers,
            _meta: sessionMeta,
          });
          sid = typeof sessionRes.sessionId === 'string' ? sessionRes.sessionId : restoreId;
          break;
        } catch (err) {
          failure = err instanceof Error ? err.message : String(err);
          sessionRes = null;
        } finally {
          this.suppressReplay = false;
        }
      }
    }

    if (restoreId && this.linked && !sid) {
      this.terminateProcess();
      throw new Error(`Could not continue this chat. ${failure}`.trim());
    }
    if (!sid || !sessionRes) {
      sessionRes = await this.sendRpcRequest('session/new', {
        cwd: this.cwd,
        mcpServers,
        _meta: sessionMeta,
      });
      sid = typeof sessionRes.sessionId === 'string' ? sessionRes.sessionId : null;
      if (!sid) {
        throw new Error('ACP session/new did not return a sessionId');
      }
    }

    this.sessionId = sid;
    this.resumeSessionId = sid;
    this.emitEvent({ type: 'session_bound', data: { sessionId: sid } });

    // Extract available models from either legacy `sessionRes.models` (agy, codex)
    // or ACP `sessionRes.configOptions` (category === 'model', used by claude-agent-acp)
    const modelsObj = sessionRes.models as
      | { currentModelId?: string; availableModels?: ModelOption[] }
      | undefined;
    const configOptions = Array.isArray(sessionRes.configOptions)
      ? (sessionRes.configOptions as Array<Record<string, unknown>>)
      : [];
    const modelConfigOpt = configOptions.find(
      (c) => c && (c.category === 'model' || c.id === 'model') && Array.isArray(c.options),
    );

    let extractedModels: ModelOption[] = [];
    let agentModel: string | null = null;

    if (modelsObj && Array.isArray(modelsObj.availableModels) && modelsObj.availableModels.length > 0) {
      this.usesConfigOptionModel = false;
      extractedModels = modelsObj.availableModels.filter(
        (m) => m && typeof m.modelId === 'string' && typeof m.name === 'string',
      );
      agentModel =
        typeof modelsObj.currentModelId === 'string' && modelsObj.currentModelId.trim()
          ? modelsObj.currentModelId.trim()
          : null;
    } else if (modelConfigOpt && Array.isArray(modelConfigOpt.options)) {
      this.usesConfigOptionModel = true;
      extractedModels = (modelConfigOpt.options as Array<Record<string, unknown>>)
        .filter((o) => o && typeof o.value === 'string' && typeof o.name === 'string')
        .map((o) => ({
          modelId: String(o.value),
          name: String(o.name),
        }));
      agentModel =
        typeof modelConfigOpt.currentValue === 'string' && modelConfigOpt.currentValue.trim()
          ? modelConfigOpt.currentValue.trim()
          : null;
    }

    if (extractedModels.length > 0) {
      this.availableModels = extractedModels;
      const isAvailable = (id: string | null): id is string =>
        Boolean(id && this.availableModels.some((m) => m.modelId === id));

      const targetModel =
        (isAvailable(this.model) ? this.model : null) ||
        (isAvailable(agentModel) ? agentModel : null) ||
        this.availableModels[0]?.modelId ||
        null;

      if (targetModel && targetModel !== agentModel) {
        try {
          if (this.usesConfigOptionModel) {
            await this.sendRpcRequest('session/set_config_option', {
              sessionId: sid,
              configId: 'model',
              value: targetModel,
            });
          } else {
            await this.sendRpcRequest('session/set_model', {
              sessionId: sid,
              modelId: targetModel,
            });
          }
          this.model = targetModel;
        } catch {
          this.model = agentModel ?? targetModel;
        }
      } else if (targetModel) {
        this.model = targetModel;
      }
    }

    // Extract separate ACP effort/thought_level configOption (used by Claude Code;
    // Codex & Antigravity already encode effort inside each modelId variant)
    const effortConfigOpt = configOptions.find(
      (c) =>
        c &&
        (c.category === 'thought_level' || c.id === 'effort') &&
        Array.isArray(c.options),
    );
    if (this.usesConfigOptionModel && effortConfigOpt && Array.isArray(effortConfigOpt.options)) {
      this.effortConfigId = typeof effortConfigOpt.id === 'string' ? effortConfigOpt.id : 'effort';
      this.availableEfforts = (effortConfigOpt.options as Array<Record<string, unknown>>)
        .filter((o) => o && typeof o.value === 'string' && typeof o.name === 'string')
        .map((o) => ({ id: String(o.value), name: String(o.name) }));
      const agentEffort =
        typeof effortConfigOpt.currentValue === 'string' ? effortConfigOpt.currentValue : null;
      this.effort = agentEffort || this.availableEfforts[0]?.id || null;
    } else {
      this.effortConfigId = null;
      this.availableEfforts = [];
      this.effort = null;
    }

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
          await this.sendRpcRequest('session/set_mode', {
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

  private rejectAllPending(err: Error): void {
    for (const pending of this.pendingRpc.values()) {
      pending.reject(err);
    }
    this.pendingRpc.clear();
  }

  private handleStdoutLine(line: string): void {
    let msg: JsonRpcMessage;
    try {
      msg = JSON.parse(line) as JsonRpcMessage;
    } catch {
      return;
    }

    // Response to our outgoing JSON-RPC request
    if (msg.id !== undefined && !msg.method) {
      const idNum = typeof msg.id === 'number' ? msg.id : Number(msg.id);
      const pending = this.pendingRpc.get(idNum);
      if (pending) {
        this.pendingRpc.delete(idNum);
        if (msg.error) {
          pending.reject(new Error(msg.error.message || `ACP error (${msg.error.code})`));
        } else {
          pending.resolve(msg.result ?? {});
        }
      }
      return;
    }

    // Incoming JSON-RPC request from agent: session/request_permission
    if (msg.method === 'session/request_permission' && msg.id !== undefined) {
      this.handlePermissionRequest(msg.id, msg.params ?? {});
      return;
    }

    // Incoming JSON-RPC notification: session/update
    if (msg.method === 'session/update' && msg.params) {
      const update = msg.params.update as Record<string, unknown> | undefined;
      if (update) {
        // While session/load replays history we keep metadata updates but skip
        // message/tool replay: the UI transcript is already restored from disk.
        if (this.suppressReplay) {
          const k = update.sessionUpdate;
          if (
            k !== 'available_commands_update' &&
            k !== 'current_mode_update' &&
            k !== 'session_info_update' &&
            k !== 'usage_update'
          ) {
            return;
          }
        }
        this.handleSessionUpdate(update);
      }
    }
  }

  private handlePermissionRequest(
    rpcId: string | number,
    params: Record<string, unknown>,
  ): void {
    const toolCall = (params.toolCall ?? {}) as Record<string, unknown>;
    const rawOptions = Array.isArray(params.options) ? params.options : [];
    const options: PermissionOption[] = rawOptions
      .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
      .map((o) => ({
        optionId: String(o.optionId ?? ''),
        name: String(o.name ?? o.optionId ?? 'Allow'),
        kind: typeof o.kind === 'string' ? o.kind : undefined,
      }))
      .filter((o) => o.optionId.length > 0);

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
      const preferred =
        options.find((o) => o.kind === 'allow_always') ??
        options.find((o) => o.kind === 'allow_once') ??
        options.find((o) => /allow|approve/i.test(o.name)) ??
        options[0];
      try {
        this.sendRaw({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            outcome: {
              outcome: 'selected',
              optionId: preferred?.optionId || 'allow_once',
            },
          },
        });
      } catch {
        // ignore if process exited
      }
      return;
    }

    const requestId = `perm_${rpcId}_${randomUUID().slice(0, 6)}`;
    const info: PendingPermission = {
      requestId,
      toolCallId: typeof toolCall.toolCallId === 'string' ? toolCall.toolCallId : undefined,
      title:
        typeof toolCall.title === 'string' && toolCall.title.trim()
          ? toolCall.title
          : typeof toolCall.name === 'string'
            ? toolCall.name
            : 'Permission requested',
      kind: typeof toolCall.kind === 'string' ? toolCall.kind : undefined,
      rawInput,
      options:
        options.length > 0
          ? options
          : [
              { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
              { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' },
            ],
    };

    this.pendingPermissions.set(requestId, { rpcId, info });
    this.status = 'waiting_permission';
    this.emitStatus();
  }

  respondPermission(requestId: string, optionId?: string, cancelled = false): boolean {
    const entry = this.pendingPermissions.get(requestId);
    if (!entry) return false;
    this.pendingPermissions.delete(requestId);

    const outcome =
      cancelled || !optionId
        ? { outcome: 'cancelled' }
        : { outcome: 'selected', optionId };

    try {
      this.sendRaw({
        jsonrpc: '2.0',
        id: entry.rpcId,
        result: { outcome },
      });
    } catch {
      // ignore if process already exited
    }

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

    if (kind === 'available_commands_update') {
      const rawCmds = Array.isArray(update.availableCommands) ? update.availableCommands : [];
      const acpCmds = rawCmds
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
        .map((c) => {
          const inputObj =
            c.input && typeof c.input === 'object' ? (c.input as Record<string, unknown>) : null;
          const inputHint =
            inputObj && typeof inputObj.hint === 'string' && inputObj.hint.trim()
              ? inputObj.hint.trim()
              : undefined;
          return {
            name: String(c.name ?? ''),
            description: typeof c.description === 'string' ? c.description : undefined,
            inputHint,
          };
        })
        .filter((c) => c.name.length > 0);
      const builtinWebToolCmd: SlashCommandOption = {
        name: 'vibeness-create',
        description: 'Create a custom Vibeness Web DevTools dev tool in .vibeness/devtools/local/ for this project.',
        inputHint: '<describe what the tool should do>',
      };
      this.availableCommands = [
        builtinWebToolCmd,
        ...acpCmds.filter((c) => c.name !== 'vibeness-create'),
      ];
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
      if (typeof update.used === 'number' && typeof update.size === 'number') {
        this.usage = { used: update.used, size: update.size };
        this.emitStatus();
      }
      return;
    }

    if (kind === 'plan') {
      const rawEntries = Array.isArray(update.entries) ? update.entries : [];
      const entries: PlanEntry[] = rawEntries
        .filter((e): e is Record<string, unknown> => Boolean(e && typeof e === 'object'))
        .map((e) => ({
          content: typeof e.content === 'string' ? e.content : String(e.content ?? ''),
          priority: typeof e.priority === 'string' ? e.priority : undefined,
          status: typeof e.status === 'string' ? e.status : 'pending',
        }))
        .filter((e) => e.content.trim().length > 0);
      const active = this.ensureActiveAssistant();
      this.upsertMessage({ ...active, plan: entries });
      return;
    }

    if (kind === 'agent_message_chunk') {
      const content = update.content as { type?: string; text?: string } | undefined;
      if (content?.type === 'text' && content.text) {
        const active = this.ensureActiveAssistant();
        const parts = [...active.parts];
        const last = parts[parts.length - 1];
        if (last && last.type === 'text') {
          parts[parts.length - 1] = { ...last, text: last.text + content.text };
        } else {
          parts.push({ type: 'text', text: content.text });
        }
        this.upsertMessage({ ...active, parts });
      }
      return;
    }

    if (kind === 'agent_thought_chunk') {
      const content = update.content as { type?: string; text?: string } | undefined;
      if (content?.type === 'text' && content.text) {
        const active = this.ensureActiveAssistant();
        const parts = [...active.parts];
        const last = parts[parts.length - 1];
        if (last && last.type === 'reasoning') {
          parts[parts.length - 1] = { ...last, text: last.text + content.text };
        } else {
          parts.push({ type: 'reasoning', text: content.text });
        }
        this.upsertMessage({ ...active, parts });
      }
      return;
    }

    if (kind === 'tool_call' || kind === 'tool_call_update') {
      const active = this.ensureActiveAssistant();
      const parts = [...active.parts];
      const toolCallId =
        typeof update.toolCallId === 'string' ? update.toolCallId : `tool_${randomUUID()}`;
      const toolName =
        typeof update.name === 'string'
          ? update.name
          : typeof update.title === 'string'
            ? update.title
            : 'tool';
      const title = typeof update.title === 'string' ? update.title : undefined;
      const toolKind = typeof update.kind === 'string' ? update.kind : undefined;
      const rawArgs = (update.rawInput ?? update.args) as Record<string, unknown> | undefined;
      const statusStr = typeof update.status === 'string' ? update.status : '';
      const isFailed = statusStr === 'failed' || statusStr === 'error';
      const isCompleted = statusStr === 'completed' || isFailed;

      const { result, diffs } = extractToolOutput(update.rawOutput, update.content);

      const existingIdx = parts.findIndex(
        (p) => p.type === 'tool-call' && p.toolCallId === toolCallId,
      );

      if (existingIdx !== -1 && parts[existingIdx].type === 'tool-call') {
        const prev = parts[existingIdx];
        const nextArgs =
          rawArgs && Object.keys(rawArgs).length > 0 ? rawArgs : prev.args;
        parts[existingIdx] = {
          ...prev,
          toolName: typeof update.name === 'string' ? update.name : prev.toolName,
          title: title ?? prev.title,
          kind: toolKind ?? prev.kind,
          args: nextArgs,
          argsText: JSON.stringify(nextArgs, null, 2),
          result: result !== undefined ? result : isCompleted ? '(completed)' : prev.result,
          diffs: diffs.length > 0 ? diffs : prev.diffs,
          isError: isFailed || prev.isError,
        };
      } else {
        const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
        parts.push({
          type: 'tool-call',
          toolCallId,
          toolName,
          title,
          kind: toolKind,
          args,
          argsText: JSON.stringify(args, null, 2),
          result: result !== undefined ? result : isCompleted ? '(completed)' : undefined,
          diffs: diffs.length > 0 ? diffs : undefined,
          isError: isFailed,
        });
      }

      this.upsertMessage({ ...active, parts });
    }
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
    if (firstTextBlock && /^\s*\/vibeness-create\b/i.test(firstTextBlock.text)) {
      const rest = firstTextBlock.text.replace(/^\s*\/vibeness-create\b\s*/i, '').trim();
      firstTextBlock.text = `Create a new Web DevTools tool in .vibeness/devtools/local/ (with an optional .server.ts sibling if server-side logic is needed) following the Vibeness Web DevTools SDK rules in your system prompt. First check web_devtools_list to avoid duplicates.\n\nTool request: ${rest || 'Ask the user what tool they want to create.'}`;
    }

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

    this.isRunning = true;
    this.status = 'running';
    this.error = null;
    this.emitStatus();

    try {
      const sid = await this.ensureSession();
      this.status = 'running';
      this.emitStatus();

      await before; // The agent must not be faster.
      await this.sendRpcRequest('session/prompt', {
        sessionId: sid,
        prompt: promptBlocks,
      });

      this.isRunning = false;
      this.status = 'idle';
      this.error = null;
      this.finalizeActiveAssistant('complete');
      this.emitStatus();
    } catch (err) {
      this.isRunning = false;
      this.status = 'error';
      this.error = err instanceof Error ? err.message : String(err);
      this.finalizeActiveAssistant('error');
      this.emitStatus();
    }
    if (this.mustShare && !this.isRunning) this.release();
    const changes = await compare(await before, await takeSnapshot(this.cwd)).catch(() => undefined);
    const answer = this.messages.find((m) => m.id === assistantMsg.id);
    if (changes && answer) this.upsertMessage({ ...answer, changes });
  }

  async setModel(modelId: string): Promise<void> {
    if (!modelId) return;
    this.model = modelId;
    this.emitStatus();
    if (this.sessionId && this.proc && !this.proc.killed && this.proc.exitCode === null) {
      try {
        if (this.usesConfigOptionModel) {
          await this.sendRpcRequest('session/set_config_option', {
            sessionId: this.sessionId,
            configId: 'model',
            value: modelId,
          });
        } else {
          await this.sendRpcRequest('session/set_model', {
            sessionId: this.sessionId,
            modelId,
          });
        }
      } catch (err) {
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
      this.proc &&
      !this.proc.killed &&
      this.proc.exitCode === null
    ) {
      try {
        await this.sendRpcRequest('session/set_config_option', {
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
    if (this.sessionId && this.proc && !this.proc.killed && this.proc.exitCode === null) {
      try {
        await this.sendRpcRequest('session/set_mode', {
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

    if (this.sessionId && this.proc && !this.proc.killed && this.proc.exitCode === null) {
      try {
        this.sendRpcNotification('session/cancel', { sessionId: this.sessionId });
      } catch {
        // ignore
      }
    }

    this.isRunning = false;
    this.status = 'idle';
    this.finalizeActiveAssistant('complete');
    this.emitStatus();
  }

  reset(): void {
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

  /** Codex lets only one program have a session open. A linked one is held only for an answer. */
  private get mustShare(): boolean {
    return this.linked && this.provider.id === 'codex';
  }

  /** Ends the process of the agent. The next message starts it again in the same session. */
  private release(): void {
    this.resumeSessionId = this.sessionId ?? this.resumeSessionId;
    this.sessionId = null;
    this.terminateProcess();
  }

  /** Takes over what was said in this session elsewhere. The agent reads it from there with the next message. */
  addFromElsewhere(messages: ChatMessage[]): void {
    this.release();
    this.messages = [...this.messages, ...messages];
    this.emitEvent({ type: 'snapshot', data: this.getSnapshot() });
  }

  private terminateProcess(): void {
    const child = this.proc;
    this.proc = null;
    this.rejectAllPending(new Error('Session terminated'));
    this.pendingPermissions.clear();

    if (!child || child.killed || child.exitCode !== null) return;

    try {
      child.stdin.end();
    } catch {
      // ignore
    }

    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }

    const timer = setTimeout(() => {
      if (child.exitCode === null && !child.killed) {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    }, 2500);
    timer.unref();
  }

  dispose(): void {
    this.shuttingDown = true;
    this.terminateProcess();
    this.removeAllListeners();
  }
}
