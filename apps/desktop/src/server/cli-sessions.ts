import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readVibenessMessages } from './live-claude.ts';
import type {
  ChatMessage,
  ChatPart,
  CliSessionPreviewMessage,
  CliSessionSummary,
  CliSyncSettings,
} from './types.ts';

export interface ParsedCliTranscript {
  externalSessionId: string;
  providerId: string;
  title: string;
  cwd: string;
  createdAt: number;
  updatedAt: number;
  model: string | null;
  origin: 'cli' | 'gui';
  messages: ChatMessage[];
  mtimeMs: number;
}

export interface ImportedSessionIndexEntry {
  threadId: string;
  lastSyncedMtimeMs: number;
}

const MAX_FILES_PER_PROVIDER = 120;

// In-memory mtime-keyed cache so unchanged JSONL files are never re-read or re-parsed
const transcriptParseCache = new Map<
  string,
  { mtimeMs: number; parsed: ParsedCliTranscript | null }
>();
let claudeDesktopMetaCache: { expiresAt: number; map: Map<string, ClaudeDesktopMeta> } | null = null;

const SYSTEM_TAG_NAMES = [
  'system-reminder',
  'local-command-caveat',
  'command-name',
  'command-message',
  'command-args',
  'local-command-stdout',
  'environment_context',
  'permissions instructions',
  'AGENTS\\.md',
  'turn_aborted',
  'skills_instructions',
  'user_instructions',
  'task-notification',
  'bash-notification',
  'ide_opened_file',
  'ide_selection',
  'user-prompt-submit-hook',
  'teammate-message',
  'agent-message',
  'hook_output',
].join('|');

const SYSTEM_TAG_RE = new RegExp(
  `<(?:${SYSTEM_TAG_NAMES})[^>]*>[\\s\\S]*?<\\/(?:${SYSTEM_TAG_NAMES})>`,
  'gi',
);

const UNCLOSED_SYSTEM_TAG_RE = new RegExp(`<(?:${SYSTEM_TAG_NAMES})[^>]*>[\\s\\S]*$`, 'gi');

function cleanUserText(raw: string): string {
  return raw
    .replace(SYSTEM_TAG_RE, '')
    .replace(UNCLOSED_SYSTEM_TAG_RE, '')
    .trim();
}

function isBoilerplateUserText(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  if (t.startsWith('# AGENTS.md instructions for ')) return true;
  if (/^<(?:environment_context|permissions instructions|skills_instructions|turn_aborted|task-notification|bash-notification|system-reminder|local-command-caveat|ide_opened_file|ide_selection|teammate-message)\b/i.test(t)) {
    return true;
  }
  return false;
}

function truncateTitle(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  if (!oneLine) return 'CLI session';
  return oneLine.length > 56 ? `${oneLine.slice(0, 55)}…` : oneLine;
}

function parseIsoMs(val: unknown, fallback: number): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val < 1e12 ? val * 1000 : val;
  }
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    if (Number.isFinite(ms)) return ms;
  }
  return fallback;
}

function safeReadDir(dir: string): string[] {
  try {
    return existsSync(dir) ? readdirSync(dir) : [];
  } catch {
    return [];
  }
}

function safeStat(filePath: string) {
  try {
    return statSync(filePath);
  } catch {
    return null;
  }
}

function collectJsonlFilesRecursive(root: string, maxDepth: number): Array<{ filePath: string; mtimeMs: number; birthtimeMs: number }> {
  const out: Array<{ filePath: string; mtimeMs: number; birthtimeMs: number }> = [];
  if (!existsSync(root)) return out;

  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth) return;
    for (const entry of safeReadDir(dir)) {
      const full = path.join(dir, entry);
      const st = safeStat(full);
      if (!st) continue;
      if (st.isDirectory()) {
        walk(full, depth + 1);
      } else if (st.isFile() && entry.endsWith('.jsonl') && st.size > 0) {
        out.push({
          filePath: full,
          mtimeMs: st.mtimeMs,
          birthtimeMs: st.birthtimeMs || st.mtimeMs,
        });
      }
    }
  };

  walk(root, 0);
  out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return out.slice(0, MAX_FILES_PER_PROVIDER);
}

// ─── Claude Code JSONL ───────────────────────────────────────────────────────

function extractClaudeTextFromContent(content: unknown): {
  text: string;
  toolResults: Array<{ toolUseId: string; result: string; isError?: boolean }>;
} {
  if (typeof content === 'string') {
    return { text: cleanUserText(content), toolResults: [] };
  }
  if (!Array.isArray(content)) return { text: '', toolResults: [] };

  const textChunks: string[] = [];
  const toolResults: Array<{ toolUseId: string; result: string; isError?: boolean }> = [];

  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    const block = item as Record<string, unknown>;
    if (block.type === 'text' && typeof block.text === 'string') {
      const cleaned = cleanUserText(block.text);
      if (cleaned) textChunks.push(cleaned);
    } else if (block.type === 'tool_result' && typeof block.tool_use_id === 'string') {
      let resStr = '';
      if (typeof block.content === 'string') {
        resStr = block.content;
      } else if (Array.isArray(block.content)) {
        resStr = block.content
          .map((c) =>
            c && typeof c === 'object' && typeof (c as { text?: unknown }).text === 'string'
              ? (c as { text: string }).text
              : '',
          )
          .filter(Boolean)
          .join('\n');
      }
      toolResults.push({
        toolUseId: block.tool_use_id,
        result: resStr.length > 4000 ? `${resStr.slice(0, 4000)}…` : resStr,
        isError: Boolean(block.is_error),
      });
    }
  }

  return { text: textChunks.join('\n').trim(), toolResults };
}

/** What the user wrote in Vibeness while the session was open in Claude Code. */
function pushVibenessMessages(messages: ChatMessage[], record: string, createdAt: number): boolean {
  const written = readVibenessMessages(record);
  for (const { id, text } of written) {
    messages.push({ id, role: 'user', createdAt, parts: [{ type: 'text', text }], status: 'complete' });
  }
  return written.length > 0;
}

function parseClaudeJsonl(filePath: string, st: { mtimeMs: number; birthtimeMs: number }): ParsedCliTranscript | null {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }

  const lines = raw.split('\n');
  let sessionId = path.basename(filePath, '.jsonl');
  let cwd = '';
  let model: string | null = null;
  let createdAt = st.birthtimeMs || st.mtimeMs;
  let firstTsSet = false;
  let title = '';

  const messages: ChatMessage[] = [];
  const toolCallById = new Map<string, Extract<ChatPart, { type: 'tool-call' }>>();
  let idx = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    if (typeof obj.sessionId === 'string' && obj.sessionId.trim()) {
      sessionId = obj.sessionId.trim();
    }
    if (!cwd && typeof obj.cwd === 'string' && obj.cwd.trim()) {
      cwd = obj.cwd.trim();
    }

    if (obj.isMeta === true || obj.isSidechain === true || obj.isCompactSummary === true) continue;

    const ts = parseIsoMs(obj.timestamp, st.mtimeMs);

    // Written while the agent was working: Claude Code records those as attachments.
    const queued = obj.attachment as { type?: unknown; prompt?: unknown; commandMode?: unknown } | undefined;
    if (obj.type === 'attachment' && queued?.type === 'queued_command' && typeof queued.prompt === 'string') {
      if (!pushVibenessMessages(messages, queued.prompt, ts) && queued.commandMode === 'prompt') {
        const text = cleanUserText(queued.prompt);
        if (text && !isBoilerplateUserText(text)) {
          messages.push({
            id: typeof obj.uuid === 'string' ? obj.uuid : `cli_u_${idx++}`,
            role: 'user',
            createdAt: ts,
            parts: [{ type: 'text', text }],
            status: 'complete',
          });
        }
      }
      continue;
    }
    if (obj.type === 'user' && line.includes('<vibeness-message')) {
      const content = (obj.message as { content?: unknown } | undefined)?.content;
      if (typeof content === 'string' && pushVibenessMessages(messages, content, ts)) continue;
    }

    if (obj.type === 'user' || obj.type === 'assistant') {
      if (!firstTsSet) {
        createdAt = ts;
        firstTsSet = true;
      }
    }

    if (obj.type === 'user') {
      const msgObj = obj.message as { content?: unknown } | undefined;
      const { text, toolResults } = extractClaudeTextFromContent(msgObj?.content);

      for (const tr of toolResults) {
        const tc = toolCallById.get(tr.toolUseId);
        if (tc) {
          tc.result = tr.result;
          if (tr.isError) tc.isError = true;
        }
      }

      if (text && !isBoilerplateUserText(text)) {
        if (!title) title = truncateTitle(text);
        messages.push({
          id: typeof obj.uuid === 'string' ? obj.uuid : `cli_u_${idx++}`,
          role: 'user',
          createdAt: ts,
          parts: [{ type: 'text', text }],
          status: 'complete',
        });
      }
      continue;
    }

    if (obj.type === 'assistant') {
      const msgObj = obj.message as { model?: unknown; content?: unknown } | undefined;
      if (typeof msgObj?.model === 'string' && msgObj.model.trim()) {
        model = msgObj.model.trim();
      }
      const contentArr = Array.isArray(msgObj?.content) ? msgObj.content : [];
      const newParts: ChatPart[] = [];

      for (const item of contentArr) {
        if (!item || typeof item !== 'object') continue;
        const block = item as Record<string, unknown>;
        if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
          newParts.push({ type: 'text', text: block.text });
        } else if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim()) {
          newParts.push({ type: 'reasoning', text: block.thinking });
        } else if (block.type === 'tool_use') {
          const toolCallId = typeof block.id === 'string' ? block.id : `tc_${idx++}`;
          const toolName = typeof block.name === 'string' ? block.name : 'tool';
          const args =
            block.input && typeof block.input === 'object'
              ? (block.input as Record<string, unknown>)
              : {};
          const part: Extract<ChatPart, { type: 'tool-call' }> = {
            type: 'tool-call',
            toolCallId,
            toolName,
            title: toolName,
            args,
            argsText: JSON.stringify(args),
          };
          toolCallById.set(toolCallId, part);
          newParts.push(part);
        }
      }

      if (newParts.length === 0) continue;

      const prev = messages[messages.length - 1];
      if (prev && prev.role === 'assistant') {
        prev.parts = [...prev.parts, ...newParts];
        prev.finishedAt = ts;
      } else {
        messages.push({
          id: typeof obj.uuid === 'string' ? obj.uuid : `cli_a_${idx++}`,
          role: 'assistant',
          createdAt: ts,
          finishedAt: ts,
          parts: newParts,
          status: 'complete',
        });
      }
    }
  }

  if (messages.length === 0 || !messages.some((m) => m.role === 'user')) {
    return null;
  }

  return {
    externalSessionId: sessionId,
    providerId: 'claude',
    title: title || 'Claude CLI session',
    cwd: cwd || os.homedir(),
    createdAt,
    updatedAt: st.mtimeMs,
    model,
    origin: 'cli',
    messages,
    mtimeMs: st.mtimeMs,
  };
}

// ─── Codex JSONL ─────────────────────────────────────────────────────────────

function extractCodexText(content: unknown): string {
  if (typeof content === 'string') return cleanUserText(content);
  if (!Array.isArray(content)) return '';
  const chunks: string[] = [];
  for (const item of content) {
    if (!item || typeof item !== 'object') continue;
    const b = item as Record<string, unknown>;
    if (
      (b.type === 'input_text' || b.type === 'output_text' || b.type === 'text') &&
      typeof b.text === 'string'
    ) {
      const cleaned = cleanUserText(b.text);
      if (cleaned) chunks.push(cleaned);
    }
  }
  return chunks.join('\n').trim();
}

function parseCodexJsonl(filePath: string, st: { mtimeMs: number; birthtimeMs: number }): ParsedCliTranscript | null {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }

  const lines = raw.split('\n');
  let sessionId = '';
  let cwd = '';
  let model: string | null = null;
  let origin: 'cli' | 'gui' = 'cli';
  let createdAt = st.birthtimeMs || st.mtimeMs;
  let title = '';

  const messages: ChatMessage[] = [];
  const toolCallById = new Map<string, Extract<ChatPart, { type: 'tool-call' }>>();
  let idx = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    const ts = parseIsoMs(obj.timestamp, st.mtimeMs);
    const payload =
      obj.payload && typeof obj.payload === 'object'
        ? (obj.payload as Record<string, unknown>)
        : null;

    if (obj.type === 'session_meta' && payload) {
      const sid =
        (typeof payload.session_id === 'string' && payload.session_id) ||
        (typeof payload.id === 'string' && payload.id) ||
        '';
      if (sid) sessionId = sid;
      if (typeof payload.cwd === 'string' && payload.cwd.trim()) cwd = payload.cwd.trim();
      if (typeof payload.originator === 'string') {
        const orig = payload.originator.toLowerCase();
        if (orig.includes('desktop') || orig.includes('app') || orig.includes('gui') || orig.includes('vscode')) {
          origin = 'gui';
        }
      }
      createdAt = parseIsoMs(payload.timestamp ?? obj.timestamp, createdAt);
      continue;
    }

    if (obj.type === 'turn_context' && payload) {
      if (!cwd && typeof payload.cwd === 'string' && payload.cwd.trim()) cwd = payload.cwd.trim();
      if (typeof payload.model === 'string' && payload.model.trim()) model = payload.model.trim();
      continue;
    }

    if (obj.type === 'response_item' && payload) {
      if (payload.type === 'message') {
        const role = payload.role;
        if (role === 'user') {
          const text = extractCodexText(payload.content);
          if (text && !isBoilerplateUserText(text)) {
            if (!title) title = truncateTitle(text);
            messages.push({
              id: typeof payload.id === 'string' ? payload.id : `codex_u_${idx++}`,
              role: 'user',
              createdAt: ts,
              parts: [{ type: 'text', text }],
              status: 'complete',
            });
          }
        } else if (role === 'assistant') {
          const text = extractCodexText(payload.content);
          if (text) {
            const prev = messages[messages.length - 1];
            if (prev && prev.role === 'assistant') {
              prev.parts = [...prev.parts, { type: 'text', text }];
              prev.finishedAt = ts;
            } else {
              messages.push({
                id: typeof payload.id === 'string' ? payload.id : `codex_a_${idx++}`,
                role: 'assistant',
                createdAt: ts,
                finishedAt: ts,
                parts: [{ type: 'text', text }],
                status: 'complete',
              });
            }
          }
        }
      } else if (payload.type === 'function_call' || payload.type === 'custom_tool_call') {
        const callId = typeof payload.call_id === 'string' ? payload.call_id : `tc_${idx++}`;
        const toolName = typeof payload.name === 'string' ? payload.name : 'tool';
        const argsStr =
          typeof payload.arguments === 'string'
            ? payload.arguments
            : typeof payload.input === 'string'
              ? payload.input
              : '';
        let args: Record<string, unknown> = {};
        try {
          const parsed = JSON.parse(argsStr);
          if (parsed && typeof parsed === 'object') args = parsed as Record<string, unknown>;
        } catch {
          if (argsStr) args = { input: argsStr };
        }
        const part: Extract<ChatPart, { type: 'tool-call' }> = {
          type: 'tool-call',
          toolCallId: callId,
          toolName,
          title: toolName,
          args,
          argsText: argsStr,
        };
        toolCallById.set(callId, part);
        const prev = messages[messages.length - 1];
        if (prev && prev.role === 'assistant') {
          prev.parts = [...prev.parts, part];
          prev.finishedAt = ts;
        } else {
          messages.push({
            id: `codex_a_${idx++}`,
            role: 'assistant',
            createdAt: ts,
            finishedAt: ts,
            parts: [part],
            status: 'complete',
          });
        }
      } else if (
        (payload.type === 'function_call_output' || payload.type === 'custom_tool_call_output') &&
        typeof payload.call_id === 'string'
      ) {
        const tc = toolCallById.get(payload.call_id);
        if (tc && typeof payload.output === 'string') {
          tc.result = payload.output.length > 4000 ? `${payload.output.slice(0, 4000)}…` : payload.output;
        }
      }
    }
  }

  if (!sessionId) {
    // Extract UUID from rollout-YYYY-MM-DDTHH-MM-SS-<uuid>.jsonl
    const base = path.basename(filePath, '.jsonl');
    const m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(base);
    sessionId = m ? m[1] : base;
  }

  if (messages.length === 0 || !messages.some((m) => m.role === 'user')) {
    return null;
  }

  return {
    externalSessionId: sessionId,
    providerId: 'codex',
    title: title || 'Codex CLI session',
    cwd: cwd || os.homedir(),
    createdAt,
    updatedAt: st.mtimeMs,
    model,
    origin,
    messages,
    mtimeMs: st.mtimeMs,
  };
}

// ─── Pi Coding Agent JSONL ───────────────────────────────────────────────────

function parsePiJsonl(filePath: string, st: { mtimeMs: number; birthtimeMs: number }): ParsedCliTranscript | null {
  let raw: string;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }

  const lines = raw.split('\n');
  let sessionId = path.basename(filePath, '.jsonl');
  let cwd = '';
  let model: string | null = null;
  let createdAt = st.birthtimeMs || st.mtimeMs;
  let title = '';

  const messages: ChatMessage[] = [];
  const toolCallById = new Map<string, Extract<ChatPart, { type: 'tool-call' }>>();
  let idx = 0;

  for (const line of lines) {
    if (!line.trim()) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    const ts = parseIsoMs(obj.timestamp, st.mtimeMs);

    if (obj.type === 'session') {
      if (typeof obj.id === 'string' && obj.id.trim()) sessionId = obj.id.trim();
      if (typeof obj.cwd === 'string' && obj.cwd.trim()) cwd = obj.cwd.trim();
      createdAt = parseIsoMs(obj.timestamp, createdAt);
      continue;
    }

    if (obj.type === 'model_change') {
      if (typeof obj.provider === 'string' && typeof obj.modelId === 'string') {
        model = `${obj.provider}/${obj.modelId}`;
      } else if (typeof obj.modelId === 'string') {
        model = obj.modelId;
      }
      continue;
    }

    if (obj.type === 'message' && obj.message && typeof obj.message === 'object') {
      const m = obj.message as Record<string, unknown>;
      const role = m.role;
      const msgTs = parseIsoMs(m.timestamp ?? obj.timestamp, ts);

      if (role === 'user') {
        let text = '';
        if (typeof m.content === 'string') {
          text = cleanUserText(m.content);
        } else if (Array.isArray(m.content)) {
          text = m.content
            .map((b) =>
              b && typeof b === 'object' && typeof (b as { text?: unknown }).text === 'string'
                ? cleanUserText((b as { text: string }).text)
                : '',
            )
            .filter(Boolean)
            .join('\n');
        }
        if (text && !isBoilerplateUserText(text)) {
          if (!title) title = truncateTitle(text);
          messages.push({
            id: typeof obj.id === 'string' ? obj.id : `pi_u_${idx++}`,
            role: 'user',
            createdAt: msgTs,
            parts: [{ type: 'text', text }],
            status: 'complete',
          });
        }
      } else if (role === 'assistant') {
        if (typeof m.model === 'string' && m.model.trim()) {
          model =
            typeof m.provider === 'string' && !m.model.includes('/')
              ? `${m.provider}/${m.model}`
              : m.model;
        }
        const parts: ChatPart[] = [];
        if (typeof m.content === 'string' && m.content.trim()) {
          parts.push({ type: 'text', text: m.content });
        } else if (Array.isArray(m.content)) {
          for (const item of m.content) {
            if (!item || typeof item !== 'object') continue;
            const b = item as Record<string, unknown>;
            if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
              parts.push({ type: 'text', text: b.text });
            } else if (b.type === 'thinking' && typeof b.thinking === 'string' && b.thinking.trim()) {
              parts.push({ type: 'reasoning', text: b.thinking });
            } else if (b.type === 'toolCall') {
              const tcId = typeof b.id === 'string' ? b.id : `pi_tc_${idx++}`;
              const tcName = typeof b.name === 'string' ? b.name : 'tool';
              const args =
                b.arguments && typeof b.arguments === 'object'
                  ? (b.arguments as Record<string, unknown>)
                  : {};
              const part: Extract<ChatPart, { type: 'tool-call' }> = {
                type: 'tool-call',
                toolCallId: tcId,
                toolName: tcName,
                title: tcName,
                args,
                argsText: JSON.stringify(args),
              };
              toolCallById.set(tcId, part);
              parts.push(part);
            }
          }
        }
        if (parts.length > 0) {
          const prev = messages[messages.length - 1];
          if (prev && prev.role === 'assistant') {
            prev.parts = [...prev.parts, ...parts];
            prev.finishedAt = msgTs;
          } else {
            messages.push({
              id: typeof obj.id === 'string' ? obj.id : `pi_a_${idx++}`,
              role: 'assistant',
              createdAt: msgTs,
              finishedAt: msgTs,
              parts,
              status: 'complete',
            });
          }
        }
      } else if (role === 'toolResult' && typeof m.toolCallId === 'string') {
        const tc = toolCallById.get(m.toolCallId);
        if (tc) {
          let resText = '';
          if (typeof m.content === 'string') {
            resText = m.content;
          } else if (Array.isArray(m.content)) {
            resText = m.content
              .map((b) =>
                b && typeof b === 'object' && typeof (b as { text?: unknown }).text === 'string'
                  ? (b as { text: string }).text
                  : '',
              )
              .filter(Boolean)
              .join('\n');
          }
          tc.result = resText.length > 4000 ? `${resText.slice(0, 4000)}…` : resText;
          if (m.isError) tc.isError = true;
        }
      }
    }
  }

  if (messages.length === 0 || !messages.some((m) => m.role === 'user')) {
    return null;
  }

  return {
    externalSessionId: sessionId,
    providerId: 'pi',
    title: title || 'Pi CLI session',
    cwd: cwd || os.homedir(),
    createdAt,
    updatedAt: st.mtimeMs,
    model,
    origin: 'cli',
    messages,
    mtimeMs: st.mtimeMs,
  };
}

// ─── GUI Metadata Enrichment (Claude Desktop, etc.) ──────────────────────────

interface ClaudeDesktopMeta {
  cliSessionId: string;
  metaPath: string;
  title?: string;
  cwd?: string;
  lastActivityAt?: number;
}

function loadClaudeDesktopMetaIndex(): Map<string, ClaudeDesktopMeta> {
  if (claudeDesktopMetaCache && Date.now() < claudeDesktopMetaCache.expiresAt) {
    return claudeDesktopMetaCache.map;
  }
  const map = new Map<string, ClaudeDesktopMeta>();
  const base =
    process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support', 'Claude', 'claude-code-sessions')
      : process.platform === 'win32'
        ? path.join(process.env.APPDATA || '', 'Claude', 'claude-code-sessions')
        : path.join(os.homedir(), '.config', 'Claude', 'claude-code-sessions');

  if (!base || !existsSync(base)) return map;

  const walk = (dir: string, depth: number) => {
    if (depth > 3) return;
    for (const entry of safeReadDir(dir)) {
      const full = path.join(dir, entry);
      const st = safeStat(full);
      if (!st) continue;
      if (st.isDirectory()) {
        walk(full, depth + 1);
      } else if (st.isFile() && entry.startsWith('local_') && entry.endsWith('.json')) {
        try {
          const parsed = JSON.parse(readFileSync(full, 'utf8')) as {
            cliSessionId?: string;
            title?: string;
            cwd?: string;
            originCwd?: string;
            lastActivityAt?: number;
          };
          if (typeof parsed.cliSessionId === 'string' && parsed.cliSessionId.trim()) {
            map.set(parsed.cliSessionId.trim(), {
              cliSessionId: parsed.cliSessionId.trim(),
              metaPath: full,
              title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : undefined,
              cwd:
                (typeof parsed.originCwd === 'string' && parsed.originCwd.trim()) ||
                (typeof parsed.cwd === 'string' && parsed.cwd.trim()) ||
                undefined,
              lastActivityAt: typeof parsed.lastActivityAt === 'number' ? parsed.lastActivityAt : undefined,
            });
          }
        } catch {
          // ignore malformed desktop metadata
        }
      }
    }
  };

  walk(base, 0);
  claudeDesktopMetaCache = { expiresAt: Date.now() + 5_000, map };
  return map;
}

function buildPreviewMessages(messages: ChatMessage[], limit = 4): CliSessionPreviewMessage[] {
  const out: CliSessionPreviewMessage[] = [];
  for (let i = messages.length - 1; i >= 0 && out.length < limit; i--) {
    const m = messages[i];
    const textParts = m.parts
      .filter((p): p is Extract<ChatPart, { type: 'text' }> => p.type === 'text' && Boolean(p.text.trim()))
      .map((p) => (m.role === 'user' ? cleanUserText(p.text) : p.text.trim()))
      .filter(Boolean);
    let snippet = textParts.join('\n\n').trim();
    if (!snippet) continue;
    if (snippet.length > 360) snippet = `${snippet.slice(0, 359)}…`;
    out.unshift({ role: m.role, text: snippet });
  }
  return out;
}

export function deleteCliSessionFile(
  providerId: string,
  filePath: string,
  getEnvOverrides?: (providerId: string) => Record<string, string>,
  externalSessionId?: string | null,
): boolean {
  let deletedAny = false;
  if (filePath && filePath.endsWith('.jsonl')) {
    const resolved = path.resolve(filePath);
    const env = getEnvOverrides ? getEnvOverrides(providerId) : {};
    const allowedRoots: string[] = [];
    if (providerId === 'claude') {
      allowedRoots.push(path.resolve(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects'));
    } else if (providerId === 'codex') {
      allowedRoots.push(path.resolve(env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions'));
    } else if (providerId === 'pi') {
      allowedRoots.push(path.resolve(env.PI_CODING_AGENT_DIR || path.join(os.homedir(), '.pi', 'agent'), 'sessions'));
    }
    const isInsideAllowed = allowedRoots.some((root) => resolved.startsWith(root + path.sep));
    if (isInsideAllowed && existsSync(resolved)) {
      try {
        unlinkSync(resolved);
        transcriptParseCache.delete(resolved);
        transcriptParseCache.delete(filePath);
        deletedAny = true;
      } catch {
        // ignore unlink errors
      }
    }
  }

  // Also remove Claude Desktop local_<uuid>.json & write deleted_<uuid> tombstone
  if (providerId === 'claude') {
    const sid = externalSessionId || (filePath ? path.basename(filePath, '.jsonl') : '');
    if (sid) {
      const desktopIndex = loadClaudeDesktopMetaIndex();
      const meta = desktopIndex.get(sid);
      if (meta?.metaPath && existsSync(meta.metaPath)) {
        try {
          const dir = path.dirname(meta.metaPath);
          const base = path.basename(meta.metaPath, '.json'); // local_<uuid>
          unlinkSync(meta.metaPath);
          if (base.startsWith('local_')) {
            const uuid = base.slice('local_'.length);
            writeFileSync(path.join(dir, `deleted_${uuid}`), String(Date.now()), 'utf8');
          }
          claudeDesktopMetaCache = null;
          deletedAny = true;
        } catch {
          // ignore desktop cleanup errors
        }
      }
    }
  }

  return deletedAny;
}

// ─── Public Discovery & Parsing API ──────────────────────────────────────────

export function parseCliSessionTranscript(
  providerId: string,
  filePath: string,
): ParsedCliTranscript | null {
  const st = safeStat(filePath);
  if (!st || !st.isFile()) {
    transcriptParseCache.delete(filePath);
    return null;
  }
  const cacheKey = `${providerId}:${filePath}`;
  const cached = transcriptParseCache.get(cacheKey);
  if (cached && cached.mtimeMs === st.mtimeMs) {
    return cached.parsed;
  }
  const meta = { mtimeMs: st.mtimeMs, birthtimeMs: st.birthtimeMs || st.mtimeMs };
  let parsed: ParsedCliTranscript | null = null;
  if (providerId === 'claude') parsed = parseClaudeJsonl(filePath, meta);
  else if (providerId === 'codex') parsed = parseCodexJsonl(filePath, meta);
  else if (providerId === 'pi') parsed = parsePiJsonl(filePath, meta);

  transcriptParseCache.set(cacheKey, { mtimeMs: st.mtimeMs, parsed });
  if (transcriptParseCache.size > 600) {
    const firstKey = transcriptParseCache.keys().next().value;
    if (firstKey) transcriptParseCache.delete(firstKey);
  }
  return parsed;
}

export function resolveCliSessionFile(
  providerId: string,
  externalSessionId: string,
  getEnvOverrides?: (providerId: string) => Record<string, string>,
): string | null {
  if (!externalSessionId) return null;
  const env = getEnvOverrides ? getEnvOverrides(providerId) : {};
  if (providerId === 'claude') {
    const baseDir = env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
    const projectsDir = path.join(baseDir, 'projects');
    for (const proj of safeReadDir(projectsDir)) {
      const candidate = path.join(projectsDir, proj, `${externalSessionId}.jsonl`);
      if (existsSync(candidate)) return candidate;
    }
  } else if (providerId === 'codex') {
    const baseDir = env.CODEX_HOME || path.join(os.homedir(), '.codex');
    const files = collectJsonlFilesRecursive(path.join(baseDir, 'sessions'), 4);
    const match = files.find((f) => path.basename(f.filePath).includes(externalSessionId));
    if (match) return match.filePath;
  } else if (providerId === 'pi') {
    const baseDir = env.PI_CODING_AGENT_DIR || path.join(os.homedir(), '.pi', 'agent');
    const files = collectJsonlFilesRecursive(path.join(baseDir, 'sessions'), 3);
    const match = files.find((f) => path.basename(f.filePath).includes(externalSessionId));
    if (match) return match.filePath;
  }
  return null;
}

export function discoverCliSessions(
  getEnvOverrides: ((providerId: string) => Record<string, string>) | undefined,
  importedIndex: Map<string, ImportedSessionIndexEntry>,
): CliSessionSummary[] {
  const results: CliSessionSummary[] = [];
  const seen = new Set<string>();
  const claudeDesktopMeta = loadClaudeDesktopMetaIndex();

  const scanProvider = (providerId: 'claude' | 'codex' | 'pi', rootDir: string, maxDepth: number) => {
    const files = collectJsonlFilesRecursive(rootDir, maxDepth);
    for (const f of files) {
      const parsed = parseCliSessionTranscript(providerId, f.filePath);
      if (!parsed) continue;
      const dedupKey = `${providerId}:${parsed.externalSessionId}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const desktop = providerId === 'claude' ? claudeDesktopMeta.get(parsed.externalSessionId) : undefined;
      const title = desktop?.title || parsed.title;
      // Preserve exact JSONL cwd so claude-agent-acp session/resume finds the original project file
      const cwd = parsed.cwd || desktop?.cwd || os.homedir();
      const origin: 'cli' | 'gui' = desktop ? 'gui' : parsed.origin;

      const imported = importedIndex.get(dedupKey);
      results.push({
        externalSessionId: parsed.externalSessionId,
        providerId,
        title,
        cwd,
        createdAt: parsed.createdAt,
        updatedAt: Math.max(parsed.updatedAt, desktop?.lastActivityAt ?? 0),
        messageCount: parsed.messages.length,
        filePath: f.filePath,
        origin,
        previewMessages: buildPreviewMessages(parsed.messages, 4),
        alreadyImported: Boolean(imported),
        importedThreadId: imported?.threadId,
        hasNewCliActivity: Boolean(imported && f.mtimeMs > imported.lastSyncedMtimeMs + 500),
      });
    }
  };

  const claudeEnv = getEnvOverrides ? getEnvOverrides('claude') : {};
  const claudeBase = claudeEnv.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  scanProvider('claude', path.join(claudeBase, 'projects'), 2);

  const codexEnv = getEnvOverrides ? getEnvOverrides('codex') : {};
  const codexBase = codexEnv.CODEX_HOME || path.join(os.homedir(), '.codex');
  scanProvider('codex', path.join(codexBase, 'sessions'), 4);

  const piEnv = getEnvOverrides ? getEnvOverrides('pi') : {};
  const piBase = piEnv.PI_CODING_AGENT_DIR || path.join(os.homedir(), '.pi', 'agent');
  scanProvider('pi', path.join(piBase, 'sessions'), 3);

  results.sort((a, b) => b.updatedAt - a.updatedAt);
  return results;
}

// ─── Per-Profile CLI Sync Settings Store ─────────────────────────────────────

export class CliSyncStore {
  private readonly filePath: string;
  private settings: CliSyncSettings;

  constructor(storeDir: string) {
    this.filePath = path.join(storeDir, 'cli-sync.json');
    this.settings = this.load();
  }

  private load(): CliSyncSettings {
    try {
      if (existsSync(this.filePath)) {
        const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<CliSyncSettings>;
        return {
          // Older versions saved `true` without asking, so only the user's own choice counts.
          autoImportNew: raw.autoImportNew === true && raw.autoImportChosen === true,
          autoImportChosen: raw.autoImportChosen === true,
          autoImportSince:
            typeof raw.autoImportSince === 'number' && Number.isFinite(raw.autoImportSince)
              ? raw.autoImportSince
              : Date.now(),
          dismissedSessionIds: Array.isArray(raw.dismissedSessionIds)
            ? raw.dismissedSessionIds.filter((s): s is string => typeof s === 'string')
            : [],
        };
      }
    } catch {
      // fall through to defaults
    }
    const defaults: CliSyncSettings = {
      autoImportNew: false,
      autoImportSince: Date.now(),
      dismissedSessionIds: [],
    };
    this.settings = defaults;
    this.save();
    return defaults;
  }

  private save(): void {
    try {
      mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.settings, null, 2), 'utf8');
      renameSync(tmp, this.filePath);
    } catch {
      // ignore disk errors
    }
  }

  getSettings(): CliSyncSettings {
    return {
      ...this.settings,
      dismissedSessionIds: [...this.settings.dismissedSessionIds],
    };
  }

  update(patch: { autoImportNew?: boolean }): CliSyncSettings {
    if (typeof patch.autoImportNew === 'boolean') {
      const wasOff = !this.settings.autoImportNew;
      this.settings.autoImportNew = patch.autoImportNew;
      this.settings.autoImportChosen = true;
      if (wasOff && patch.autoImportNew) {
        // Reset baseline to now when re-enabling so old historical sessions aren't flooded
        this.settings.autoImportSince = Date.now();
      }
    }
    this.save();
    return this.getSettings();
  }

  dismiss(providerId: string, externalSessionId: string): void {
    const key = `${providerId}:${externalSessionId}`;
    if (!this.settings.dismissedSessionIds.includes(key)) {
      this.settings.dismissedSessionIds.push(key);
      // Keep bounded
      if (this.settings.dismissedSessionIds.length > 500) {
        this.settings.dismissedSessionIds = this.settings.dismissedSessionIds.slice(-500);
      }
      this.save();
    }
  }

  undismiss(providerId: string, externalSessionId: string): void {
    const key = `${providerId}:${externalSessionId}`;
    const idx = this.settings.dismissedSessionIds.indexOf(key);
    if (idx !== -1) {
      this.settings.dismissedSessionIds.splice(idx, 1);
      this.save();
    }
  }

  isDismissed(providerId: string, externalSessionId: string): boolean {
    return this.settings.dismissedSessionIds.includes(`${providerId}:${externalSessionId}`);
  }
}
