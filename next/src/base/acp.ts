import type { AskOption, Chat, ChatEvent, Opening, Rpc } from './chat.ts';

type Row = Record<string, any>;

const line = (message: Row) => JSON.stringify({ jsonrpc: '2.0', ...message });

/**
 * What the core has to do now, given the journal and nothing else. That is why a new core can take over in the
 * middle of anything: it reads the journal and asks this.
 */
export function nextStep(chat: Chat, newRun: () => string, mcp: (run: string) => unknown[]): ChatEvent | null {
  const { run, waiting } = chat;
  if (!run) return waiting.length > 0 ? { type: 'start', run: newRun() } : null;
  const id = run.sent + 1;
  if (run.sent === 0) {
    const params = { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'vibeness-next', version: '0.0.1' } };
    return { type: 'out', what: 'initialize', line: line({ id, method: 'initialize', params }) };
  }
  if (!run.ready) return null;
  if (!run.session) {
    if (run.opening) return null;
    const how = (chat.session && run.can[0]) || 'new';
    const params = { ...(how !== 'new' && { sessionId: chat.session }), cwd: chat.folder, mcpServers: mcp(run.id) };
    return { type: 'out', what: 'session', how, line: line({ id, method: `session/${how}`, params }) };
  }
  if (run.working || waiting.length === 0) return null;
  const message = chat.messages.find((m) => m.id === waiting[0])!;
  const prompt = [
    ...(message.context ?? []).map((c) => ({ type: 'text', text: `<context from="${c.feature}">\n${c.text}\n</context>` })),
    { type: 'text', text: message.parts.map((p) => (p.type === 'text' ? p.text : '')).join('') },
  ];
  return {
    type: 'out',
    what: 'prompt',
    user: message.id,
    line: line({ id, method: 'session/prompt', params: { sessionId: run.session, prompt } }),
  };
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

/** What a line of the agent means. */
export function readLine(chat: Chat, raw: string): ChatEvent[] {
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
    const how = chat.run?.opening;
    if (call === 'session' && error && how && how !== 'new') return [{ type: 'session-failed', how }];
    if (error) return [{ type: 'gone', reason: error }];
    if (call === 'initialize') return [{ type: 'ready', can: waysToGoOn(msg.result?.agentCapabilities ?? {}) }];
    if (call === 'session') {
      // Only a new session has to say its name.
      const id = msg.result?.sessionId ?? (how === 'new' ? null : chat.session);
      return [id ? { type: 'session', id: String(id) } : { type: 'gone', reason: 'The agent gave no session' }];
    }
    return [];
  }
  if (msg.method === 'session/request_permission') {
    const options: AskOption[] = (msg.params?.options ?? []).map((o: Row) => ({ id: String(o.optionId), name: String(o.name), kind: o.kind }));
    return [{ type: 'ask', rpc: msg.id, title: String(msg.params?.toolCall?.title ?? 'Permission'), options }];
  }
  // While it loads a session, the agent repeats what is in the journal already.
  if (msg.method === 'session/update' && chat.run?.opening === 'load') return [];
  if (msg.method === 'session/update') return readUpdate(msg.params?.update ?? {});
  // A request that nobody answers would keep the agent waiting for ever.
  if (msg.id !== undefined)
    return [{ type: 'out', what: 'refuse', line: line({ id: msg.id, error: { code: -32601, message: 'Not supported' } }) }];
  return [];
}

const waysToGoOn = ({ loadSession, sessionCapabilities: session = {} }: Row): Opening[] => [
  ...(session.resume ? (['resume'] as const) : []),
  ...(loadSession || session.load ? (['load'] as const) : []),
];

function readUpdate(update: Row): ChatEvent[] {
  switch (update.sessionUpdate) {
    case 'agent_message_chunk':
      return update.content?.text ? [{ type: 'text', text: update.content.text }] : [];
    case 'agent_thought_chunk':
      return update.content?.text ? [{ type: 'thought', text: update.content.text }] : [];
    case 'tool_call':
    case 'tool_call_update': {
      const output = (update.content ?? []).map((c: Row) => c.content?.text ?? '').join('\n') || undefined;
      return [{ type: 'tool', id: String(update.toolCallId), title: update.title, status: update.status, output }];
    }
    default:
      return [];
  }
}
