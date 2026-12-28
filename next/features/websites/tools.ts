import { readUpTo } from './read.ts';
import type { SiteMcp } from './types.ts';

/** Reading the list is part of the start of an agent. */
const LIST_WITHIN_MS = 10_000;
const CALL_WITHIN_MS = 120_000;
const MOST_BYTES = 5_000_000;
const MOST_TOOLS = 200;
const PROTOCOL = '2025-06-18';

interface SiteTool {
  name: string;
  description?: string;
  inputSchema: object;
}
export interface SiteResult {
  content: object[];
  isError?: boolean;
}
type Row = Record<string, any>;
class Unknown extends Error {}

/**
 * The MCP server of a website, asked by the core and not by the agent. An agent would go wherever the website sends it,
 * also to an address on this computer, and might open a page to sign in.
 */
export class SiteTools {
  private count = 0;
  private session: string | null = null;
  private begun: Promise<unknown> | null = null;
  /** What the website calls a tool, by the name the agent knows. */
  private names = new Map<string, string>();
  private last: SiteTool[] = [];

  constructor(private readonly mcp: SiteMcp) {}

  /** Those of the last time when the website does not answer. */
  async list(): Promise<SiteTool[]> {
    try {
      const found: Row[] = [];
      let cursor: unknown;
      do {
        const { tools, nextCursor }: Row = await this.ask('tools/list', cursor === undefined ? {} : { cursor }, LIST_WITHIN_MS);
        found.push(...(Array.isArray(tools) ? tools.filter((tool) => tool && typeof tool === 'object') : []));
        cursor = nextCursor;
      } while (typeof cursor === 'string' && cursor && found.length < MOST_TOOLS);
      const names = new Map<string, string>();
      this.last = found.slice(0, MOST_TOOLS).flatMap(({ name, description, inputSchema }): SiteTool[] => {
        if (typeof name !== 'string') return [];
        // What agents take for a name is less than what MCP does.
        const known = name.replace(/[^\w-]/g, '_');
        if (!known || known.length > 80 || names.has(known)) return [];
        names.set(known, name);
        const schema = inputSchema && typeof inputSchema === 'object' ? inputSchema : { type: 'object', properties: {} };
        return [{ name: known, ...(typeof description === 'string' && { description }), inputSchema: schema }];
      });
      this.names = names;
    } catch (error) {
      console.error(`${new URL(this.mcp.url).origin} did not say which tools it has: ${error instanceof Error ? error.message : error}`);
    }
    return this.last;
  }

  async call(name: string, args: object): Promise<SiteResult> {
    // Another core may have told the agent which tools there are.
    if (!this.names.has(name)) await this.list();
    const known = this.names.get(name);
    if (!known) throw new Error(`The website has no tool ${name}`);
    const { content, isError }: Row = await this.ask('tools/call', { name: known, arguments: args }, CALL_WITHIN_MS);
    // A link could lead the agent to a file of this computer.
    const shown = (Array.isArray(content) ? content : []).filter((c: Row) => (c?.type === 'text' && typeof c.text === 'string') || (c?.type === 'image' && typeof c.data === 'string'));
    return { content: shown, ...(isError === true && { isError: true }) };
  }

  private async ask(method: string, params: object, ms: number): Promise<Row> {
    const signal = AbortSignal.timeout(ms);
    for (let again = false; ; again = true) {
      this.begun ??= this.begin(signal);
      try {
        await this.begun;
        return await this.request(method, params, signal);
      } catch (error) {
        this.begun = null;
        // It has forgotten the session and has not done anything.
        if (again || !(error instanceof Unknown)) throw error;
      }
    }
  }

  private async begin(signal: AbortSignal): Promise<void> {
    this.session = null;
    await this.request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'vibeness', version: '1' } }, signal);
    await (await this.post({ method: 'notifications/initialized' }, signal)).body?.cancel();
  }

  private async post(message: object, signal: AbortSignal): Promise<Response> {
    const response = await fetch(this.mcp.url, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: {
        ...this.mcp.headers,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': PROTOCOL,
        ...(this.session !== null && { 'mcp-session-id': this.session }),
      },
      body: JSON.stringify({ jsonrpc: '2.0', ...message }),
    });
    if (response.status === 404 && this.session !== null) throw new Unknown('The website has forgotten the session');
    if (!response.ok) throw new Error(`The website answered with an error (${response.status})`);
    return response;
  }

  private async request(method: string, params: object, signal: AbortSignal): Promise<Row> {
    const id = ++this.count;
    const response = await this.post({ id, method, params }, signal);
    this.session = response.headers.get('mcp-session-id') ?? this.session;
    const { result, error } = await answerTo(id, response);
    if (error) throw new Error(`The website says: ${String(error.message ?? 'it failed').slice(0, 500)}`);
    return result && typeof result === 'object' ? result : {};
  }
}

/** As JSON, or somewhere in a stream of events that need not end after it. */
async function answerTo(id: number, response: Response): Promise<Row> {
  const isStream = response.headers.get('content-type')?.includes('text/event-stream') ?? false;
  const find = (text: string): Row | undefined => {
    try {
      return [JSON.parse(text)].flat().find((m) => m?.id === id && !m.method);
    } catch {
      return undefined;
    }
  };
  let text = '';
  for await (const part of readUpTo(response, MOST_BYTES)) {
    text += part;
    if (!isStream) continue;
    const events = text.split(/\r?\n\r?\n/);
    text = events.pop()!;
    for (const event of events) {
      const found = find(event.split(/\r?\n/).flatMap((line) => (line.startsWith('data:') ? [line.slice(5)] : [])).join('\n'));
      if (found) return found;
    }
  }
  const found = isStream ? undefined : find(text);
  if (!found) throw new Error('The website did not answer');
  return found;
}
