import { compact, MOST } from './asked.ts';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CHIP, type AskOption, type Chat, type ChatEvent, type Diff, type Message, type Opening, type Option, type PlanEntry, type Rpc, type SubagentState, beginningOf, mayTitle, wordsOf } from './chat.ts';

type Row = Record<string, any>;

const line = (message: Row) => JSON.stringify({ jsonrpc: '2.0', ...message });

/**
 * What the core has to do now, given the journal and nothing else. That is why a new core can take over in the
 * middle of anything: it reads the journal and asks this.
 */
export function nextStep(chat: Chat, newRun: () => string, session: (run: string) => { mcpServers: unknown[]; _meta?: object }): ChatEvent | null {
  const { run, waiting } = chat;
  if (!run) return waiting.length > 0 ? { type: 'start', run: newRun() } : null;
  const id = run.sent + 1;
  if (run.sent === 0) {
    const params = { protocolVersion: 1, clientCapabilities: { subagents: {}, session: { promptSuggestions: {} } }, clientInfo: { name: 'vibeness', version: '0.0.1' } };
    return { type: 'out', what: 'initialize', line: line({ id, method: 'initialize', params }) };
  }
  if (!run.ready) return null;
  if (!run.session) {
    if (run.opening) return null;
    const before = chat.copyOf ?? chat.session;
    const how = (before && run.can[0]) || 'new';
    const params = { ...(how !== 'new' && { sessionId: before }), cwd: chat.folder, ...(chat.folders.length > 0 && { additionalDirectories: chat.folders }), ...session(run.id) };
    return { type: 'out', what: 'session', how, line: line({ id, method: `session/${how}`, params }) };
  }
  // The next message is for the model that was chosen for it.
  if (run.setting) return null;
  const mode = chat.options.find((o) => o.kind === 'mode');
  const offers = (o: Option, value: string) => o.choices.some((c) => c.id === value);
  if (run.mode !== null) {
    // Nothing is said to an agent that could do more than it may.
    if (!run.offered || !mode || !offers(mode, run.mode) || (mode.current !== run.mode && mode.refused))
      return { type: 'gone', reason: 'This agent cannot be told to ask before it does something', fails: true };
    if (mode.current !== run.mode) return setOption(chat, mode, run.mode);
  }
  const option = chat.options.find((o) => {
    const want = chat.wants[o.id];
    return want !== undefined && !(o === mode && run.mode !== null) && run.told[o.id] !== want && offers(o, want);
  });
  if (option) return setOption(chat, option, chat.wants[option.id]!);
  if (run.working || waiting.length === 0) return null;
  const message = chat.messages.find((m) => m.id === waiting[0])!;
  const prompt = [
    ...(chat.untold ? earlier(chat.messages.filter((m) => !waiting.includes(m.id))) : []),
    ...(message.context ?? []).map((c) => words(`<context from="${c.feature}">\n${c.text}\n</context>`)),
    ...promptOf(message, chat.folder),
  ];
  return {
    type: 'out',
    what: 'prompt',
    user: message.id,
    line: line({ id, method: 'session/prompt', params: { sessionId: run.session, prompt } }),
  };
}

const words = (text: string) => ({ type: 'text', text });

const MOST_EARLIER = 14;
/** Of a longer one, the beginning says what it was about and the end what came of it. */
const [BEGINNING, END] = [400, 1_200];

/** The end of what was said, for an agent that has lost its session. */
function earlier(messages: Message[]): object[] {
  const said = messages.slice(-MOST_EARLIER).flatMap((m) => {
    const text = wordsOf(m).trim();
    return text ? [`${m.role === 'user' ? 'User' : 'You'}: ${text.length > BEGINNING + END ? `${text.slice(0, BEGINNING)}\n[…]\n${text.slice(-END)}` : text}`] : [];
  });
  if (said.length === 0) return [];
  return [words(`<earlier note="This conversation goes on in a new session. This is the end of what was said in it before, for you to know.">\n${said.join('\n\n').replace(/<(\/?)earlier/gi, '‹$1earlier')}\n</earlier>`)];
}

/** The text with everything in it where the user has put it. What is described at length comes at the end. */
function promptOf({ parts, chips = [] }: Message, folder: string): object[] {
  const text = parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
  const blocks: object[] = [];
  const notes: string[] = [];
  let said = '';
  const flush = () => {
    if (said) blocks.push(words(said));
    said = '';
  };
  text.split(CHIP).forEach((piece, i) => {
    const chip = i > 0 ? chips[i - 1] : undefined;
    if (chip?.kind === 'note') {
      notes.push(`<attached name="${chip.name}">\n${chip.text}\n</attached>`);
      said += `[${chip.name}]`;
    } else if (chip) {
      flush();
      if (chip.kind === 'path') blocks.push({ type: 'resource_link', uri: pathToFileURL(path.resolve(folder, chip.path)).href, name: chip.path, ...(chip.folder && { mimeType: 'inode/directory' }) });
      else if (chip.type.startsWith('image/')) blocks.push({ type: 'image', mimeType: chip.type, data: `${FILE}${chip.id}` });
      else if (chip.type !== 'text/plain') blocks.push({ type: 'resource_link', uri: `${FILE}${chip.id}`, name: chip.name });
      else blocks.push({ type: 'resource', resource: { uri: `attachment:///${encodeURIComponent(chip.name)}`, mimeType: chip.type, text: `${FILE}${chip.id}` } });
    }
    said += piece;
  });
  flush();
  return [...blocks, ...(notes.length > 0 ? [words(notes.join('\n'))] : [])];
}

/** In the journal a file is only named; it is filled in on the way to the agent. */
const FILE = 'vibeness-file:';
export const fillIn = (line: string, read: (id: string) => Buffer, addressOf: (id: string) => string): string =>
  line.replace(/"(data|text|uri)":"vibeness-file:([0-9a-f]{32})"/g, (whole, key: string, id: string) => {
    try {
      if (key === 'uri') return `"uri":${JSON.stringify(addressOf(id))}`;
      return `"${key}":${JSON.stringify(read(id).toString(key === 'data' ? 'base64' : 'utf8'))}`;
    } catch {
      // Somebody has written just that, or the file was deleted.
      return whole;
    }
  });

function setOption(chat: Chat, option: Option, value: string): ChatEvent {
  const { sent, session } = chat.run!;
  const params = {
    config: { configId: option.id, value },
    model: { modelId: value },
    mode: { modeId: value },
  }[option.via];
  const method = option.via === 'config' ? 'session/set_config_option' : `session/set_${option.via}`;
  return { type: 'out', what: 'option', name: option.id, value, line: line({ id: sent + 1, method, params: { sessionId: session, ...params } }) };
}

export const cancel = (chat: Chat): ChatEvent => ({
  type: 'out',
  what: 'cancel',
  line: line({ method: 'session/cancel', params: { sessionId: chat.run?.session } }),
});

export const answerAsk = (rpc: Rpc, option: string | null): ChatEvent => ({
  type: 'out',
  what: 'answer',
  rpc,
  option: option ?? undefined,
  line: line({ id: rpc, result: { outcome: option ? { outcome: 'selected', optionId: option } : { outcome: 'cancelled' } } }),
});

/** `free`: may be used without a question. `refuse`: the agent should not even have it. */
export type Judgement = 'free' | 'ask';

/** What a line of the agent means. `judge` says what becomes of a tool that the agent asks for. */
export function readLine(chat: Chat, raw: string, judge: (toolCall: Row) => Judgement = () => 'ask'): ChatEvent[] {
  let msg: Row;
  try {
    msg = JSON.parse(raw);
  } catch {
    return []; // Some agents print logs here.
  }
  if (!msg || typeof msg !== 'object') return [];

  if (msg.id !== undefined && !msg.method) {
    const call = chat.run?.calls[String(msg.id)];
    const error: string | undefined = msg.error && String(msg.error.message ?? 'The agent failed');
    if (call === 'prompt') return [{ type: 'turn-end', error }];
    if (call === 'option') {
      const option = chat.run!.setting!;
      if (error) return [{ type: 'option-refused', option, reason: error }];
      return [...readOptions(msg.result ?? {}, chat), { type: 'option-set', option, value: chat.run!.told[option]! }];
    }
    const how = chat.run?.opening;
    if (call === 'session' && error && how && how !== 'new') return [{ type: 'session-failed', how }];
    if (error) return [{ type: 'gone', reason: error }];
    if (call === 'initialize') return [{ type: 'ready', can: waysToGoOn(msg.result?.agentCapabilities ?? {}, chat.copyOf !== null) }];
    if (call === 'session') {
      // Only a new session has to say its name.
      const id = msg.result?.sessionId ?? (how === 'new' || how === 'fork' ? null : chat.session);
      // What was said from now on would be in the conversation of somebody else.
      if (how === 'fork' && (!id || id === chat.copyOf)) return [{ type: 'session-failed', how }];
      if (!id) return [{ type: 'gone', reason: 'The agent gave no session' }];
      return [{ type: 'session', id: String(id) }, ...readOptions(msg.result ?? {}, chat)];
    }
    return [];
  }
  const session = msg.params?.sessionId;
  const of: string | undefined = chat.subagents.some((a) => a.id === session) ? session : undefined;
  if (msg.method === 'session/request_permission') {
    // What has not changed since the call was announced need not be said again: Codex names only its id.
    const said: Row = msg.params?.toolCall ?? {};
    const parts = (of ? chat.subagents.find((a) => a.id === of)!.messages : chat.messages).flatMap((m) => m.parts);
    const known = parts.findLast((p) => p.type === 'tool' && p.id === said.toolCallId);
    const call: Row = { ...(known?.type === 'tool' && { title: known.title, kind: known.kind, rawInput: known.input }), ...said, _meta: { ...said._meta, ...msg.params?._meta } };
    const options: AskOption[] = rows(msg.params?.options)
      .map((o) => ({ id: String(o.optionId), name: String(o.name ?? o.optionId), kind: o.kind }))
      // What is allowed once and for all would hold for whatever a page asks for later.
      .filter((o) => !(chat.from && o.kind === 'allow_always'));
    const once = options.find((o) => o.kind === 'allow_once');
    if (once && judge(call) === 'free') return [answerAsk(msg.id, once.id)];
    return [{ type: 'ask', rpc: msg.id, title: text(call.title) ?? text(call.name) ?? 'Permission', kind: text(call.kind), input: short(call.rawInput ?? call.args), diffs: readOutput(said).diffs ?? (known?.type === 'tool' ? known.diffs : undefined), files: filesOf(said) ?? (known?.type === 'tool' ? known.files : undefined), options, of }];
  }
  // While it loads a session, the agent repeats what is in the journal already.
  if (msg.method === 'session/update' && chat.run?.opening === 'load') return [];
  if (msg.method === 'session/update') {
    const update: Row = msg.params?.update ?? {};
    if (update.sessionUpdate === 'subagent_update' || update.sessionUpdate === 'session_message') return readSubagent(update, chat, of ?? null);
    // Its model and its memory are not those of the chat.
    const events = readUpdate(update, chat);
    if (of === undefined) return events;
    return events.flatMap((e) => (e.type === 'text' || e.type === 'thought' || e.type === 'tool' || e.type === 'plan' ? [{ ...e, of }] : []));
  }
  // A request that nobody answers would keep the agent waiting for ever.
  if (msg.id !== undefined)
    return [{ type: 'out', what: 'refuse', line: line({ id: msg.id, error: { code: -32601, message: 'Not supported' } }) }];
  return [];
}

const waysToGoOn = ({ loadSession, sessionCapabilities: session = {} }: Row, isCopy: boolean): Opening[] => isCopy ? (session.fork ? ['fork'] : []) : [
  ...(session.resume ? (['resume'] as const) : []),
  ...(loadSession || session.load ? (['load'] as const) : []),
];

const KINDS: Record<string, Option['kind']> = { model: 'model', mode: 'mode', thought_level: 'effort', reasoning_effort: 'effort', effort: 'effort' };

/** Some agents describe models and modes apart, some as options, and some do both. Then the older way counts, as it is complete. */
function readOptions({ models, modes, configOptions }: Row, chat: Chat): ChatEvent[] {
  if (!models && !modes && !configOptions) return [];
  const own = (via: Option['via'], kind: 'model' | 'mode', current: unknown, choices: Option['choices']): Option[] =>
    choices.length > 0 ? [{ id: kind, kind, name: kind === 'model' ? 'Model' : 'Mode', choices, current: String(current ?? ''), via }] : [];
  const old = [
    ...(models ? own('model', 'model', models.currentModelId, rows(models.availableModels).map((m: Row) => ({ id: String(m.modelId), name: String(m.name), about: m.description }))) : chat.options.filter((o) => o.via === 'model')),
    ...(modes ? own('mode', 'mode', modes.currentModeId, rows(modes.availableModes).map((m: Row) => ({ id: String(m.id), name: String(m.name), about: m.description }))) : chat.options.filter((o) => o.via === 'mode')),
  ];
  const config: Option[] = rows(configOptions)
    .filter((o: Row) => Array.isArray(o.options))
    .map((o: Row) => ({
      id: String(o.id),
      kind: KINDS[o.category] ?? KINDS[o.id] ?? 'other',
      name: String(o.name ?? o.id),
      // They may come in groups.
      choices: rows(o.options).flatMap((c) => rows(c.options ?? [c])).map((c: Row) => ({ id: String(c.value), name: String(c.name ?? c.value), about: c.description })),
      current: String(o.currentValue ?? ''),
      via: 'config',
    }));
  const modern = configOptions ? config : chat.options.filter((o) => o.via === 'config');
  // Setting a mode as an option is the same for all agents that offer it, and tells what else it changes.
  const kept = old.filter((o) => o.kind === 'model' || !modern.some((m) => m.kind === o.kind));
  const order = ['model', 'effort', 'mode', 'other'];
  const options = [...kept, ...modern.filter((m) => !kept.some((o) => o.kind === m.kind && m.kind !== 'other'))];
  return [{ type: 'options', options: options.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)) }];
}

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value : undefined);
const rows = (value: unknown): Row[] => (Array.isArray(value) ? value.filter((x) => x && typeof x === 'object') : []);

/** Whole files go through tools. Nobody reads them to the end here, and the journal keeps everything. */
export const cut = (value: string) => (value.length > MOST ? `${value.slice(0, MOST)}…` : value);
export function short(value: unknown): any {
  if (typeof value === 'string') return cut(value);
  if (Array.isArray(value)) return [...value.slice(0, 200).map(short), ...(value.length > 200 ? [`… and ${value.length - 200} more`] : [])];
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, short(inner)]));
  return value;
}

/** Which files a call is about, as far as it says so. */
const filesOf = ({ locations }: Row): string[] | undefined => {
  const files = [...new Set(rows(locations).flatMap((l) => text(l.path) ?? []))];
  return files.length > 0 ? short(files) : undefined;
};

/** What a tool has given back: the text for people if there is one, and changes of files. */
function readOutput({ rawOutput, content }: Row): { output?: string; diffs?: Diff[] } {
  const diffs = rows(content).filter((c) => c.type === 'diff' && text(c.path)).map((c): Diff => compact(c.path, text(c.oldText), text(c.newText)));
  const texts = rows(content).flatMap((c) => text((c.type === 'content' ? c.content : c)?.text) ?? []);
  const raw = rawOutput?.output ?? rawOutput;
  const output = texts.length > 0 ? texts.join('\n') : raw === undefined || raw === null ? undefined : typeof raw === 'string' ? raw : JSON.stringify(raw, null, 2);
  return { output: output && cut(output), diffs: diffs.length > 0 ? diffs : undefined };
}

const STATES: Record<string, SubagentState> = { running: 'running', requires_action: 'waiting', unknown: 'stopped' };
const ENDS: Record<string, SubagentState> = { error: 'failed', cancelled: 'stopped' };

/**
 * Agents that the agent has started, each with a session of its own. The adapter does not show the call that has
 * started one, and says what the two told each other instead: that becomes a call again, in the chat of the caller.
 */
function readSubagent(update: Row, chat: Chat, from: string | null): ChatEvent[] {
  const of = from ?? undefined;
  const agents = chat.subagents;
  if (update.sessionUpdate === 'subagent_update') {
    const id = text(update.sessionId);
    if (!id) return [];
    const { state: name, stopReason, error } = (update.state ?? {}) as Row;
    const state = name === 'idle' ? (ENDS[stopReason] ?? 'done') : STATES[name];
    const known = agents.some((a) => a.id === id);
    const title = (text(update.title) ?? (known ? undefined : text(update.description)))?.replace(/\s+/g, ' ').trim().slice(0, 120);
    return [{ type: 'subagent', id, parent: from, title, state, error: state === 'failed' ? text(error?.message ?? error) : undefined }];
  }
  const said = rows(update.content).flatMap((c) => text(c.text) ?? []).join('\n\n');
  const { senderSessionId: sender, recipientSessionId: recipient } = update;
  const isAgent = (id: unknown) => agents.some((a) => a.id === id);
  const isMe = (id: unknown) => (from === null ? !isAgent(id) : id === from);
  if (isAgent(recipient) && !isMe(recipient) && isMe(sender)) {
    const id = text(update.messageId) ?? `launch:${recipient}`;
    const { title } = agents.find((a) => a.id === recipient)!;
    return [{ type: 'tool', id, name: 'Subagent', title, subagent: recipient, status: 'in_progress', input: said ? { task: cut(said) } : undefined, of }];
  }
  const child = agents.find((a) => a.id === sender && a.parent === from);
  if (child && isMe(recipient)) return child.call === undefined ? [] : [{ type: 'tool', id: child.call, status: 'completed', output: cut(said) || undefined, of }];
  if (from === null || !said) return [];
  return [{ type: 'told', of: from, id: text(update.messageId) ?? `${from}:${agents.find((a) => a.id === from)!.messages.length}`, text: said }];
}

const PLAN = ['pending', 'in_progress', 'completed'];

function readUpdate(update: Row, chat: Chat): ChatEvent[] {
  switch (update.sessionUpdate) {
    case 'config_option_update':
      return readOptions({ configOptions: update.configOptions }, chat);
    case 'current_mode_update': {
      const mode = chat.options.find((o) => o.kind === 'mode');
      return mode ? [{ type: 'option-set', option: mode.id, value: String(update.currentModeId) }] : [];
    }
    case 'agent_message_chunk':
      return update.content?.text ? [{ type: 'text', text: update.content.text }] : [];
    case 'agent_thought_chunk':
      return update.content?.text ? [{ type: 'thought', text: update.content.text }] : [];
    case 'tool_call':
    case 'tool_call_update': {
      const { rawInput, args, title, kind, name } = update;
      const input = rawInput ?? args;
      const isEmpty = !input || (typeof input === 'object' && Object.keys(input).length === 0);
      const status = update.status === 'error' ? 'failed' : text(update.status);
      return [{ type: 'tool', id: String(update.toolCallId), title: text(title), name: text(name), kind: text(kind), status, input: isEmpty ? undefined : short(input), files: filesOf(update), ...readOutput(update) }];
    }
    case 'plan':
      return [{
        type: 'plan',
        entries: rows(update.entries).filter((e) => text(e.content)).map((e): PlanEntry => ({ text: e.content, status: PLAN.includes(e.status) ? e.status : 'pending' })),
      }];
    case 'session_info_update': {
      const title = text(update.title)?.replace(/\s+/g, ' ').trim().slice(0, 120);
      if (!title || title === chat.title || !mayTitle(chat)) return [];
      // Agents that have thought of nothing send what they were asked, sometimes with what features have added to it.
      const isOnlyAsked = title.startsWith('<') || (title.length >= chat.title.length && beginningOf(title) === beginningOf(wordsOf(chat.messages.find((m) => m.role === 'user')!)));
      return isOnlyAsked ? [] : [{ type: 'renamed', title, by: 'agent' }];
    }
    case 'available_commands_update':
      return [{ type: 'commands', commands: rows(update.availableCommands).filter((c) => text(c.name)).map((c) => ({ name: c.name, about: text(c.description), hint: text(c.input?.hint) })) }];
    case 'prompt_suggestions_update': {
      // One is enough: it stands where the user would write it.
      const said = rows(rows(update.suggestions)[0]?.prompt).flatMap((p) => (p.type === 'text' ? (text(p.text) ?? []) : [])).join('').replace(/\s+/g, ' ').trim().slice(0, 500);
      return said === (chat.suggested ?? '') ? [] : [{ type: 'suggested', text: said }];
    }
    case 'usage_update':
      return update.size > 0 && update.used >= 0 ? [{ type: 'usage', used: update.used, size: update.size }] : [];
    default:
      return [];
  }
}
