import path from 'node:path';
import { CHIP, Turns, type BroughtChat, type BroughtSubagent, type NewChip, type Part } from '@vibeness/sdk';
import { agentOf, isRow, rows, textOf, type Row } from './old.ts';

/** A chat of the older Vibeness, as it was kept. */
export interface OldChat {
  id: string;
  title: string;
  /** Changes with everything that is said. */
  mark: string;
  provider: string | null;
  unsent: number;
  row: Row;
}

const timeOf = (...values: unknown[]): number => values.find((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0) ?? 0;
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

function markOf(messages: Row[]): string {
  const last = messages.at(-1);
  const parts = rows(last?.parts);
  const size = parts.reduce((n, p) => n + (p.type === 'tool-call' ? (p.result === undefined ? 0 : 1 + String(JSON.stringify(p.result)).length) : String(p.text ?? '').length), 0);
  return `${messages.length} ${last?.id} ${parts.length} ${size}`;
}

function titleOf(row: Row, messages: Row[]): string {
  const given = textOf(row.customTitle) ?? textOf(row.session.sessionTitle);
  if (given) return oneLine(given);
  const first = rows(messages.find((m) => m.role === 'user')?.parts).find((p) => p.type === 'text');
  const text = oneLine(String(first?.text ?? ''));
  return text.length > 48 ? `${text.slice(0, 47)}…` : text || 'New chat';
}

/** Null for one in which nothing was said. Throws if it is damaged. */
export function readChat(json: string): OldChat | null {
  const row = JSON.parse(json) as unknown;
  if (!isRow(row) || !textOf(row.id) || !isRow(row.session)) throw new Error('This is no chat');
  const { messages, providerId, queue } = row.session;
  if (messages !== undefined && !Array.isArray(messages)) throw new Error('This is no chat');
  const said = rows(messages).filter((m) => m.role === 'user' || m.role === 'assistant');
  if (said.length === 0) {
    if ((messages ?? []).length > 0) throw new Error('Nothing in it can be read');
    return null;
  }
  return { id: row.id, title: titleOf(row, said), mark: markOf(said), provider: textOf(providerId) ?? null, unsent: rows(queue).length, row: { ...row, session: { ...row.session, messages: said } } };
}

/** What the agent was told about an element of a page. */
function describe(c: Row): string {
  const lines = [
    `Selector: ${c.selector ?? ''}`,
    c.reactComponent && `React component: <${c.reactComponent} />`,
    c.pageUrl && `Page: ${c.pageUrl}`,
    isRow(c.attributes) && Object.keys(c.attributes).length > 0 && `Attributes: ${JSON.stringify(c.attributes)}`,
    c.textPreview && `Text: ${JSON.stringify(c.textPreview)}`,
    c.htmlSnippet && `HTML:\n${c.htmlSnippet}`,
  ];
  return lines.filter(Boolean).join('\n');
}

const elementOf = (c: Row): NewChip => ({ kind: 'note', name: String(c.reactComponent ? `<${c.reactComponent}>` : (c.selector ?? c.tagName ?? 'Element')).slice(0, 200), text: describe(c) });

function fileOf(a: Row): NewChip {
  const name = textOf(a.name) ?? 'File';
  if (a.kind === 'image' && textOf(a.data)) return { kind: 'file', name, type: String(a.mimeType || 'image/png'), data: a.data };
  if (a.kind === 'text' && textOf(a.text)) return { kind: 'file', name, type: 'text/plain', data: Buffer.from(a.text).toString('base64') };
  // Of large pictures and of all other files, it has kept only the name.
  return { kind: 'note', name, text: 'The older Vibeness has kept only the name of this file.' };
}

/** What the user has written, with everything where they have put it. */
function written(m: Row): { text: string; chips: NewChip[] } {
  const chips: NewChip[] = [];
  const add = (chip: NewChip) => {
    chips.push(chip);
    return CHIP;
  };
  const plain = (text: unknown) => String(text ?? '').replaceAll(CHIP, '');
  const segments = rows(m.segments);
  const files = rows(m.attachments).map((a) => add(fileOf(a))).join('');
  if (segments.length === 0) {
    const elements = rows(m.contexts).map((c) => add(elementOf(c))).join('');
    return { text: files + elements + rows(m.parts).map((p) => (p.type === 'text' ? plain(p.text) : '')).join('\n\n'), chips };
  }
  const text = segments.map((s) => {
    if (s.type === 'text') return plain(s.text);
    if (s.type === 'element' && isRow(s.context)) return add(elementOf(s.context));
    if (s.type === 'file' && isRow(s.attachment)) return add(fileOf(s.attachment));
    if (s.type === 'mention' && textOf(s.file?.path)) return add({ kind: 'path', path: s.file.path, ...(s.file.isDirectory && { folder: true as const }) });
    return '';
  });
  return { text: files + text.join(''), chips };
}

/** As the older one has filled in what a tool did not say. */
const SAID_NOTHING = /^(\(completed\)|Updated \d+ file\(s\))$/;

function outputOf(result: unknown): string | undefined {
  if (result === undefined || result === null) return undefined;
  if (typeof result === 'string') return SAID_NOTHING.test(result) ? undefined : result;
  const texts = rows(result).flatMap((b) => textOf((isRow(b.content) ? b.content : b).text) ?? []);
  return texts.length > 0 ? texts.join('\n') : JSON.stringify(result, null, 2);
}

/** `isSubagent`: one that the chat knows. */
function partOf(p: Row, isSubagent: (id: unknown) => boolean): Part[] {
  if (p.type === 'text' || p.type === 'reasoning') return textOf(p.text) ? [{ type: p.type === 'text' ? 'text' : 'thought', text: p.text }] : [];
  if (p.type !== 'tool-call') return [];
  const name = textOf(p.toolName) ?? 'Tool';
  const title = textOf(p.title) ?? name;
  const { subagent, ...rest } = isRow(p.args) ? p.args : {};
  const starts = isSubagent(subagent);
  const input = starts || subagent === undefined ? rest : p.args;
  const diffs = rows(p.diffs).filter((d) => textOf(d.path)).map((d) => ({ path: d.path as string, before: textOf(d.oldText), after: textOf(d.newText) }));
  return [
    {
      type: 'tool',
      id: String(p.toolCallId ?? name),
      title,
      ...(name !== title && { name }),
      kind: textOf(p.kind),
      status: p.isError ? 'failed' : p.result === undefined ? 'pending' : 'completed',
      ...(Object.keys(input).length > 0 && { input }),
      output: outputOf(p.result),
      ...(diffs.length > 0 && { diffs }),
      ...(starts && { subagent }),
    },
  ];
}

const PLAN = ['pending', 'in_progress', 'completed'];
const STATES = ['running', 'waiting', 'done', 'failed', 'stopped'];

function subagentsOf(list: unknown, said: Row, isSubagent: (id: unknown) => boolean): BroughtSubagent[] {
  const known: BroughtSubagent[] = [];
  for (const s of rows(list).sort((a, b) => (a.number ?? 0) - (b.number ?? 0))) {
    if (!textOf(s.id) || known.some((k) => k.id === s.id)) continue;
    const at = timeOf(s.startedAt);
    known.push({
      id: s.id,
      parent: known.some((k) => k.id === s.parent) ? s.parent : null,
      title: textOf(s.title) ?? 'Subagent',
      state: STATES.includes(s.state) ? s.state : 'stopped',
      at,
      doneAt: timeOf(s.finishedAt, at),
      error: textOf(s.error),
      messages: rows(said[s.id]).map((m) => ({ role: m.role === 'user' ? ('user' as const) : ('agent' as const), at: timeOf(m.createdAt, at), parts: rows(m.parts).flatMap((p) => partOf(p, isSubagent)) })),
    });
  }
  return known;
}

/** The chat as the base takes it. `said`: what its subagents have said. */
export function bringable({ id, title, row }: OldChat, profile: string, said: Row, home: string): BroughtChat {
  const { session, guest } = row;
  const agents = new Set(rows(session.subagents).map((s) => s.id));
  const isSubagent = (one: unknown) => typeof one === 'string' && agents.has(one);
  const turns = new Turns();
  let last = timeOf(row.createdAt);
  for (const m of session.messages as Row[]) {
    const at = (last = timeOf(m.createdAt, last));
    if (m.role === 'user') {
      const { text, chips } = written(m);
      turns.user(at, text, chips);
      continue;
    }
    const turn = turns.answer(at);
    turn.doneAt = last = timeOf(m.finishedAt, at);
    turn.parts.push(...rows(m.parts).flatMap((p) => partOf(p, isSubagent)));
    const plan = rows(m.plan).filter((e) => textOf(e.content)).map((e) => ({ text: e.content as string, status: PLAN.includes(e.status) ? e.status : 'pending' }));
    if (plan.length > 0) turn.plan = plan;
    if (m.status === 'error' || textOf(m.failure)) turn.error = textOf(m.failure) ?? 'The agent failed';
  }
  const folder = textOf(row.cwd);
  const { usage, model, mode, sessionId, copyOf } = session;
  const own = textOf(sessionId);
  const copied = own ? undefined : textOf(copyOf);
  const site = isRow(guest) ? String(guest.origin ?? 'a website') : null;
  return {
    profile,
    key: `vibeness ${id}`,
    folder: folder && path.isAbsolute(folder) ? folder : home,
    title,
    at: timeOf(row.createdAt, last),
    agent: agentOf(session.providerId),
    // `vibeness_auto` was made up by the older one, for agents without such a mode. What an agent does not offer is passed over.
    wants: { ...(textOf(model) && { model }), ...(textOf(mode) && mode !== 'vibeness_auto' && !site && { mode }) },
    ...(site && { from: { kind: 'guest', site } }),
    session: own ?? copied,
    ...(copied && { copy: true }),
    ...(isRow(usage) && usage.size > 0 && usage.used >= 0 && { usage: { used: usage.used, size: usage.size } }),
    turns: turns.all,
    subagents: subagentsOf(session.subagents, said, isSubagent),
  };
}
