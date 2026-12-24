import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ViteDevServer } from 'vite';
import { diffOf } from './changes.ts';
import type { VitePageMcpServer } from './page-mcp-server.ts';
import { detectProvidersStatus, pickDefaultProviderId } from './providers.ts';
import { verifyLocalRequest } from './security.ts';
import { addSources } from './source-location.ts';
import type { ThreadRegistry } from './thread-registry.ts';
import {
  API_BASE,
  PICKER_CHANNEL_NAME,
  type ElementContext,
  type FileAttachment,
  type ServerEvent,
  type UserMessageSegment,
  type WebToolSlot,
} from './types.ts';
import type { WebToolsManager } from './web-tools-manager.ts';

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.vite',
  '.next',
  '.nuxt',
  'coverage',
  '.turbo',
  '.cache',
]);

interface IndexedProjectFile {
  path: string;
  name: string;
  uri: string;
}

export function resolvePackageRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 5; i++) {
    if (existsSync(path.join(dir, 'package.json'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

export function getPrebuiltPanelDir(packageRoot = resolvePackageRoot()): string | null {
  const dir = path.join(packageRoot, 'dist', 'panel');
  if (existsSync(path.join(dir, 'devtools-panel.html'))) {
    return dir;
  }
  return null;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
};

function createProjectFileIndex(rootDir: string): () => IndexedProjectFile[] {
  let cached: IndexedProjectFile[] = [];
  let cachedAt = 0;

  return () => {
    const now = Date.now();
    if (cached.length > 0 && now - cachedAt < 5000) {
      return cached;
    }
    const results: IndexedProjectFile[] = [];
    const walk = (dir: string, relPrefix: string) => {
      if (results.length >= 2000) return;
      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (results.length >= 2000) break;
        if (entry.name.startsWith('.') && entry.name !== '.env' && entry.name !== '.env.local') {
          if (entry.isDirectory()) continue;
        }
        if (entry.isDirectory()) {
          if (IGNORED_DIRS.has(entry.name)) continue;
          walk(path.join(dir, entry.name), relPrefix ? `${relPrefix}/${entry.name}` : entry.name);
        } else if (entry.isFile()) {
          const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
          results.push({
            path: relPath,
            name: entry.name,
            uri: pathToFileURL(path.join(dir, entry.name)).href,
          });
        }
      }
    };
    walk(rootDir, '');
    cached = results;
    cachedAt = now;
    return results;
  };
}

export async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

export function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

export interface WebDevtoolsHttpHandlerOptions {
  rootDir: string;
  sessionToken: string;
  mcpServer: VitePageMcpServer;
  threadRegistry: ThreadRegistry;
  toolsManager: WebToolsManager;
  viteServer?: ViteDevServer | null;
  /** When true, serves the pre-built dist/panel bundle at /devtools-panel.html & /__vibeness-web/panel/* */
  servePrebuiltPanel?: boolean;
  /** Custom registry URL injected into pre-built panel HTML (e.g. '/__vibeness-web/registry.js' in CLI proxy mode) */
  registryUrl?: string;
  /** Optional callback triggered whenever tools are mutated via API (scope change / delete) */
  onToolsMutated?: () => void;
}

export interface WebDevtoolsHttpController {
  /** Returns true if the request was handled, false if caller should fall through */
  handle: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;
  /** Notify all connected SSE tool-event listeners that `.vibeness/devtools/` changed */
  broadcastToolsUpdated: () => void;
  dispose: () => void;
}

export function createWebDevtoolsHttpHandler(
  options: WebDevtoolsHttpHandlerOptions,
): WebDevtoolsHttpController {
  const {
    rootDir,
    sessionToken,
    mcpServer,
    threadRegistry,
    toolsManager,
    viteServer = null,
    servePrebuiltPanel = false,
    registryUrl,
    onToolsMutated,
  } = options;

  const packageRoot = resolvePackageRoot();
  const prebuiltPanelDir = servePrebuiltPanel ? getPrebuiltPanelDir(packageRoot) : null;
  const getProjectFiles = createProjectFileIndex(rootDir);
  const toolsSseClients = new Set<ServerResponse>();

  const broadcastToolsUpdated = () => {
    const payload = `data: ${JSON.stringify({ type: 'updated', ts: Date.now() })}\n\n`;
    for (const client of toolsSseClients) {
      if (!client.writableEnded) {
        try {
          client.write(payload);
        } catch {
          toolsSseClients.delete(client);
        }
      } else {
        toolsSseClients.delete(client);
      }
    }
  };

  const dispose = () => {
    for (const client of toolsSseClients) {
      try {
        client.end();
      } catch {
        // ignore
      }
    }
    toolsSseClients.clear();
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const url = req.url?.split('?')[0];
    if (!url) return false;

    // 1. Pre-built standalone panel HTML & static assets (zero React requirement on host project)
    if (prebuiltPanelDir && req.method === 'GET') {
      if (url === '/devtools-panel.html' || url === '/__vibeness-web/panel' || url === '/__vibeness-web/panel/') {
        try {
          let html = readFileSync(path.join(prebuiltPanelDir, 'devtools-panel.html'), 'utf8');
          const injected = [
            `window.__VIBENESS_WEB_TOKEN__ = ${JSON.stringify(sessionToken)};`,
            registryUrl ? `window.__VIBENESS_WEB_REGISTRY_URL__ = ${JSON.stringify(registryUrl)};` : '',
          ]
            .filter(Boolean)
            .join('\n');
          html = html.replace('<head>', `<head>\n<script>${injected}</script>`);
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache');
          res.end(html);
          return true;
        } catch {
          res.statusCode = 500;
          res.end('Failed to load Vibeness Web DevTools panel');
          return true;
        }
      }

      if (url.startsWith('/__vibeness-web/panel/')) {
        const rel = url.slice('/__vibeness-web/panel/'.length);
        const abs = path.resolve(prebuiltPanelDir, rel);
        if (abs.startsWith(prebuiltPanelDir + path.sep) && existsSync(abs)) {
          const ext = path.extname(abs).toLowerCase();
          res.statusCode = 200;
          res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          res.end(readFileSync(abs));
          return true;
        }
      }
    }

    // 2. MCP HTTP endpoint
    if (url === '/__vibeness-web/mcp') {
      if (!verifyLocalRequest(req, sessionToken)) {
        sendJson(res, 403, { ok: false, error: 'Forbidden' });
        return true;
      }
      await mcpServer.handleMcpHttpRequest(req, res);
      return true;
    }

    // 3. Logo & Vite DevTools dock action
    if (req.method === 'GET' && url === '/__vibeness-web/logo.svg') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      try {
        res.end(readFileSync(path.join(packageRoot, 'assets', 'vibeness-web-devtools-logo.svg'), 'utf8'));
      } catch {
        res.statusCode = 404;
        res.end();
      }
      return true;
    }

    if (req.method === 'GET' && url === '/__vibeness-web/dock-action.js') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.end(`
export default function toggleWebDevtools(ctx) {
  try {
    const ch = new BroadcastChannel(${JSON.stringify(PICKER_CHANNEL_NAME)});
    ch.postMessage({ type: 'shell:toggle' });
    setTimeout(() => ch.close(), 50);
    setTimeout(() => {
      try {
        ctx?.docks?.switchEntry?.(null);
      } catch {}
    }, 0);
  } catch (err) {
    console.warn('[vibeness-web-devtools] toggle failed:', err);
  }
}
`);
      return true;
    }

    if (!url.startsWith(API_BASE)) {
      return false;
    }

    if (!verifyLocalRequest(req, sessionToken)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden' });
      return true;
    }

    const route = url.slice(API_BASE.length);

    if (req.method === 'GET' && route === '/bridge') {
      const parsedUrl = new URL(req.url || '/', 'http://localhost');
      const tabId = parsedUrl.searchParams.get('tabId') || undefined;
      const pageUrl = parsedUrl.searchParams.get('url') || undefined;
      const title = parsedUrl.searchParams.get('title') || undefined;
      const vw = Number(parsedUrl.searchParams.get('vw') || 0) || undefined;
      const vh = Number(parsedUrl.searchParams.get('vh') || 0) || undefined;
      mcpServer.registerBridgeClient(req, res, {
        tabId,
        url: pageUrl,
        title,
        width: vw,
        height: vh,
      });
      return true;
    }

    if (req.method === 'POST' && (route === '/bridge-meta' || route === '/bridge-active')) {
      try {
        const body = await readJsonBody<{
          tabId?: string;
          url?: string;
          title?: string;
          width?: number;
          height?: number;
          focused?: boolean;
        }>(req);
        if (body.tabId) {
          mcpServer.updateTabMeta(body.tabId, {
            url: body.url,
            title: body.title,
            width: body.width,
            height: body.height,
            focused: route === '/bridge-active' ? true : body.focused,
          });
        }
        sendJson(res, 200, { ok: true });
      } catch {
        sendJson(res, 400, { ok: false });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/bridge-result') {
      try {
        const body = await readJsonBody<{
          cmdId?: string;
          result?: unknown;
          error?: string;
        }>(req);
        if (body.cmdId) {
          mcpServer.handleBridgeResult(body.cmdId, body.result, body.error);
        }
        sendJson(res, 200, { ok: true });
      } catch {
        sendJson(res, 400, { ok: false });
      }
      return true;
    }

    if (req.method === 'GET' && route === '/tools/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      toolsSseClients.add(res);
      const hb = setInterval(() => {
        if (!res.writableEnded) res.write(': ping\n\n');
      }, 25000);
      hb.unref();
      req.on('close', () => {
        clearInterval(hb);
        toolsSseClients.delete(res);
      });
      return true;
    }

    if (req.method === 'GET' && route === '/tools') {
      const settings = toolsManager.getSettings();
      sendJson(res, 200, {
        tools: toolsManager.listTools(),
        order: settings.order,
        slots: settings.slots,
        history: toolsManager.getHistory(30),
      });
      return true;
    }

    if (req.method === 'POST' && route === '/tools/slot') {
      try {
        const body = await readJsonBody<{ toolId?: string; slot?: WebToolSlot }>(req);
        if (
          !body.toolId ||
          (body.slot !== 'none' &&
            body.slot !== 'dock' &&
            body.slot !== 'above-composer' &&
            body.slot !== 'plus-menu')
        ) {
          sendJson(res, 400, { ok: false, error: 'Invalid toolId or slot' });
          return true;
        }
        const settings = toolsManager.saveSlot(body.toolId, body.slot);
        sendJson(res, 200, { ok: true, slots: settings.slots });
      } catch {
        sendJson(res, 400, { ok: false });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/tools/order') {
      try {
        const body = await readJsonBody<{ order?: string[] }>(req);
        if (!Array.isArray(body.order)) {
          sendJson(res, 400, { ok: false, error: 'Missing order array' });
          return true;
        }
        const settings = toolsManager.saveOrder(body.order);
        sendJson(res, 200, { ok: true, order: settings.order });
      } catch {
        sendJson(res, 400, { ok: false });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/tools/run') {
      try {
        const body = await readJsonBody<{
          toolId?: string;
          action?: string;
          payload?: unknown;
        }>(req);
        if (!body.toolId || !body.action) {
          sendJson(res, 400, { ok: false, error: 'Missing toolId or action' });
          return true;
        }
        const result = await toolsManager.runServerAction(
          viteServer,
          body.toolId,
          body.action,
          body.payload,
        );
        sendJson(res, 200, { ok: true, result });
      } catch (err) {
        sendJson(res, 500, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/tools/log') {
      try {
        const body = await readJsonBody<{
          toolId?: string;
          action?: string;
          payload?: unknown;
        }>(req);
        if (body.toolId && body.action) {
          toolsManager.recordClientLog(body.toolId, body.action, body.payload);
        }
        sendJson(res, 200, { ok: true });
      } catch {
        sendJson(res, 400, { ok: false });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/tools/scope') {
      try {
        const body = await readJsonBody<{
          toolId?: string;
          scope?: 'local' | 'shared';
        }>(req);
        if (!body.toolId || (body.scope !== 'local' && body.scope !== 'shared')) {
          sendJson(res, 400, { ok: false, error: 'Invalid toolId or scope' });
          return true;
        }
        const moved = toolsManager.moveToolScope(body.toolId, body.scope);
        onToolsMutated?.();
        broadcastToolsUpdated();
        sendJson(res, 200, { ok: true, tool: moved, tools: toolsManager.listTools() });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/tools/delete') {
      try {
        const body = await readJsonBody<{ toolId?: string }>(req);
        if (!body.toolId) {
          sendJson(res, 400, { ok: false, error: 'Missing toolId' });
          return true;
        }
        const deleted = toolsManager.deleteTool(body.toolId);
        onToolsMutated?.();
        broadcastToolsUpdated();
        sendJson(res, 200, { ok: deleted, tools: toolsManager.listTools() });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === 'GET' && route === '/files') {
      const parsedUrl = new URL(req.url || '/', 'http://localhost');
      const q = (parsedUrl.searchParams.get('q') || '').trim().toLowerCase();
      const all = getProjectFiles();
      let matched: IndexedProjectFile[];
      if (!q) {
        matched = all.slice(0, 25);
      } else {
        const namePrefix: IndexedProjectFile[] = [];
        const nameSub: IndexedProjectFile[] = [];
        const pathSub: IndexedProjectFile[] = [];
        for (const f of all) {
          const nameL = f.name.toLowerCase();
          const pathL = f.path.toLowerCase();
          if (nameL.startsWith(q)) namePrefix.push(f);
          else if (nameL.includes(q)) nameSub.push(f);
          else if (pathL.includes(q)) pathSub.push(f);
        }
        matched = [...namePrefix, ...nameSub, ...pathSub].slice(0, 25);
      }
      sendJson(res, 200, { files: matched });
      return true;
    }

    if (req.method === 'GET' && route === '/events') {
      const parsedUrl = new URL(req.url || '/', 'http://localhost');
      const requestedThreadId = parsedUrl.searchParams.get('threadId');
      const thread = threadRegistry.getThread(requestedThreadId);

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });

      const writeEvent = (ev: ServerEvent) => {
        if (res.writableEnded) return;
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
      };

      writeEvent({
        type: 'threads',
        data: {
          threads: threadRegistry.listThreads(),
          activeThreadId: thread.id,
        },
      });
      writeEvent({ type: 'snapshot', data: thread.manager.getSnapshot() });

      const onEvent = (ev: ServerEvent) => writeEvent(ev);
      const onThreadsChanged = () => {
        writeEvent({
          type: 'threads',
          data: {
            threads: threadRegistry.listThreads(),
            activeThreadId: thread.id,
          },
        });
      };

      thread.manager.on('event', onEvent);
      const onMoved = (data: { threadId: string; nextThreadId: string }) => {
        if (data.threadId === thread.id) writeEvent({ type: 'moved', data });
      };
      threadRegistry.on('moved', onMoved);
      threadRegistry.on('threads_changed', onThreadsChanged);

      const heartbeat = setInterval(() => {
        if (!res.writableEnded) {
          res.write(': ping\n\n');
        }
      }, 20000);
      heartbeat.unref();

      req.on('close', () => {
        clearInterval(heartbeat);
        thread.manager.off('event', onEvent);
        threadRegistry.off('threads_changed', onThreadsChanged);
        threadRegistry.off('moved', onMoved);
      });
      return true;
    }

    if (req.method === 'POST' && route === '/threads') {
      try {
        const body = await readJsonBody<{ fromThreadId?: string; tabId?: string }>(req);
        const created = threadRegistry.createThread({
          fromThreadId: body.fromThreadId,
          boundTabId: body.tabId,
        });
        if (body.tabId) {
          mcpServer.bindTab(body.tabId, created.id);
        }
        sendJson(res, 200, {
          ok: true,
          threadId: created.id,
          threads: threadRegistry.listThreads(),
        });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to create thread',
        });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/threads/open-link') {
      try {
        const body = await readJsonBody<{ link?: string; tabId?: string }>(req);
        const opened = threadRegistry.openLink(body.link ?? '', body.tabId);
        if (body.tabId) mcpServer.bindTab(body.tabId, opened.id);
        sendJson(res, 200, { ok: true, threadId: opened.id, threads: threadRegistry.listThreads() });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return true;
    }

    if (req.method === 'POST' && (route === '/threads/offer' || route === '/threads/withdraw')) {
      try {
        const { threadId = '' } = await readJsonBody<{ threadId?: string }>(req);
        const link = route === '/threads/offer' ? threadRegistry.offer(threadId) : undefined;
        if (!link) threadRegistry.withdraw(threadId);
        sendJson(res, 200, { ok: true, link, threads: threadRegistry.listThreads() });
      } catch (err) {
        sendJson(res, 409, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/threads/rename') {
      try {
        const body = await readJsonBody<{ threadId?: string; title?: string }>(req);
        if (!body.threadId || typeof body.title !== 'string') {
          sendJson(res, 400, { ok: false, error: 'Missing threadId or title' });
          return true;
        }
        threadRegistry.renameThread(body.threadId, body.title);
        sendJson(res, 200, {
          ok: true,
          threads: threadRegistry.listThreads(),
        });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to rename thread',
        });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/threads/delete') {
      try {
        const body = await readJsonBody<{ threadId?: string }>(req);
        if (!body.threadId) {
          sendJson(res, 400, { ok: false, error: 'Missing threadId' });
          return true;
        }
        const { nextThreadId } = threadRegistry.deleteThread(body.threadId);
        sendJson(res, 200, {
          ok: true,
          nextThreadId,
          threads: threadRegistry.listThreads(),
        });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to delete thread',
        });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/send') {
      try {
        const body = await readJsonBody<{
          threadId?: string;
          text?: string;
          contexts?: ElementContext[];
          segments?: UserMessageSegment[];
          attachments?: FileAttachment[];
          tabId?: string;
        }>(req);
        threadRegistry.dropMoved();
        const thread = threadRegistry.getThread(body.threadId);
        if (body.threadId && thread.id !== body.threadId) throw new Error('This chat is not here any more.');
        if (body.tabId) {
          mcpServer.bindTab(body.tabId, thread.id);
          threadRegistry.setBoundTab(thread.id, body.tabId);
        }
        await addSources(viteServer ?? undefined, [
          ...(Array.isArray(body.contexts) ? body.contexts : []),
          ...(Array.isArray(body.segments) ? body.segments : []).flatMap((s) => (s.type === 'element' ? [s.context] : [])),
        ]);
        void thread.manager.sendMessage(
          body.text ?? '',
          Array.isArray(body.contexts) ? body.contexts : [],
          Array.isArray(body.segments) ? body.segments : undefined,
          Array.isArray(body.attachments) ? body.attachments : [],
        );
        sendJson(res, 200, { ok: true, threadId: thread.id });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : 'Invalid request',
        });
      }
      return true;
    }

    if (req.method === 'GET' && route === '/changes/diff') {
      const query = new URL(req.url || '/', 'http://localhost').searchParams;
      try {
        const changes = threadRegistry.getThread(query.get('threadId')).manager.changesOf(query.get('messageId') ?? '');
        sendJson(res, 200, { ok: true, diff: await diffOf(changes, query.get('file') ?? '') });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/changes/toggle') {
      try {
        const body = await readJsonBody<{ threadId?: string; messageId?: string }>(req);
        await threadRegistry.getThread(body.threadId).manager.toggleChanges(body.messageId ?? '');
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, 409, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/permission') {
      try {
        const body = await readJsonBody<{
          threadId?: string;
          requestId?: string;
          optionId?: string;
          cancelled?: boolean;
        }>(req);
        if (!body.requestId) {
          sendJson(res, 400, { ok: false, error: 'Missing requestId' });
          return true;
        }
        const thread = threadRegistry.getThread(body.threadId);
        const handled = thread.manager.respondPermission(
          body.requestId,
          body.optionId,
          Boolean(body.cancelled),
        );
        sendJson(res, 200, { ok: handled });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : 'Invalid request',
        });
      }
      return true;
    }

    if (req.method === 'GET' && route === '/providers') {
      try {
        const parsedUrl = new URL(req.url || '/', 'http://localhost');
        const refresh = parsedUrl.searchParams.get('refresh') === '1';
        const providers = await detectProvidersStatus(refresh);
        const recommendedId = await pickDefaultProviderId();
        const preferredProviderId = threadRegistry.getPreferredProviderId();
        sendJson(res, 200, { ok: true, providers, recommendedId, preferredProviderId });
      } catch (err) {
        sendJson(res, 500, {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to detect providers',
        });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/provider') {
      try {
        const body = await readJsonBody<{ threadId?: string; providerId?: string }>(req);
        if (!body.providerId) {
          sendJson(res, 400, { ok: false, error: 'Missing providerId' });
          return true;
        }
        const thread = threadRegistry.getThread(body.threadId);
        thread.manager.setProvider(body.providerId);
        threadRegistry.setPreferredProviderId(body.providerId);
        sendJson(res, 200, { ok: true, providerId: body.providerId });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : 'Invalid request',
        });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/model') {
      try {
        const body = await readJsonBody<{ threadId?: string; modelId?: string }>(req);
        if (!body.modelId) {
          sendJson(res, 400, { ok: false, error: 'Missing modelId' });
          return true;
        }
        const thread = threadRegistry.getThread(body.threadId);
        await thread.manager.setModel(body.modelId);
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : 'Invalid request',
        });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/effort') {
      try {
        const body = await readJsonBody<{ threadId?: string; effortId?: string }>(req);
        if (!body.effortId) {
          sendJson(res, 400, { ok: false, error: 'Missing effortId' });
          return true;
        }
        const thread = threadRegistry.getThread(body.threadId);
        await thread.manager.setEffort(body.effortId);
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : 'Invalid request',
        });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/mode') {
      try {
        const body = await readJsonBody<{ threadId?: string; modeId?: string }>(req);
        if (!body.modeId) {
          sendJson(res, 400, { ok: false, error: 'Missing modeId' });
          return true;
        }
        const thread = threadRegistry.getThread(body.threadId);
        await thread.manager.setMode(body.modeId);
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : 'Invalid request',
        });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/providers/probe') {
      try {
        const body = await readJsonBody<{ threadId?: string }>(req);
        const thread = threadRegistry.getThread(body.threadId);
        if (thread.id !== body.threadId) throw new Error('Chat not found.');
        await thread.manager.refreshModels();
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, 502, { ok: false, error: err instanceof Error ? err.message : 'Could not refresh models.' });
      }
      return true;
    }

    if (req.method === 'POST' && route === '/warmup') {
      const body = await readJsonBody<{ threadId?: string }>(req).catch(
        () => ({}) as { threadId?: string },
      );
      const thread = threadRegistry.getThread(body.threadId);
      thread.manager.warmUp();
      sendJson(res, 200, { ok: true });
      return true;
    }

    if (req.method === 'POST' && route === '/cancel') {
      const body = await readJsonBody<{ threadId?: string }>(req).catch(
        () => ({}) as { threadId?: string },
      );
      const thread = threadRegistry.getThread(body.threadId);
      thread.manager.cancel();
      sendJson(res, 200, { ok: true });
      return true;
    }

    if (req.method === 'POST' && route === '/reset') {
      const body = await readJsonBody<{ threadId?: string }>(req).catch(
        () => ({}) as { threadId?: string },
      );
      const thread = threadRegistry.getThread(body.threadId);
      thread.manager.reset();
      sendJson(res, 200, { ok: true });
      return true;
    }

    return false;
  };

  return {
    handle,
    broadcastToolsUpdated,
    dispose,
  };
}
