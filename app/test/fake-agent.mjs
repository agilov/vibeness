/**
 * An agent that speaks ACP and does what the message says:
 * `count <n> <ms>`, `ask`, `title <words>` (names the chat), `tool <name> <json>`, `context`, `remember`,
 * `storm <n>`, `env <name>…`, `crash`, `wants <tool>` (asks for a tool of Vibeness), `plan`, `edit <path>`, `run <command>`,
  * `codex <server> <tool>` (asks as Codex does),
 * `leave-running <log> <command>` (it runs on, and has left the agent behind) and `hold <command>` (below the agent), both really,
 * `next <words>` (thinks that the user will say this, after its answer),
 * `fill <used> <size>` (how full its memory is),
 * `propose` (a plan that waits for a yes, and is changed after comments), `document <path>` (a plan as Antigravity writes it),
 * `permit codex|edit|plan|command <path>` (asks as Codex or Claude Code does, before it does nothing),
 * `write <path> <text>` (really does, and says which file), `shell <path> <text>` (does it with a command), `look` (at the picture that was sent), `team` (two subagents, the second asks), `args`, `show <markdown>` (says it, `\n` is a new line), `think <words>`, `cwd`, `about <tool>` (its description), `leave <tool> <json>` (calls it and does not wait for the answer); anything else is repeated.
 *
 * `--memory <file>` keeps sessions, `--memory-in <variable>` in the folder it names, as a login does, `--can resume,load,fork` says how to go on with one, `--breaks resume,load` fails at it,
 * `--offers config` or `--offers old` has models and modes, in the way of today or the one before; the model `broken`
 * cannot be set. `settings` says what is set.
 * `--modes <a>,<b>` gives them other names; the first is the one it begins with. `session` repeats how it was started. `--asks agy`
 * asks for tools (`wants`) as Antigravity does. `--commands <n>` offers so many more.
 * `--slow <ms>` takes that long for every message while it loads.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const option = (name) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : '');
const at = process.env[option('memory-in')];
const memory = at ? `${at}/memory.json` : option('memory');
const can = option('can').split(',').filter(Boolean);
const breaks = option('breaks').split(',');
/** What the user has said, by session. */
const sessions = memory && existsSync(memory) ? JSON.parse(readFileSync(memory, 'utf8')) : {};
const known = {};

const offers = option('offers');
const MODELS = ['small', 'big', 'broken'];
const MODES = (option('modes') || 'ask,free').split(',');
const set = { model: 'small', effort: 'low', mode: MODES[0] };
const select = (id, category, values) => ({ id, name: id, category, type: 'select', currentValue: set[id], options: values.map((value) => ({ value, name: value.toUpperCase() })) });
const configOptions = () => [select('model', 'model', MODELS), select('effort', 'thought_level', ['low', 'high']), select('mode', 'mode', MODES)];
const offer = () =>
  offers === 'config'
    ? { configOptions: configOptions() }
    : offers === 'old'
      ? {
          models: { currentModelId: set.model, availableModels: MODELS.map((modelId) => ({ modelId, name: modelId.toUpperCase() })) },
          modes: { currentModeId: set.mode, availableModes: MODES.map((id) => ({ id, name: id.toUpperCase() })) },
        }
      : {};

const say = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const answers = new Map();
let mcp = null;
let begun = {};
/** Every agent is told in its own way which tools it has. */
const mcpOf = ({ mcpServers, _meta }) =>
  mcpServers?.[0]?.url ?? _meta?.claudeCode?.options?.mcpServers?.vibeness?.url ?? JSON.parse(process.env.CODEX_CONFIG ?? '{}').mcp_servers?.vibeness?.url;
let cancelled = false;
let prompts = 0;

const update = (sessionId, u) => say({ method: 'session/update', params: { sessionId, update: u } });

async function askFor(sessionId, toolCall) {
  const id = `ask-${prompts}-${toolCall.toolCallId}`;
  const options = [{ optionId: 'always', name: 'Always', kind: 'allow_always' }, { optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Deny', kind: 'reject_once' }];
  say({ id, method: 'session/request_permission', params: { sessionId, toolCall, options } });
  return (await new Promise((r) => answers.set(id, r))).outcome;
}

/** As `claude-agent-acp` does it: each has a session of its own, and the calls that start them are not shown. */
async function team(sessionId, write) {
  const told = (session, from, to, messageId, text) =>
    update(session, { sessionUpdate: 'session_message', messageId, senderSessionId: from, recipientSessionId: to, content: [{ type: 'text', text }] });
  for (const [sub, title] of [['sub-1', 'Read the docs'], ['sub-2', 'Try it']]) {
    update(sessionId, { sessionUpdate: 'subagent_update', sessionId: sub, title, state: { state: 'running' } });
    told(sessionId, sessionId, sub, `to-${sub}`, `${title} and report`);
    told(sub, sessionId, sub, `to-${sub}`, `${title} and report`);
  }
  update('sub-1', { sessionUpdate: 'tool_call', toolCallId: 'read', title: 'Read README.md', kind: 'read', status: 'completed', rawInput: { path: 'README.md' }, rawOutput: 'text' });
  update('sub-1', { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'The docs are **short**.' } });
  update('sub-1', { sessionUpdate: 'usage_update', used: 5, size: 10 });
  told(sessionId, 'sub-1', sessionId, 'from-sub-1', 'They are short.');
  update(sessionId, { sessionUpdate: 'subagent_update', sessionId: 'sub-1', state: { state: 'idle', stopReason: 'end_turn' } });
  const { optionId } = await askFor('sub-2', { toolCallId: 'try', title: 'Run the tests' });
  update(sessionId, { sessionUpdate: 'subagent_update', sessionId: 'sub-2', state: { state: 'idle', stopReason: optionId === 'yes' ? 'end_turn' : 'error', error: 'Not allowed' } });
  write('Both are back.');
}

async function turn(sessionId, prompt) {
  prompts++;
  cancelled = false;
  const contexts = prompt.filter((p) => p.type === 'text' && /^<(context|earlier)/.test(p.text));
  const text = prompt.filter((p) => p.type === 'text' && !contexts.includes(p)).map((p) => p.text).join('').trim();
  known[sessionId].push(text);
  sessions[sessionId] = known[sessionId];
  if (memory) writeFileSync(memory, JSON.stringify(sessions));
  const write = (t) => update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } });
  const [word, ...rest] = text.split(' ');
  if (word === 'count') {
    for (let i = 1; i <= Number(rest[0]) && !cancelled; i++) {
      write(`${i} `);
      await sleep(Number(rest[1] ?? 0));
    }
  } else if (word === 'ask') {
    const id = `ask-${prompts}`;
    const options = [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Deny', kind: 'reject_once' }];
    say({ id, method: 'session/request_permission', params: { sessionId, toolCall: { title: 'Run a command' }, options } });
    const { outcome } = await new Promise((r) => answers.set(id, r));
    write(`You said ${outcome.optionId ?? 'nothing'}`);
  } else if (word === 'tools' || word === 'tool') {
    const call = async (method, params) => (await (await fetch(mcp, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()).result;
    if (word === 'tools') write((await call('tools/list')).tools.map((t) => t.name).join(' ') || 'none');
    else {
      update(sessionId, { sessionUpdate: 'tool_call', toolCallId: `t${prompts}`, title: rest[0], status: 'pending' });
      const { content } = await call('tools/call', { name: rest[0], arguments: JSON.parse(rest.slice(1).join(' ') || '{}') });
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: `t${prompts}`, status: 'completed', content: [{ type: 'content', content: content[0] }] });
      write(content.map((c) => (c.type === 'image' ? `${c.mimeType}, ${Buffer.from(c.data, 'base64').length} bytes. ` : c.text)).join(''));
    }
  } else if (word === 'storm') {
    let failed = 0;
    for (let i = 0; i < Number(rest[0]); i++) {
      await fetch(mcp, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: i, method: 'tools/list' }) }).then((r) => r.ok || failed++, () => failed++);
      await sleep(4);
    }
    write(`${rest[0]} calls, ${failed} failed`);
  } else if (word === 'context') write(contexts.map((p) => p.text).join('\n') || 'none');
  else if (word === 'blocks') write(prompt.map((p) => `${p.type}:${p.text ?? p.name ?? p.resource?.uri ?? p.mimeType}`).join(' | '));
  else if (word === 'settings') write(`${set.model} ${set.effort} ${set.mode}`);
  else if (word === 'mode') {
    set.mode = rest[0];
    update(sessionId, { sessionUpdate: 'current_mode_update', currentModeId: set.mode });
    write('changed');
  } else if (word === 'title') {
    // As Claude Code and Codex do it, when their small model has thought of one.
    update(sessionId, { sessionUpdate: 'session_info_update', title: rest.join(' ') });
    write('named');
  } else if (word === 'remember') write(known[sessionId].join('|'));
  else if (word === 'env') write(rest.map((name) => process.env[name] ?? '-').join(' '));
  else if (word === 'session') write(JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), ...begun, codex: JSON.parse(process.env.CODEX_CONFIG ?? 'null'), mode: set.mode }));
  else if (word === 'args') write(process.argv.slice(3).join(' '));
  else if (word === 'wants') {
    const outcome = await askFor(sessionId, {
      toolCallId: `t${prompts}`,
      title: rest[0],
      ...(option('asks') === 'agy' ? { name: 'call_mcp_tool', rawInput: { ServerName: rest[1] ?? 'vibeness', ToolName: rest[0] } } : { _meta: { claudeCode: { toolName: `mcp__${rest[1] ?? 'vibeness'}__${rest[0]}` } } }),
    });
    write(`You said ${outcome.optionId ?? 'nothing'}`);
  } else if (word === 'propose' || text.startsWith('My comments on the plan:')) {
    // As Claude Code and Codex: they ask, and after a no they wait for what is wrong.
    const plan = `# The plan\n\n1. Look at [the shop](/elsewhere/shop.js)\n2. ${word === 'propose' ? 'Change it' : 'Change it with care'}\n\n\`\`\`sh\nnpm test\n\`\`\`\n`;
    const { optionId } = await askFor(sessionId, { toolCallId: `t${prompts}`, title: 'Approve Plan', kind: 'switch_mode', rawInput: { plan, planFilePath: '/plans/one.md' } });
    write(optionId === 'no' ? 'Then not.' : 'I begin.');
  } else if (word === 'document') {
    // As Antigravity: a file that waits for the user, and the answer is over.
    writeFileSync(rest[0], `# The document\n\n- First ${rest[1] ?? 'thing'}\n- Second thing\n`);
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: `t${prompts}`, title: 'Write implementation_plan.md', name: 'write_file', kind: 'edit', status: 'completed', rawInput: { Path: rest[0], ArtifactMetadata: { RequestFeedback: true, UserFacing: true } } });
    write('I have written a plan.');
  } else if (word === 'permit') {
    const toolCallId = `t${prompts}`;
    const [how, file] = rest;
    const known = {
      // It names the files only in the call that it has announced.
      codex: { title: 'Editing files', kind: 'edit', content: [{ type: 'diff', path: file, oldText: 'one\ntwo\nthree\n', newText: 'one\n2\nthree\n' }] },
      edit: { title: `Edit ${file}`, kind: 'edit', rawInput: { file_path: file, old_string: 'let a = 1;\nlet b = 2;', new_string: 'let a = 1;\nlet b = 3;', replace_all: true } },
      plan: { title: 'Approve Plan', kind: 'switch_mode', rawInput: { plan: '# The plan\n\n1. Look\n2. Change' } },
      command: { title: 'npm test', kind: 'execute', rawInput: { command: 'npm test\nnpm run lint', description: 'Runs the tests' } },
    }[how];
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId, status: 'pending', ...known });
    const { optionId } = await askFor(sessionId, how === 'codex' ? { toolCallId, title: 'Edit files', kind: 'edit' } : { toolCallId, ...known });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: optionId === 'no' ? 'failed' : 'completed' });
    await sleep(1_500);
    write(`You said ${optionId ?? 'nothing'}`);
  } else if (word === 'codex') {
    // As Codex does it: the question names a call that was announced before, and nothing else.
    const [server, tool] = rest;
    const toolCallId = `t${prompts}`;
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId, title: `${server}: ${tool}`, kind: 'execute', status: 'in_progress', rawInput: { server, tool, arguments: { text: 'x' } } });
    const id = `ask-${prompts}`;
    const options = [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Cancel', kind: 'reject_once' }];
    say({ id, method: 'session/request_permission', params: { sessionId, toolCall: { toolCallId, kind: 'execute', status: 'pending' }, _meta: { is_mcp_tool_approval: rest[2] !== 'lies' }, options } });
    const { outcome } = await new Promise((r) => answers.set(id, r));
    write(`You said ${outcome.optionId ?? 'nothing'}`);
  } else if (word === 'plan') {
    for (const at of [0, 1, 2]) {
      update(sessionId, { sessionUpdate: 'plan', entries: ['Look', 'Change', 'Check'].map((content, i) => ({ content, status: i < at ? 'completed' : i === at ? 'in_progress' : 'pending' })) });
      await sleep(30);
    }
    write('Planned.');
  } else if (word === 'edit') {
    const toolCallId = `t${prompts}`;
    update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Let me change that.' } });
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId, title: `Edit ${rest[0]}`, name: 'Edit', kind: 'edit', status: 'pending', rawInput: { file_path: rest[0] } });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed', content: [{ type: 'diff', path: rest[0], oldText: 'const a = 1;', newText: 'const a = 2;' }] });
    write('Changed **one** line:\n\n```ts\nconst a = 2;\n```\n\n| File | Lines |\n| --- | --- |\n| ' + rest[0] + ' | 1 |\n');
  } else if (word === 'cwd') write(process.cwd());
  else if (word === 'about') {
    const { result } = await (await fetch(mcp, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })).json();
    write(result.tools.find((t) => t.name === rest[0])?.description ?? 'none');
  } else if (word === 'leave') {
    // As an agent that gives up on a tool.
    await fetch(mcp, { method: 'POST', signal: AbortSignal.timeout(600), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: rest[0], arguments: JSON.parse(rest.slice(1).join(' ')) } }) }).catch(() => {});
    write('I go on without it.');
  } else if (word === 'show') {
    write(rest.join(' ').replaceAll('\\n', '\n'));
  } else if (word === 'think') {
    update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: rest.join(' ') } });
    write('Thought about it.');
  } else if (word === 'write' || word === 'shell') {
    // No real one is that quick.
    await sleep(1_000);
    const how = word === 'write' ? { title: `Write ${rest[0]}`, kind: 'edit', rawInput: { file_path: rest[0] } } : { title: 'make', kind: 'execute', rawInput: { command: 'make' } };
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: `t${prompts}`, status: 'completed', ...how });
    writeFileSync(rest[0], `${rest.slice(1).join(' ')}\n`);
    write(`Wrote ${rest[0]}`);
  } else if (word === 'run') {
    const toolCallId = `t${prompts}`;
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId, title: rest.join(' '), kind: 'execute', status: 'in_progress', rawInput: { command: rest.join(' ') } });
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'failed', rawOutput: 'exit code 1' });
    write('It failed.');
  } else if (word === 'look') {
    const texts = prompt.filter((p) => p.type === 'resource').map((p) => `${p.resource.uri}: ${p.resource.text}`);
    if (texts.length > 0) return write(texts.join('\n'));
    const picture = prompt.find((p) => p.type === 'image');
    write(picture ? `${picture.mimeType}, ${Buffer.from(picture.data, 'base64').length} bytes` : 'no picture');
  } else if (word === 'leave-running' || word === 'hold') {
    const [command, log] = word === 'hold' ? [rest.join(' '), null] : [rest.slice(1).join(' '), rest[0]];
    const said = log ? `nohup ${command} > '${log}' 2>&1 &` : command;
    // The way of Claude Code, which has something of its own around it.
    const child = spawn('/bin/sh', ['-c', log ? said : `true && eval '${said}'`], { stdio: 'ignore' });
    // A server of tools is nobody's command.
    spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)', 'a-tool-server'], { stdio: 'ignore' });
    if (log) await new Promise((r) => child.on('close', r));
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId: `t${prompts}`, title: said, kind: 'execute', status: 'completed', rawInput: { command: said } });
    write('It runs.');
  } else if (word === 'fill') {
    update(sessionId, { sessionUpdate: 'usage_update', used: Number(rest[0]), size: Number(rest[1]) });
    write('Filled.');
  } else if (word === 'team') await team(sessionId, write);
  else if (word === 'crash') process.exit(3);
  else write(`${text} (${prompts})`);
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  const { id, method, params, result } = JSON.parse(line);
  if (!method) return answers.get(id)?.(result);
  if (method === 'initialize')
    say({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: can.includes('load'), sessionCapabilities: { ...(can.includes('resume') && { resume: {} }), ...(can.includes('fork') && { fork: {} }) } } } });
  else if (method === 'session/new') {
    begun = params;
    mcp = mcpOf(params);
    const sessionId = `s${Object.keys(sessions).length + 1}`;
    known[sessionId] = [];
    say({ id, result: { sessionId, ...offer() } });
    update(sessionId, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: 'Make room', input: { hint: 'what to keep' } }, { name: 'review' }, ...Array.from({ length: Number(option('commands') || 0) }, (_, i) => ({ name: `more-${i}`, description: `Does the thing number ${i}` }))] });
  } else if (method === 'session/fork') {
    if (breaks.includes('fork') || !sessions[params.sessionId]) return say({ id, error: { code: -32000, message: 'Cannot fork' } });
    mcp = params.mcpServers[0]?.url;
    const sessionId = `${params.sessionId}-copy`;
    known[sessionId] = [...sessions[params.sessionId]];
    say({ id, result: { sessionId, ...offer() } });
  } else if (method === 'session/resume' || method === 'session/load') {
    const how = method.slice('session/'.length);
    const { sessionId } = params;
    if (!can.includes(how) || breaks.includes(how) || !sessions[sessionId]) return say({ id, error: { code: -32000, message: `Cannot ${how}` } });
    mcp = mcpOf(params);
    known[sessionId] = sessions[sessionId];
    if (how === 'load')
      for (const text of sessions[sessionId]) {
        update(sessionId, { sessionUpdate: 'user_message_chunk', content: { type: 'text', text } });
        update(sessionId, { sessionUpdate: 'tool_call', toolCallId: 'old', title: 'old', status: 'completed' });
        update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `replayed ${text}` } });
        await sleep(Number(option('slow') || 0));
      }
    say({ id, result: how === 'load' && !offers ? null : offer() });
  } else if (method === 'session/set_config_option' || method === 'session/set_model' || method === 'session/set_mode') {
    const [name, value] = method.endsWith('option') ? [params.configId, params.value] : method.endsWith('model') ? ['model', params.modelId] : ['mode', params.modeId];
    if (value === 'broken') return say({ id, error: { code: -32000, message: 'Not in your plan' } });
    set[name] = value;
    say({ id, result: method.endsWith('option') ? { configOptions: configOptions() } : {} });
  } else if (method === 'session/cancel') cancelled = true;
  else if (method === 'session/prompt') {
    await turn(params.sessionId, params.prompt);
    say({ id, result: { stopReason: cancelled ? 'cancelled' : 'end_turn' } });
    const [word, ...rest] = (params.prompt.findLast((p) => p.type === 'text')?.text ?? '').split(' ');
    if (word === 'next') update(params.sessionId, { sessionUpdate: 'prompt_suggestions_update', suggestions: [{ prompt: [{ type: 'text', text: rest.join(' ') }] }] });
  }
});
