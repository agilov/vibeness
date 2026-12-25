#!/usr/bin/env node
/**
 * Deterministic fake ACP agent (JSON-RPC 2.0 over stdio) for tests and manual development.
 *
 * It stands in for every harness and answers instantly. Markers in the prompt select a behaviour;
 * send `[help]` to list them. In a fake world it also follows `settings.json`, which can be
 * changed while the agent is running.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const HELP = {
  '[slow]': 'stream slowly; use it to test queueing and Stop',
  '[thinking]': 'stream reasoning before the answer',
  '[plan]': 'show a live plan and a tool call',
  '[permission]': 'ask for permission to run a command',
  '[permission always]': 'the same, offering to allow it for good',
  '[session]': 'report the permission mode and what the session was started with',
  '[site-tool SERVER]': 'ask to call a tool of an MCP server, as Antigravity does',
  '[leave-mode MODE]': 'switch the permission mode by itself, as after a plan',
  '[edit]': 'edit a file and show a diff',
  '[markdown]': 'answer with a table, code and lists',
  '[colors]': 'answer with colours in every notation',
  '[long N]': 'answer with N paragraphs (default 50)',
  '[work N M]': 'make N tool calls with long output, then stream M words, one by one',
  '[subagents]': 'start two subagents: one answers, one fails. `[subagents ask]`: one asks for permission. `[subagents 3000]`: take so many ms',
  '[error]': 'fail the turn with a protocol error',
  '[crash]': 'exit in the middle of the answer',
  '[late]': 'answer until stopped, and say something more after that',
  '[stop REASON]': 'end the turn with this ACP stop reason',
  '[write FILE TEXT]': 'write a file in the folder of the chat',
  '[vibeness TOOL {"json":1}]': 'call a tool of the Vibeness MCP and repeat its answer',
  '[mcp:snapshot] [mcp:tabs] [mcp:history] [mcp:click SELECTOR]': 'call the live page MCP',
};

function worldSettings() {
  const dir = process.env.VIBENESS_WORLD_DIR;
  if (!dir) return { agentDelayMs: 0, agentStartError: null };
  return JSON.parse(readFileSync(path.join(dir, 'settings.json'), 'utf8'));
}

const { agentStartError } = worldSettings();
if (agentStartError) {
  console.error(agentStartError);
  process.exit(1);
}

const MODELS = worldSettings().agentModels ?? [
  { modelId: 'gemini-4-neon-high', name: 'Gemini Neon (High)' },
  { modelId: 'gemini-4-neon-medium', name: 'Gemini Neon (Medium)' },
  { modelId: 'gemini-4-neon-low', name: 'Gemini Neon (Low)' },
  { modelId: 'gemini-4-carbon-high', name: 'Gemini Carbon (High)' },
  { modelId: 'claude-sonnet-5-5-medium', name: 'Claude Sonnet 5.5 (Medium)' },
];

const MODES = [
  { id: 'default', name: 'Default', description: 'Ask before edits and commands.' },
  { id: 'accept-edits', name: 'Accept edits', description: 'Approve file edits automatically.' },
  { id: 'auto', name: 'Auto', description: 'Approve safe actions automatically.' },
  { id: 'plan', name: 'Plan', description: 'Plan carefully before executing.' },
];
// Codex names its modes differently; the app sets this one for websites.
if (process.env.INITIAL_AGENT_MODE) {
  MODES.push({ id: process.env.INITIAL_AGENT_MODE, name: 'Initial', description: '' });
}

const SLASH_COMMANDS = [
  { name: 'plan', description: 'Create a step-by-step execution plan before editing.', input: { hint: '<goal>' } },
  { name: 'compact', description: 'Compact conversation context to save tokens.' },
  { name: 'review', description: 'Review current diff for bugs and regressions.', input: { hint: '[scope]' } },
  { name: 'test', description: 'Run project test suite and summarize failures.', input: { hint: '[filter]' } },
  { name: 'fix', description: 'Investigate and fix a failing test or runtime error.', input: { hint: '<error>' } },
  { name: 'explain', description: 'Explain how a file or symbol works.', input: { hint: '<path>' } },
];

let nextSessionCounter = 1;
let nextRpcId = 1000;
const sessions = new Map();
const pendingClientResponses = new Map();

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function sendUpdate(sessionId, update) {
  send({
    jsonrpc: '2.0',
    method: 'session/update',
    params: { sessionId, update },
  });
}

function requestClient(method, params) {
  const id = nextRpcId++;
  return new Promise((resolve, reject) => {
    pendingClientResponses.set(id, { resolve, reject });
    send({ jsonrpc: '2.0', id, method, params });
  });
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

const say = (sessionId, text) =>
  sendUpdate(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });

const COLORS = [
  'The accent is `#9f1d35`, half of it `rgb(159 29 53 / 50%)`, and in text #0d9668 works, too. Issue `#123` is not a colour.',
  '',
  '| Token | Value |',
  '| --- | --- |',
  '| Declaration | `--accent: #2563c9;` |',
  '| Light and dark | `light-dark(#ffffff, #111114)` |',
  '| Gradient | `linear-gradient(90deg, #9f1d35, #f59e0b)` |',
  '| OKLCH | `oklch(0.7 0.17 150)` |',
  '| Short | `#fff` and `#333` |',
].join('\n');

const MARKDOWN = [
  '## Report',
  '',
  '| File | Status |',
  '| --- | --- |',
  '| `src/cart.ts` | **ok** |',
  '',
  '```ts',
  'export const answer = 42;',
  '```',
  '',
  '- first item',
  '- second item',
].join('\n');

async function callMcpTool(mcpUrl, name, args = {}) {
  if (!mcpUrl) throw new Error('No MCP URL configured in session');
  const res = await fetch(mcpUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  const json = await res.json();
  if (json.error) {
    throw new Error(json.error.message || 'MCP error');
  }
  return json.result;
}

function extractPromptInfo(prompt) {
  const blocks = Array.isArray(prompt) ? prompt : [];
  const texts = [];
  const resources = [];
  let imageCount = 0;

  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text' && typeof b.text === 'string') {
      texts.push(b.text);
    } else if (b.type === 'resource_link') {
      resources.push(b.name || b.uri || 'file');
    } else if (b.type === 'image') {
      imageCount++;
    }
  }
  return { text: texts.join('\n').trim(), resources, imageCount };
}

let clientCapabilities = {};

/** Two subagents, reported as `claude-agent-acp` and `codex-acp` do. */
async function runSubagents(root, ms, ask) {
  const update = (session, id, more) => sendUpdate(session, { sessionUpdate: 'subagent_update', sessionId: id, ...more });
  const tell = (from, to, messageId, text) => {
    const message = { sessionUpdate: 'session_message', messageId, senderSessionId: from, recipientSessionId: to, content: [{ type: 'text', text }] };
    sendUpdate(from, message);
    sendUpdate(to, message);
  };
  const tag = randomUUID().slice(0, 6);
  const [prices, docs] = [`sub_prices_${tag}`, `sub_docs_${tag}`];
  update(root, prices, { title: 'Check the price rounding', state: { state: 'running' } });
  tell(root, prices, `call_${prices}`, 'Look at every place where prices are rounded.');
  update(root, docs, { title: 'Read the payment docs', state: { state: 'running' } });
  tell(root, docs, `call_${docs}`, 'Find the limits in the payment docs.');
  say(prices, 'Reading `src/cart.ts`. ');
  sendUpdate(prices, { sessionUpdate: 'usage_update', used: 1, size: 2 });
  sendUpdate(prices, { sessionUpdate: 'tool_call', toolCallId: `grep_${tag}`, title: 'grep -rn round src', kind: 'search', status: 'completed', rawOutput: 'src/cart.ts:3' });
  if (ask) {
    update(root, prices, { state: { state: 'requires_action' } });
    const options = [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }];
    const answer = await requestClient('session/request_permission', { sessionId: prices, toolCall: { toolCallId: `p_${tag}`, title: 'Run the price tests', kind: 'execute' }, options });
    update(root, prices, { state: { state: 'running' } });
    say(prices, `Answer: ${answer?.outcome?.optionId}. `);
  }
  await delay(ms);
  update(root, docs, { state: { state: 'idle', stopReason: 'error', error: { message: 'The docs are not reachable' } } });
  say(prices, 'All prices are rounded once.');
  sendUpdate(root, { sessionUpdate: 'session_message', messageId: `call_${prices}:reply`, senderSessionId: prices, recipientSessionId: root, content: [{ type: 'text', text: 'All prices are rounded once.' }] });
  update(root, prices, { state: { state: 'idle', stopReason: 'end_turn' } });
}

async function runPrompt(id, params) {
  const sessionId = String(params.sessionId || '');
  const state = sessions.get(sessionId);
  if (!state) {
    sendError(id, -32602, `Unknown sessionId: ${sessionId}`);
    return;
  }

  state.cancelled = false;
  const { text, resources, imageCount } = extractPromptInfo(params.prompt);
  const mcpUrl = state.mcpUrl;

  try {
    await delay(worldSettings().agentDelayMs);

    if (text.includes('[help]')) {
      say(sessionId, Object.entries(HELP).map(([k, v]) => `- \`${k}\` ${v}`).join('\n'));
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    const subagents = text.match(/\[subagents(?: (\d+|ask))?\]/);
    if (subagents) {
      if (clientCapabilities.subagents) await runSubagents(sessionId, Number(subagents[1]) || 400, subagents[1] === 'ask');
      say(sessionId, clientCapabilities.subagents ? 'Both are done.' : 'Subagents are not shown here.');
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (text.includes('[error]')) {
      sendError(id, -32000, 'Fake agent error: usage limit reached');
      return;
    }

    if (text.includes('[crash]')) {
      say(sessionId, 'About to crash');
      await delay(50);
      console.error('Fake agent crashed on request');
      process.exit(1);
    }

    if (text.includes('[late]')) {
      say(sessionId, 'Early words.');
      while (!state.cancelled) await delay(10);
      await delay(150);
      say(sessionId, 'Late words.');
      await delay(50);
      sendResult(id, { stopReason: 'cancelled' });
      return;
    }

    const stop = text.match(/\[stop (\w+)\]/);
    if (stop) {
      sendResult(id, { stopReason: stop[1] });
      return;
    }

    if (text.includes('[thinking]')) {
      for (const part of ['Reading the code. ', 'Comparing two options. ', 'Decided.']) {
        sendUpdate(sessionId, {
          sessionUpdate: 'agent_thought_chunk',
          content: { type: 'text', text: part },
        });
        await delay(60);
      }
      say(sessionId, 'Answer after thinking.');
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (text.includes('[colors]')) {
      say(sessionId, COLORS);
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (text.includes('[markdown]')) {
      say(sessionId, MARKDOWN);
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    const long = text.match(/\[long(?:\s+(\d+))?\]/);
    if (long) {
      const count = Math.min(Number(long[1] || 50), 2000);
      for (let i = 1; i <= count && !state.cancelled; i++) {
        say(sessionId, `Paragraph ${i} of ${count}. ${'Lorem ipsum dolor sit amet. '.repeat(4)}\n\n`);
        await delay(5);
      }
      sendResult(id, { stopReason: state.cancelled ? 'cancelled' : 'end_turn' });
      return;
    }

    if (text.includes('[edit]')) {
      const diff = { type: 'diff', path: 'src/cart.ts', oldText: 'const a = 1;\n', newText: 'const a = 2;\n' };
      sendUpdate(sessionId, {
        sessionUpdate: 'tool_call',
        toolCallId: 'tc_edit_1',
        title: 'Edit src/cart.ts',
        kind: 'edit',
        rawInput: { file_path: 'src/cart.ts' },
        status: 'in_progress',
      });
      await delay(50);
      sendUpdate(sessionId, {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tc_edit_1',
        status: 'completed',
        content: [diff],
      });
      say(sessionId, 'File edited.');
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (text.includes('[slow]')) {
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_thought_chunk',
        content: { type: 'text', text: 'Working slowly so queued messages or cancel can be tested...' },
      });
      const chunks = ['Slow ', 'stream ', 'part 1. ', 'Still ', 'working... ', 'Done!'];
      for (const chunk of chunks) {
        if (state.cancelled) {
          sendResult(id, { stopReason: 'cancelled' });
          return;
        }
        sendUpdate(sessionId, {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: chunk },
        });
        await delay(320);
      }
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (text.includes('[plan]')) {
      const longCmd =
        'pnpm exec playwright test tests/e2e/very-long-command-name-that-should-stay-strictly-single-line-in-collapsed-activity-indicator.spec.ts --project=chromium';
      sendUpdate(sessionId, {
        sessionUpdate: 'plan',
        entries: [
          { content: 'Inspect page layout', status: 'in_progress', priority: 'high' },
          { content: 'Verify single-line activity indicator', status: 'pending', priority: 'medium' },
        ],
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'tool_call',
        toolCallId: 'tc_long_1',
        name: 'run_command',
        title: `Running ${longCmd}`,
        kind: 'execute',
        rawInput: { command: longCmd },
        status: 'in_progress',
      });
      await delay(250);
      sendUpdate(sessionId, {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tc_long_1',
        status: 'completed',
        rawOutput: { stdout: 'All checks passed' },
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'plan',
        entries: [
          { content: 'Inspect page layout', status: 'completed', priority: 'high' },
          { content: 'Verify single-line activity indicator', status: 'completed', priority: 'medium' },
        ],
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'Plan executed and verified.' },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    const work = text.match(/\[work (\d+) (\d+)\]/);
    if (work) {
      const output = 'src/checkout.ts:12: export const checkout = (items) => ({ total: total(items) });\n'.repeat(45);
      for (let i = 0; i < Number(work[1]) && !state.cancelled; i++) {
        const toolCallId = `work_${i}`;
        sendUpdate(sessionId, { sessionUpdate: 'tool_call', toolCallId, name: 'Bash', title: `grep -rn step${i} src`, kind: 'execute', rawInput: { command: `grep -rn step${i} src` }, status: 'in_progress' });
        sendUpdate(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', rawOutput: { stdout: output } });
        if (i % 10 === 9) await delay(1);
      }
      for (let i = 0; i < Number(work[2]) && !state.cancelled; i++) {
        say(sessionId, i % 60 === 59 ? `word${i}.\n\n` : `word${i} `);
        if (i % 4 === 3) await delay(4);
      }
      say(sessionId, 'Finished.');
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    for (const [, file, content] of text.matchAll(/\[write (\S+) ([^\]]*)\]/g)) {
      const target = path.resolve(state.cwd, file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, `${content}\n`);
    }

    const own = text.match(/\[vibeness (\w+)(?: (\{.*\}))?\]/s);
    if (own) {
      const answer = mcpUrl
        ? await callMcpTool(mcpUrl, own[1], own[2] ? JSON.parse(own[2]) : {}).then((r) => r.content[0].text, String)
        : 'There is no Vibeness MCP here.';
      say(sessionId, answer);
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (text.includes('[session]')) {
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: JSON.stringify({
            id: sessionId,
            forkOf: state.forkOf ?? null,
            mode: state.mode,
            options: state.options,
            args: process.argv.slice(3),
            mcpServers: state.mcpServers,
            codexConfig: JSON.parse(process.env.CODEX_CONFIG ?? 'null'),
          }) },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    const siteTool = text.match(/\[site-tool (\S+)\]/);
    if (siteTool) {
      const resp = await requestClient('session/request_permission', {
        sessionId,
        toolCall: {
          toolCallId: 'tc_site_1',
          name: 'call_mcp_tool',
          title: 'MCP Tool set_tempo',
          kind: 'execute',
          rawInput: { ServerName: siteTool[1], ToolName: 'set_tempo', Arguments: { bpm: 128 } },
        },
        options: [
          { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
          { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
        ],
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: `Tool: ${resp?.outcome?.optionId}` },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    const leaveMode = text.match(/\[leave-mode (\S+)\]/);
    if (leaveMode) {
      state.mode = leaveMode[1];
      sendUpdate(sessionId, { sessionUpdate: 'current_mode_update', currentModeId: state.mode });
    }

    if (/\[permission( always)?\]/.test(text)) {
      sendUpdate(sessionId, {
        sessionUpdate: 'tool_call',
        toolCallId: 'tc_perm_1',
        name: 'run_shell',
        title: 'Run shell command: echo vibeness',
        kind: 'execute',
        rawInput: { command: 'echo vibeness' },
        status: 'in_progress',
      });
      const resp = await requestClient('session/request_permission', {
        sessionId,
        toolCall: {
          toolCallId: 'tc_perm_1',
          title: 'Run shell command: echo vibeness',
          kind: 'execute',
          rawInput: { command: 'echo vibeness' },
        },
        options: [
          { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
          ...(text.includes('[permission always]')
            ? [{ optionId: 'allow_always', name: 'Always allow', kind: 'allow_always' }]
            : []),
          { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' },
        ],
      });
      const outcome = resp?.outcome || {};
      const decision =
        outcome.outcome === 'selected' ? `selected:${outcome.optionId}` : 'cancelled';
      sendUpdate(sessionId, {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tc_perm_1',
        status: outcome.optionId === 'allow_once' ? 'completed' : 'failed',
        rawOutput: { decision },
      });
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: `Permission outcome: ${decision}` },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    const clickMatch = text.match(/\[mcp:click\s+([^\]]+)\]/);
    if (clickMatch) {
      const selector = clickMatch[1].trim();
      const mcpRes = await callMcpTool(mcpUrl, 'page_click', { selector });
      const summary = mcpRes?.content?.[0]?.text || JSON.stringify(mcpRes);
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: `MCP click result: ${summary}` },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (text.includes('[mcp:snapshot]')) {
      const mcpRes = await callMcpTool(mcpUrl, 'page_snapshot', {});
      const summary = mcpRes?.content?.[0]?.text || JSON.stringify(mcpRes);
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: `MCP snapshot:\n${summary.slice(0, 600)}` },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (text.includes('[mcp:tabs]')) {
      const mcpRes = await callMcpTool(mcpUrl, 'page_list_tabs', {});
      const summary = mcpRes?.content?.[0]?.text || JSON.stringify(mcpRes);
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: `MCP tabs:\n${summary}` },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    if (text.includes('[mcp:history]')) {
      const mcpRes = await callMcpTool(mcpUrl, 'web_devtools_get_history', {});
      const summary = mcpRes?.content?.[0]?.text || JSON.stringify(mcpRes);
      sendUpdate(sessionId, {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: `MCP history:\n${summary}` },
      });
      sendResult(id, { stopReason: 'end_turn' });
      return;
    }

    // Default echo reply with Markdown + metadata
    const metaBits = [];
    if (resources.length) metaBits.push(`files:[${resources.join(',')}]`);
    if (imageCount > 0) metaBits.push(`images:${imageCount}`);
    const suffix = metaBits.length ? ` (${metaBits.join(' ')})` : '';
    const reply = `**Mock reply** [${state.model}]: ${text}${suffix}`;

    sendUpdate(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: reply },
    });
    sendUpdate(sessionId, {
      sessionUpdate: 'usage_update',
      used: 1200,
      size: state.model === 'gemini-4-carbon-high' ? 256000 : 128000,
    });
    sendResult(id, { stopReason: 'end_turn' });
  } catch (err) {
    sendUpdate(sessionId, {
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: `Mock agent error: ${err instanceof Error ? err.message : String(err)}` },
    });
    sendResult(id, { stopReason: 'end_turn' });
  }
}

/** Copies the transcript of Claude Code, if there is one, as the real adapter does. */
function forkSession(source) {
  const id = randomUUID();
  const root = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(process.env.HOME ?? '', '.claude'), 'projects');
  for (const folder of existsSync(root) ? readdirSync(root) : []) {
    const file = path.join(root, folder, `${source}.jsonl`);
    if (existsSync(file)) writeFileSync(path.join(root, folder, `${id}.jsonl`), readFileSync(file, 'utf8').replaceAll(source, id));
  }
  return id;
}

function handleMessage(msg) {
  // Response to an outgoing request (e.g. session/request_permission)
  if (msg.id !== undefined && !msg.method) {
    const pending = pendingClientResponses.get(msg.id);
    if (pending) {
      pendingClientResponses.delete(msg.id);
      if (msg.error) pending.reject(new Error(msg.error.message || 'Client RPC error'));
      else pending.resolve(msg.result || {});
    }
    return;
  }

  const { id, method, params = {} } = msg;

  if (method === 'initialize') {
    clientCapabilities = params.clientCapabilities ?? {};
    sendResult(id, {
      protocolVersion: 1,
      agentCapabilities: {
        loadSession: true,
        sessionCapabilities: { resume: true, load: true, ...(worldSettings().agentCannotFork ? {} : { fork: {} }) },
      },
      agentInfo: { name: 'mock-acp-agent', version: '1.0.0' },
    });
    return;
  }

  // Harnesses delete old sessions; one with such an id is always gone.
  if (String(params.sessionId).startsWith('gone') && /^session\/(resume|load|fork)$/.test(method)) {
    sendError(id, -32000, 'Session not found');
    return;
  }

  if (/^session\/(new|resume|load|fork)$/.test(method)) {
    const sid =
      (method === 'session/resume' || method === 'session/load') && typeof params.sessionId === 'string'
        ? params.sessionId
        : method === 'session/fork'
          ? forkSession(params.sessionId)
          : `mock_sess_${nextSessionCounter++}`;
    const mcpServers = Array.isArray(params.mcpServers) ? params.mcpServers : [];
    const mcpUrl = mcpServers[0]?.url || null;
    const prev = sessions.get(sid);
    const state = prev || {
      sessionId: sid,
      model: MODELS[0].modelId,
      mode: process.env.INITIAL_AGENT_MODE ?? 'default',
      mcpUrl,
      cancelled: false,
    };
    if (method === 'session/fork') state.forkOf = params.sessionId;
    state.cwd = typeof params.cwd === 'string' ? params.cwd : process.cwd();
    state.mcpUrl = mcpUrl || state.mcpUrl;
    state.mcpServers = mcpServers;
    state.options = params._meta?.claudeCode?.options ?? null;
    sessions.set(sid, state);

    sendResult(id, {
      sessionId: sid,
      models: {
        currentModelId: state.model,
        availableModels: MODELS,
      },
      modes: {
        currentModeId: state.mode,
        availableModes: MODES,
      },
    });

    const { agentGreeting } = worldSettings();
    if (agentGreeting) say(sid, agentGreeting);

    // Push slash commands shortly after session creation
    setTimeout(() => {
      sendUpdate(sid, {
        sessionUpdate: 'available_commands_update',
        availableCommands: SLASH_COMMANDS,
      });
    }, 15);
    return;
  }

  if (method === 'session/set_model') {
    const state = sessions.get(params.sessionId);
    if (state && typeof params.modelId === 'string') {
      state.model = params.modelId;
    }
    sendResult(id, {});
    return;
  }

  if (method === 'session/set_mode') {
    const state = sessions.get(params.sessionId);
    if (state && typeof params.modeId === 'string') {
      state.mode = params.modeId;
    }
    sendResult(id, {});
    return;
  }

  if (method === 'session/cancel') {
    const state = sessions.get(params.sessionId);
    if (state) state.cancelled = true;
    if (id !== undefined) sendResult(id, {});
    return;
  }

  if (method === 'session/prompt') {
    void runPrompt(id, params);
    return;
  }

  if (id !== undefined) {
    sendError(id, -32601, `Method not found: ${method}`);
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    handleMessage(JSON.parse(trimmed));
  } catch {
    // ignore malformed input
  }
});
