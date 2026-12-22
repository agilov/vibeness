#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync, watch } from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib';
import { createWebDevtoolsHttpHandler, resolvePackageRoot } from './core/http-handler.ts';
import { VitePageMcpServer } from './core/page-mcp-server.ts';
import { createSessionToken } from './core/security.ts';
import { ThreadRegistry } from './core/thread-registry.ts';
import { PICKER_CHANNEL_NAME } from './core/types.ts';
import { WebToolsManager } from './core/web-tools-manager.ts';
import { getHostPickerScript } from './vite/host-script.ts';

const RUNTIME_MODULES: Record<string, string> = {
  '/__vibeness-web/runtime/sdk.js': `
const rt = window.__VIBENESS_WEB_RUNTIME__;
if (!rt || !rt.sdk) throw new Error('[vibeness-web-devtools] Panel runtime not initialized');
export const defineTool = rt.sdk.defineTool;
export const WEB_TOOL_UI = rt.sdk.WEB_TOOL_UI;
export const { useCallback, useEffect, useMemo, useRef, useState } = rt.sdk;
export default rt.sdk;
`,
  '/__vibeness-web/runtime/react.js': `
const R = window.__VIBENESS_WEB_RUNTIME__?.React;
if (!R) throw new Error('[vibeness-web-devtools] React runtime not initialized');
export default R;
export const {
  Children, Component, Fragment, PureComponent, StrictMode, Suspense,
  cloneElement, createContext, createElement, createRef, forwardRef,
  isValidElement, lazy, memo, startTransition, use, useActionState,
  useCallback, useContext, useDebugValue, useDeferredValue, useEffect,
  useId, useImperativeHandle, useInsertionEffect, useLayoutEffect,
  useMemo, useOptimistic, useReducer, useRef, useState,
  useSyncExternalStore, useTransition,
} = R;
`,
  '/__vibeness-web/runtime/jsx.js': `
const J = window.__VIBENESS_WEB_RUNTIME__?.jsxRuntime;
if (!J) throw new Error('[vibeness-web-devtools] JSX runtime not initialized');
export const jsx = J.jsx;
export const jsxs = J.jsxs;
export const jsxDEV = J.jsx;
export const Fragment = J.Fragment;
`,
};

function rewriteToolImports(code: string): string {
  return code
    .replace(/(['"])virtual:(?:vibeness-web|vibecools)-sdk\1/g, "'/__vibeness-web/runtime/sdk.js'")
    .replace(/(['"])react\/jsx-dev-runtime\1/g, "'/__vibeness-web/runtime/jsx.js'")
    .replace(/(['"])react\/jsx-runtime\1/g, "'/__vibeness-web/runtime/jsx.js'")
    .replace(/(['"])react\1/g, "'/__vibeness-web/runtime/react.js'");
}

async function transpileTsxToEsm(source: string, filePath: string): Promise<string> {
  // 1. Native Bun transpiler (instant when running under Bun!)
  const bunGlobal = (globalThis as unknown as {
    Bun?: {
      Transpiler: new (opts: { loader: string; target?: string }) => {
        transformSync: (code: string) => string;
      };
    };
  }).Bun;
  if (bunGlobal?.Transpiler) {
    const loader = filePath.endsWith('.tsx')
      ? 'tsx'
      : filePath.endsWith('.ts')
        ? 'ts'
        : filePath.endsWith('.jsx')
          ? 'jsx'
          : 'js';
    const transpiler = new bunGlobal.Transpiler({ loader, target: 'browser' });
    return rewriteToolImports(transpiler.transformSync(source));
  }

  // 2. TypeScript compiler API fallback (available in most Node TS projects)
  try {
    const tsMod = await import('typescript');
    const ts = tsMod.default ?? tsMod;
    const out = ts.transpileModule(source, {
      fileName: filePath,
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    return rewriteToolImports(out.outputText);
  } catch {
    throw new Error(
      'Unable to transpile .vibeness/web-devtools TSX tool in standalone proxy mode. Run with Bun (`bunx @vibeness/web-devtools`) or install `typescript` in your project.',
    );
  }
}

function printHelp(): void {
  console.log(`
Vibeness Web DevTools — Standalone Dev Proxy & Live AI Tools

Usage:
  vibeness-web-devtools --proxy <target-url> [options]

Options:
  --proxy, -p <url>   Target dev server URL to proxy (e.g. http://localhost:3000)
  --port <number>     Local port for the Vibeness Web DevTools proxy (default: 4173)
  --cwd <path>        Project root directory for .vibeness/web-devtools/ and agent (default: process.cwd())
  --help, -h          Show this help message
  --version, -v       Show version

Examples:
  npx @vibeness/web-devtools --proxy http://localhost:3000
  bunx @vibeness/web-devtools --proxy http://localhost:3000 --port 4173
`);
}

function parseArgs(argv: string[]): {
  proxy?: string;
  port: number;
  cwd: string;
  help: boolean;
  version: boolean;
} {
  let proxy: string | undefined;
  let port = 4173;
  let cwd = process.cwd();
  let help = false;
  let version = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--version' || arg === '-v') {
      version = true;
    } else if (arg === '--proxy' || arg === '-p') {
      proxy = argv[++i];
    } else if (arg.startsWith('--proxy=')) {
      proxy = arg.slice('--proxy='.length);
    } else if (arg === '--port') {
      port = Number(argv[++i]) || 4173;
    } else if (arg.startsWith('--port=')) {
      port = Number(arg.slice('--port='.length)) || 4173;
    } else if (arg === '--cwd') {
      cwd = path.resolve(argv[++i] || process.cwd());
    } else if (arg.startsWith('--cwd=')) {
      cwd = path.resolve(arg.slice('--cwd='.length));
    }
  }

  return { proxy, port, cwd, help, version };
}

function buildStandaloneHostSnippet(sessionToken: string): string {
  // In standalone proxy mode (no Vite DevTools dock), auto-open or show a subtle toggle crystal pill
  const launcher = `
(() => {
  if (window.self !== window.top) return;
  if (document.querySelector('[data-vite-claude-picker="standalone-launcher"]')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.setAttribute('data-vite-claude-picker', 'standalone-launcher');
  btn.title = 'Toggle Vibeness Web DevTools (Cmd+. / Ctrl+.)';
  Object.assign(btn.style, {
    position: 'fixed',
    right: '16px',
    bottom: '16px',
    zIndex: '2147483640',
    width: '34px',
    height: '34px',
    borderRadius: '9px',
    border: '1px solid rgba(139, 92, 246, 0.45)',
    background: '#131318',
    boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    padding: '0',
  });
  btn.innerHTML = '<img src="/__vibeness-web/logo.svg" width="18" height="18" alt="Vibeness Web DevTools" style="display:block;pointer-events:none;" />';
  btn.addEventListener('click', () => {
    try {
      const ch = new BroadcastChannel(${JSON.stringify(PICKER_CHANNEL_NAME)});
      ch.postMessage({ type: 'shell:toggle' });
      setTimeout(() => ch.close(), 50);
    } catch {}
  });
  document.documentElement.appendChild(btn);
})();
`;
  return `<script type="module" data-vite-claude-picker="true">${getHostPickerScript(sessionToken)}\n${launcher}</script>`;
}

export async function startStandaloneProxy(opts: {
  targetUrl: string;
  port: number;
  cwd: string;
}): Promise<http.Server> {
  const target = new URL(opts.targetUrl);
  const isHttps = target.protocol === 'https:';
  const targetPort = Number(target.port) || (isHttps ? 443 : 80);

  const sessionToken = createSessionToken();
  const mcpServer = new VitePageMcpServer();
  const toolsMgr = new WebToolsManager(opts.cwd);
  toolsMgr.ensureDirs();
  mcpServer.setWebToolsManager(toolsMgr);

  let activePort = opts.port;
  const getMcpUrl = () =>
    `http://localhost:${activePort}/__vibeness-web/mcp?token=${encodeURIComponent(sessionToken)}`;

  const threadRegistry = new ThreadRegistry(opts.cwd, getMcpUrl, (threadId) => {
    mcpServer.unbindThread(threadId);
  });

  const httpController = createWebDevtoolsHttpHandler({
    rootDir: opts.cwd,
    sessionToken,
    mcpServer,
    threadRegistry,
    toolsManager: toolsMgr,
    viteServer: null,
    servePrebuiltPanel: true,
    registryUrl: '/__vibeness-web/registry.js',
  });

  // Watch .vibeness/web-devtools/ and push SSE updates to panel
  let notifyTimer: ReturnType<typeof setTimeout> | null = null;
  let fsWatcher: ReturnType<typeof watch> | null = null;
  try {
    fsWatcher = watch(toolsMgr.getBaseDir(), { recursive: true }, () => {
      if (notifyTimer) clearTimeout(notifyTimer);
      notifyTimer = setTimeout(() => {
        notifyTimer = null;
        httpController.broadcastToolsUpdated();
      }, 60);
    });
  } catch {
    // ignore watcher failures on restricted filesystems
  }

  const hostSnippet = buildStandaloneHostSnippet(sessionToken);

  const server = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const pathname = (req.url || '/').split('?')[0];

    // 1. Runtime shims for .vibeness/web-devtools/*.tool.tsx in proxy mode
    if (req.method === 'GET' && RUNTIME_MODULES[pathname]) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.end(RUNTIME_MODULES[pathname]);
      return;
    }

    // 2. Dynamic .vibeness/web-devtools/ registry module for standalone proxy mode
    if (req.method === 'GET' && pathname === '/__vibeness-web/registry.js') {
      const tools = toolsMgr.listTools();
      const imports: string[] = [];
      const items: string[] = [];
      tools.forEach((meta, idx) => {
        const ident = `__vc_${idx}`;
        const url = `/__vibeness-web/tool-module?path=${encodeURIComponent(meta.clientPath)}&t=${meta.updatedAt}`;
        imports.push(`import * as ${ident} from ${JSON.stringify(url)};`);
        items.push(
          `  { meta: ${JSON.stringify(meta)}, definition: ${ident}.default ?? ${ident}.tool ?? null }`,
        );
      });
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.end(`${imports.join('\n')}\n\nexport const webTools = [\n${items.join(',\n')}\n];\nexport default webTools;\n`);
      return;
    }

    // 3. On-the-fly TSX transform for individual .vibeness/web-devtools tool files
    if (req.method === 'GET' && pathname === '/__vibeness-web/tool-module') {
      try {
        const parsed = new URL(req.url || '/', 'http://localhost');
        const rel = parsed.searchParams.get('path') || '';
        const abs = path.resolve(opts.cwd, rel);
        const base = toolsMgr.getBaseDir();
        if (!abs.startsWith(base + path.sep) || !existsSync(abs)) {
          res.statusCode = 404;
          res.end('// Tool not found');
          return;
        }
        const source = readFileSync(abs, 'utf8');
        const js = await transpileTsxToEsm(source, abs);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.end(js);
      } catch (err) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.end(`throw new Error(${JSON.stringify(err instanceof Error ? err.message : String(err))});`);
      }
      return;
    }

    // 4. Shared Vibeness Web DevTools HTTP API, MCP, and pre-built panel handler
    const handled = await httpController.handle(req, res);
    if (handled) return;

    // 5. Reverse-proxy to upstream target server & inject Vibeness Web DevTools shell into HTML responses
    const acceptHeader = String(req.headers.accept || '');
    const mightBeHtml = req.method === 'GET' && acceptHeader.includes('text/html');
    const localOrigin = `http://${req.headers.host || `localhost:${activePort}`}`;
    const proxyHeaders: http.OutgoingHttpHeaders = {
      ...req.headers,
      host: target.host,
    };
    if (typeof req.headers.origin === 'string' && req.headers.origin === localOrigin) {
      proxyHeaders.origin = target.origin;
    }
    if (typeof req.headers.referer === 'string' && req.headers.referer.startsWith(localOrigin)) {
      proxyHeaders.referer = target.origin + req.headers.referer.slice(localOrigin.length);
    }
    if (mightBeHtml) {
      proxyHeaders['accept-encoding'] = 'identity';
    }

    const sanitizeResponseHeaders = (
      rawHeaders: http.IncomingHttpHeaders,
    ): http.OutgoingHttpHeaders => {
      const headers: http.OutgoingHttpHeaders = { ...rawHeaders };
      delete headers['content-security-policy'];
      delete headers['content-security-policy-report-only'];
      delete headers['x-frame-options'];
      delete headers['strict-transport-security'];
      delete headers['cross-origin-embedder-policy'];
      delete headers['cross-origin-opener-policy'];

      if (typeof headers.location === 'string') {
        const loc = headers.location;
        if (loc.startsWith(target.origin)) {
          headers.location = localOrigin + loc.slice(target.origin.length);
        } else {
          // Also handle www <-> apex redirects on the same host
          try {
            const locUrl = new URL(loc);
            const stripWww = (h: string) => h.replace(/^www\./i, '').toLowerCase();
            if (stripWww(locUrl.hostname) === stripWww(target.hostname)) {
              headers.location = localOrigin + locUrl.pathname + locUrl.search + locUrl.hash;
            }
          } catch {
            // relative Location header — keep as-is
          }
        }
      }

      if (headers['set-cookie']) {
        const cookies = Array.isArray(headers['set-cookie'])
          ? headers['set-cookie']
          : [String(headers['set-cookie'])];
        headers['set-cookie'] = cookies.map((c) =>
          c
            .replace(/;\s*domain=[^;]+/gi, '')
            .replace(/;\s*secure\b/gi, '')
            .replace(/;\s*samesite=none/gi, '; SameSite=Lax'),
        );
      }

      return headers;
    };

    const transport = isHttps ? https : http;
    const proxyReq = transport.request(
      {
        hostname: target.hostname,
        port: targetPort,
        path: req.url || '/',
        method: req.method,
        headers: proxyHeaders,
      },
      (proxyRes) => {
        const contentType = String(proxyRes.headers['content-type'] || '');
        const isHtml = contentType.includes('text/html');

        if (isHtml) {
          const chunks: Buffer[] = [];
          proxyRes.on('data', (chunk: Buffer) => chunks.push(chunk));
          proxyRes.on('end', () => {
            let buf: Buffer = Buffer.concat(chunks);
            const enc = String(proxyRes.headers['content-encoding'] || '').toLowerCase();
            try {
              if (enc.includes('gzip')) buf = gunzipSync(buf);
              else if (enc.includes('br')) buf = brotliDecompressSync(buf);
              else if (enc.includes('deflate')) buf = inflateSync(buf);
            } catch {
              // fallback to raw buffer if decompression fails
            }
            let html = buf.toString('utf8');
            if (html.includes('</body>')) {
              html = html.replace('</body>', () => `${hostSnippet}\n</body>`);
            } else {
              html += `\n${hostSnippet}`;
            }
            const headers = sanitizeResponseHeaders(proxyRes.headers);
            delete headers['content-length'];
            delete headers['content-encoding'];
            res.writeHead(proxyRes.statusCode || 200, headers);
            res.end(html);
          });
        } else {
          const headers = sanitizeResponseHeaders(proxyRes.headers);
          res.writeHead(proxyRes.statusCode || 200, headers);
          proxyRes.pipe(res);
        }
      },
    );

    proxyReq.on('error', (err) => {
      if (!res.headersSent) {
        res.statusCode = 502;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.end(`Vibeness Web DevTools proxy error (${target.origin}): ${err.message}`);
      }
    });

    req.pipe(proxyReq);
  });

  // WebSocket upgrade passthrough (HMR, live reload, etc.)
  server.on('upgrade', (req, socket, head) => {
    const upstream = net.connect(targetPort, target.hostname, () => {
      const headerLines = [`${req.method || 'GET'} ${req.url || '/'} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const key = req.rawHeaders[i];
        const val = key.toLowerCase() === 'host' ? target.host : req.rawHeaders[i + 1];
        headerLines.push(`${key}: ${val}`);
      }
      upstream.write(headerLines.join('\r\n') + '\r\n\r\n');
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on('error', () => {
      try { socket.destroy(); } catch {}
    });
  });

  server.once('close', () => {
    fsWatcher?.close();
    httpController.dispose();
    threadRegistry.dispose();
    mcpServer.dispose();
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') activePort = addr.port;
      resolve();
    });
  });

  return server;
}

// Run CLI only when invoked directly (not when imported programmatically)
let isMain = false;
try {
  if (typeof process !== 'undefined' && process.argv[1]) {
    isMain = realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  }
} catch {
  isMain = false;
}

if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  if (args.version) {
    try {
      const pkg = JSON.parse(readFileSync(path.join(resolvePackageRoot(), 'package.json'), 'utf8')) as {
        version?: string;
      };
      console.log(pkg.version || '0.0.1');
    } catch {
      console.log('0.0.1');
    }
    process.exit(0);
  }
  if (args.help || !args.proxy) {
    printHelp();
    process.exit(args.help ? 0 : 1);
  }

  startStandaloneProxy({
    targetUrl: args.proxy,
    port: args.port,
    cwd: args.cwd,
  })
    .then((srv) => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : args.port;
      console.log(`\n  Vibeness Web DevTools proxy ready`);
      console.log(`  ➜  Local:  http://localhost:${port}/`);
      console.log(`  ➜  Target: ${args.proxy}`);
      console.log(`  ➜  Root:   ${args.cwd}\n`);
    })
    .catch((err) => {
      console.error('[vibeness-web-devtools] Failed to start proxy:', err instanceof Error ? err.message : err);
      process.exit(1);
    });
}
