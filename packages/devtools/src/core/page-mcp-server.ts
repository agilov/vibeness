import { randomUUID } from 'node:crypto';
import type { UpdateWatcher } from './update-watcher.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ElementContext } from './types.ts';
import type { WebToolsManager } from './web-tools-manager.ts';

interface PendingCommand {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const TAB_ID_PROP = {
  tabId: {
    type: 'string',
    description:
      'Optional target browser tab ID (from page_list_tabs). Defaults to the tab from which the user sent the prompt.',
  },
} as const;

const MCP_TOOLS = [
  {
    name: 'page_list_tabs',
    description:
      'List all live browser tabs currently connected to the Vite dev server (tabId, url, title, viewport, isBound). Use this when working across multiple open tabs.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'page_get_state',
    description:
      'Inspect the live host web page currently open in the developer browser: URL, title, viewport size, visible text summary, interactive elements (buttons, inputs, links with CSS selectors and React component names), and recent console error count.',
    inputSchema: {
      type: 'object',
      properties: {
        ...TAB_ID_PROP,
      },
      additionalProperties: false,
    },
  },
  {
    name: 'page_get_console_logs',
    description:
      'Read recent console logs, warnings, console.error calls, uncaught runtime exceptions, and unhandled promise rejections captured from the live host page.',
    inputSchema: {
      type: 'object',
      properties: {
        ...TAB_ID_PROP,
        level: {
          type: 'string',
          enum: ['all', 'error', 'warn', 'log'],
          description: 'Filter by log level (defaults to "all").',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of recent entries to return (default 50).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'page_wait_for_update',
    description:
      'Wait until the page runs the code you have just changed, then report errors that appeared since: in the build, in the console, or a server that did not restart. Call it after a batch of edits, before you look at the page.',
    inputSchema: { type: 'object', properties: { ...TAB_ID_PROP }, additionalProperties: false },
  },
  {
    name: 'page_get_dom',
    description:
      'Return the cleaned HTML and bounding box of the live host page or a specific element by CSS selector (automatically excludes the Agent Chat overlay and Vite DevTools UI).',
    inputSchema: {
      type: 'object',
      properties: {
        ...TAB_ID_PROP,
        selector: {
          type: 'string',
          description: 'Optional CSS selector (defaults to "#root" or "body").',
        },
        maxLength: {
          type: 'number',
          description: 'Maximum HTML character length (default 8000).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'page_hover',
    description:
      'Smoothly move the visible agent cursor to hover over an element on the live host page (by CSS selector or visible text), highlighting it and dispatching pointer/mouse hover events.',
    inputSchema: {
      type: 'object',
      properties: {
        ...TAB_ID_PROP,
        selector: {
          type: 'string',
          description: 'CSS selector of the element to hover.',
        },
        text: {
          type: 'string',
          description: 'Fallback: visible text substring of an element to hover if selector is omitted.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'page_click',
    description:
      'Click an interactive element on the live host page by CSS selector or visible text, and return the clicked element info plus any immediate console errors.',
    inputSchema: {
      type: 'object',
      properties: {
        ...TAB_ID_PROP,
        selector: {
          type: 'string',
          description: 'CSS selector of the element to click.',
        },
        text: {
          type: 'string',
          description: 'Fallback: visible text substring of a button/link to click if selector is omitted.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'page_type',
    description:
      'Set or type text into an <input> or <textarea> on the live host page (fires React-compatible input and change events).',
    inputSchema: {
      type: 'object',
      properties: {
        ...TAB_ID_PROP,
        selector: {
          type: 'string',
          description: 'CSS selector of the input or textarea.',
        },
        value: {
          type: 'string',
          description: 'Text value to set.',
        },
      },
      required: ['selector', 'value'],
      additionalProperties: false,
    },
  },
  {
    name: 'page_scroll',
    description:
      'Smoothly scroll the live host page (or a scrollable container / scroll a target element into view) and return the updated scroll position.',
    inputSchema: {
      type: 'object',
      properties: {
        ...TAB_ID_PROP,
        direction: {
          type: 'string',
          enum: ['down', 'up', 'top', 'bottom'],
          description: 'Scroll direction (default "down"). Ignored if scrollToSelector is set.',
        },
        amount: {
          type: 'number',
          description: 'Pixels to scroll for "up"/"down" (defaults to 75% of viewport height).',
        },
        selector: {
          type: 'string',
          description: 'Optional CSS selector of a scrollable container (defaults to window).',
        },
        scrollToSelector: {
          type: 'string',
          description: 'Optional CSS selector of an element to smoothly scroll into view.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'page_screenshot',
    description:
      'Capture a clean PNG screenshot of the live host page (or a specific element by CSS selector), automatically excluding the floating Agent Chat window and Vite DevTools overlays.',
    inputSchema: {
      type: 'object',
      properties: {
        ...TAB_ID_PROP,
        selector: {
          type: 'string',
          description: 'Optional CSS selector to capture a specific element instead of the full page body.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'web_devtools_list',
    description:
      'List all Vibeness Web DevTools dev tools currently defined in .vibeness/devtools/local and .vibeness/devtools/shared (id, scope, clientPath, serverPath). Check this before creating a new tool to avoid duplicates.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'web_devtools_get_history',
    description:
      'Read recent Vibeness Web DevTools tool invocations (both client actions and server RPC calls with payloads/results/errors) recorded during the current dev session.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'number',
          description: 'Maximum number of recent entries to return (default 30).',
        },
      },
      additionalProperties: false,
    },
  },
] as const;

interface BridgeTabMeta {
  tabId?: string;
  url?: string;
  title?: string;
  width?: number;
  height?: number;
  focused?: boolean;
}

interface BridgeTabRecord {
  tabId: string;
  res: ServerResponse;
  url: string;
  title: string;
  viewport: { width: number; height: number };
  connectedAt: number;
  lastFocusedAt: number;
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

export class VitePageMcpServer {
  private bridgeClients = new Map<string, BridgeTabRecord>();
  private boundTabId: string | null = null;
  private threadBindings = new Map<string, string>();
  private lastFocusedTabId: string | null = null;
  private pending = new Map<string, PendingCommand>();
  private toolsManager?: WebToolsManager;

  setWebToolsManager(manager: WebToolsManager): void {
    this.toolsManager = manager;
  }

  registerBridgeClient(req: IncomingMessage, res: ServerResponse, meta: BridgeTabMeta = {}): void {
    const id = meta.tabId || `tab_${randomUUID().slice(0, 8)}`;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.write(': connected\n\n');

    const now = Date.now();
    const prev = this.bridgeClients.get(id);
    if (prev && prev.res !== res && !prev.res.writableEnded) {
      try {
        prev.res.end();
      } catch {
        // ignore stale socket
      }
    }

    this.bridgeClients.set(id, {
      tabId: id,
      res,
      url: meta.url || prev?.url || '',
      title: meta.title || prev?.title || '',
      viewport: {
        width: meta.width || prev?.viewport.width || 0,
        height: meta.height || prev?.viewport.height || 0,
      },
      connectedAt: now,
      lastFocusedAt: now,
    });
    this.lastFocusedTabId = id;

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': ping\n\n');
      }
    }, 20000);
    heartbeat.unref();

    req.on('close', () => {
      clearInterval(heartbeat);
      const current = this.bridgeClients.get(id);
      if (current && current.res === res) {
        this.bridgeClients.delete(id);
      }
      if (this.lastFocusedTabId === id) {
        const remaining = Array.from(this.bridgeClients.values()).sort(
          (a, b) => b.lastFocusedAt - a.lastFocusedAt,
        );
        this.lastFocusedTabId = remaining.length > 0 ? remaining[0].tabId : null;
      }
    });
  }

  /** Sends a message to every connected page, not as a command: nothing answers it. */
  notifyTabs(message: { type: string }): void {
    const payload = `data: ${JSON.stringify(message)}\n\n`;
    for (const rec of this.bridgeClients.values()) {
      if (!rec.res.writableEnded) rec.res.write(payload);
    }
  }

  /**
   * Sticky binding: pins MCP commands to the tab from which the user sent the prompt,
   * scoped per threadId when provided (so parallel threads control their own tabs).
   */
  bindTab(tabId: string, threadId?: string): void {
    if (!tabId) return;
    this.boundTabId = tabId;
    if (threadId) {
      this.threadBindings.set(threadId, tabId);
    }
    const rec = this.bridgeClients.get(tabId);
    if (rec) {
      rec.lastFocusedAt = Date.now();
      this.lastFocusedTabId = tabId;
    }
  }

  unbindThread(threadId: string): void {
    this.threadBindings.delete(threadId);
  }

  updateTabMeta(tabId: string, meta: BridgeTabMeta): void {
    const rec = this.bridgeClients.get(tabId);
    if (!rec) return;
    if (typeof meta.url === 'string') rec.url = meta.url;
    if (typeof meta.title === 'string') rec.title = meta.title;
    if (typeof meta.width === 'number' && meta.width > 0) rec.viewport.width = meta.width;
    if (typeof meta.height === 'number' && meta.height > 0) rec.viewport.height = meta.height;
    if (meta.focused) {
      rec.lastFocusedAt = Date.now();
      this.lastFocusedTabId = tabId;
    }
  }

  listTabs(threadId?: string): Array<{
    tabId: string;
    url: string;
    title: string;
    viewport: { width: number; height: number };
    isBound: boolean;
    isLastFocused: boolean;
  }> {
    const activeBoundId = (threadId && this.threadBindings.get(threadId)) || this.boundTabId;
    return Array.from(this.bridgeClients.values())
      .filter((rec) => !rec.res.writableEnded)
      .sort((a, b) => b.lastFocusedAt - a.lastFocusedAt)
      .map((rec) => ({
        tabId: rec.tabId,
        url: rec.url,
        title: rec.title,
        viewport: rec.viewport,
        isBound: rec.tabId === activeBoundId,
        isLastFocused: rec.tabId === this.lastFocusedTabId,
      }));
  }

  handleBridgeResult(cmdId: string, result: unknown, error?: string): void {
    const entry = this.pending.get(cmdId);
    if (!entry) return;
    this.pending.delete(cmdId);
    clearTimeout(entry.timer);
    if (error) {
      entry.reject(new Error(error));
    } else {
      entry.resolve(result);
    }
  }

  private resolveTargetTab(requestedTabId?: string, threadId?: string): BridgeTabRecord {
    const liveTabs = Array.from(this.bridgeClients.values()).filter(
      (rec) => !rec.res.writableEnded,
    );
    if (liveTabs.length === 0) {
      throw new Error('No live browser tab is connected to the Vite dev server.');
    }

    if (requestedTabId) {
      const explicit = this.bridgeClients.get(requestedTabId);
      if (explicit && !explicit.res.writableEnded) return explicit;
      const available = liveTabs.map((t) => `${t.tabId} (${t.url || t.title || 'untitled'})`).join(', ');
      throw new Error(
        `Tab "${requestedTabId}" is not connected. Open tabs: ${available}. Call page_list_tabs to inspect available tabs.`,
      );
    }

    const threadBoundId = threadId ? this.threadBindings.get(threadId) : undefined;
    if (threadBoundId) {
      const bound = this.bridgeClients.get(threadBoundId);
      if (bound && !bound.res.writableEnded) return bound;
    }

    if (this.boundTabId) {
      const bound = this.bridgeClients.get(this.boundTabId);
      if (bound && !bound.res.writableEnded) return bound;
    }

    if (this.lastFocusedTabId) {
      const focused = this.bridgeClients.get(this.lastFocusedTabId);
      if (focused && !focused.res.writableEnded) return focused;
    }

    liveTabs.sort((a, b) => b.lastFocusedAt - a.lastFocusedAt);
    return liveTabs[0];
  }

  /** Set by the Vite plugin. */
  updates: UpdateWatcher | null = null;
  addSources: ((result: ElementContext) => Promise<void>) | null = null;

  private async waitForUpdate(tabId?: string, threadId?: string): Promise<unknown> {
    if (!this.updates) throw new Error('This page is not served by Vite.');
    const { since, note } = await this.updates.settle();
    // The page may be loading again, and is not connected then.
    for (const end = Date.now() + 10_000; ; ) {
      try {
        const page = (await this.invokeHostTool('page_get_update', { since }, tabId, threadId, 4_000)) as object;
        return { ...page, ...(note ? { server: note } : {}) };
      } catch (err) {
        if (Date.now() > end) throw err;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  }

  private invokeHostTool(
    tool: string,
    args: Record<string, unknown>,
    requestedTabId?: string,
    threadId?: string,
    timeoutMs = 15000,
  ): Promise<unknown> {
    let target: BridgeTabRecord;
    try {
      target = this.resolveTargetTab(requestedTabId, threadId);
    } catch (err) {
      return Promise.reject(err);
    }

    const cmdId = `cmd_${randomUUID()}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(cmdId);
        reject(new Error(`Timed out waiting for browser tab ${target.tabId} to execute ${tool}`));
      }, timeoutMs);
      timer.unref();

      this.pending.set(cmdId, { resolve, reject, timer });
      target.res.write(`data: ${JSON.stringify({ cmdId, tool, args })}\n\n`);
    });
  }

  async handleMcpHttpRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === 'DELETE' || req.method === 'GET') {
      res.statusCode = 405;
      res.setHeader('Allow', 'POST');
      res.end();
      return;
    }

    if (req.method !== 'POST') {
      res.statusCode = 405;
      res.end();
      return;
    }

    let body: JsonRpcRequest;
    try {
      body = await readJsonBody<JsonRpcRequest>(req);
    } catch {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' },
        }),
      );
      return;
    }

    // Notifications (no id) -> 202 Accepted
    if (body.id === undefined || body.id === null) {
      res.statusCode = 202;
      res.end();
      return;
    }

    const reply = (result: unknown) => {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result }));
    };

    const replyError = (code: number, message: string) => {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, error: { code, message } }));
    };

    if (body.method === 'initialize') {
      const requestedVersion =
        typeof body.params?.protocolVersion === 'string'
          ? body.params.protocolVersion
          : '2024-11-05';
      reply({
        protocolVersion: requestedVersion,
        capabilities: {
          tools: { listChanged: false },
        },
        serverInfo: {
          name: 'vite-page',
          version: '0.1.0',
        },
        instructions:
          'Connected directly to the live Vite dev page currently open in the developer browser. By default all page_* tools target the tab from which the user sent the prompt (sticky binding across focus changes and reloads). Call page_list_tabs to inspect multiple open tabs and pass an explicit tabId when needed. After you change code, call page_wait_for_update. Always call page_get_state first to discover live selectors, then use page_hover, page_click, page_type, page_scroll, page_screenshot, page_get_dom, or page_get_console_logs instead of reading source files or launching an external browser.',
      });
      return;
    }

    if (body.method === 'ping') {
      reply({});
      return;
    }

    if (body.method === 'tools/list') {
      reply({ tools: MCP_TOOLS });
      return;
    }

    if (body.method === 'tools/call') {
      const parsedReqUrl = new URL(req.url || '/', 'http://localhost');
      const threadId = parsedReqUrl.searchParams.get('threadId') || undefined;
      const toolName = typeof body.params?.name === 'string' ? body.params.name : '';
      const toolArgs =
        body.params?.arguments && typeof body.params.arguments === 'object'
          ? (body.params.arguments as Record<string, unknown>)
          : {};

      if (toolName === 'page_list_tabs') {
        const tabs = this.listTabs(threadId);
        const boundTabId = (threadId && this.threadBindings.get(threadId)) || this.boundTabId;
        reply({
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  boundTabId,
                  count: tabs.length,
                  tabs,
                },
                null,
                2,
              ),
            },
          ],
        });
        return;
      }

      if (toolName === 'web_devtools_list') {
        const tools = this.toolsManager ? this.toolsManager.listTools() : [];
        reply({
          content: [
            {
              type: 'text',
              text: JSON.stringify({ count: tools.length, tools }, null, 2),
            },
          ],
        });
        return;
      }

      if (toolName === 'web_devtools_get_history') {
        const limit = typeof toolArgs.limit === 'number' ? toolArgs.limit : 30;
        const entries = this.toolsManager ? this.toolsManager.getHistory(limit) : [];
        reply({
          content: [
            {
              type: 'text',
              text: JSON.stringify({ count: entries.length, entries }, null, 2),
            },
          ],
        });
        return;
      }

      const requestedTabId =
        typeof toolArgs.tabId === 'string' && toolArgs.tabId.trim()
          ? toolArgs.tabId.trim()
          : undefined;
      const forwardArgs: Record<string, unknown> = { ...toolArgs };
      delete forwardArgs.tabId;

      try {
        const result =
          toolName === 'page_wait_for_update'
            ? await this.waitForUpdate(requestedTabId, threadId)
            : await this.invokeHostTool(toolName, forwardArgs, requestedTabId, threadId);
        const stacks = (result as { sourceStacks?: unknown } | null)?.sourceStacks;
        if (stacks) await this.addSources?.(result as ElementContext);

        if (
          toolName === 'page_screenshot' &&
          result &&
          typeof result === 'object' &&
          typeof (result as { base64?: string }).base64 === 'string'
        ) {
          const shot = result as {
            base64: string;
            mimeType?: string;
            width?: number;
            height?: number;
            url?: string;
          };
          reply({
            content: [
              {
                type: 'image',
                data: shot.base64,
                mimeType: shot.mimeType || 'image/png',
              },
              {
                type: 'text',
                text: `Captured clean screenshot (${shot.width ?? '?'}x${shot.height ?? '?'}) of ${shot.url ?? 'host page'} excluding Agent Chat & DevTools overlays.`,
              },
            ],
          });
          return;
        }

        reply({
          content: [
            {
              type: 'text',
              text:
                typeof result === 'string' ? result : JSON.stringify(result, null, 2),
            },
          ],
        });
      } catch (err) {
        reply({
          isError: true,
          content: [
            {
              type: 'text',
              text: err instanceof Error ? err.message : String(err),
            },
          ],
        });
      }
      return;
    }

    replyError(-32601, `Method not found: ${body.method}`);
  }

  dispose(): void {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Vite server closed'));
    }
    this.pending.clear();
    for (const rec of this.bridgeClients.values()) {
      try {
        rec.res.end();
      } catch {
        // ignore
      }
    }
    this.bridgeClients.clear();
    this.threadBindings.clear();
    this.boundTabId = null;
    this.lastFocusedTabId = null;
  }
}
