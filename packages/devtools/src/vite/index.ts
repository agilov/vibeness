/// <reference types="@vitejs/devtools-kit" />
import { existsSync, readFileSync, watch } from 'node:fs';
import path from 'node:path';
import type { Plugin, ViteDevServer } from 'vite';
import {
  createWebDevtoolsHttpHandler,
  getPrebuiltPanelDir,
  resolvePackageRoot,
} from '../core/http-handler.ts';
import { VitePageMcpServer } from '../core/page-mcp-server.ts';
import { createSessionToken } from '../core/security.ts';
import { ThreadRegistry } from '../core/thread-registry.ts';
import { WebToolsManager } from '../core/web-tools-manager.ts';
import { addSources } from '../core/source-location.ts';
import { UpdateWatcher } from '../core/update-watcher.ts';
import { getHostPickerScript } from './host-script.ts';

export interface VibenessWebDevtoolsOptions {
  /** Default ACP provider ID (defaults to 'agy') */
  provider?: string;
  /**
   * After a change of the code, waits for what Vite does not know about, such as a server that restarts.
   * Resolves with what is wrong, or null.
   */
  afterChange?: () => Promise<string | null>;
}

const VIRTUAL_SDK_ID = 'virtual:vibeness-web-sdk';
/** Pre-rename module id, kept so existing tool files keep working. */
const LEGACY_SDK_ID = 'virtual:vibecools-sdk';
const RESOLVED_SDK_ID = '\0virtual:vibeness-web-sdk';
const VIRTUAL_REGISTRY_ID = 'virtual:vibeness-web-registry';
const RESOLVED_REGISTRY_ID = '\0virtual:vibeness-web-registry';
const RUNTIME_REACT_ID = '\0vibeness-web-runtime-react';
const RUNTIME_JSX_ID = '\0vibeness-web-runtime-jsx';

const RUNTIME_SDK_CODE = `
const rt = window.__VIBENESS_WEB_RUNTIME__;
if (!rt || !rt.sdk) {
  throw new Error('[vibeness-web-devtools] Panel runtime not initialized');
}
export const defineTool = rt.sdk.defineTool;
export const WEB_TOOL_UI = rt.sdk.WEB_TOOL_UI;
export const { useCallback, useEffect, useMemo, useRef, useState } = rt.sdk;
export default rt.sdk;
`;

const RUNTIME_REACT_CODE = `
const R = window.__VIBENESS_WEB_RUNTIME__?.React;
if (!R) throw new Error('[vibeness-web-devtools] React runtime not initialized');
export default R;
export const {
  Children,
  Component,
  Fragment,
  PureComponent,
  StrictMode,
  Suspense,
  cloneElement,
  createContext,
  createElement,
  createRef,
  forwardRef,
  isValidElement,
  lazy,
  memo,
  startTransition,
  use,
  useActionState,
  useCallback,
  useContext,
  useDebugValue,
  useDeferredValue,
  useEffect,
  useId,
  useImperativeHandle,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useOptimistic,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} = R;
`;

const RUNTIME_JSX_CODE = `
const J = window.__VIBENESS_WEB_RUNTIME__?.jsxRuntime;
if (!J) throw new Error('[vibeness-web-devtools] JSX runtime not initialized');
export const jsx = J.jsx;
export const jsxs = J.jsxs;
export const jsxDEV = J.jsx;
export const Fragment = J.Fragment;
`;

export function vibenessWebDevtools(options: VibenessWebDevtoolsOptions = {}): Plugin {
  let registry: ThreadRegistry | null = null;
  let pageMcp: VitePageMcpServer | null = null;
  let toolsMgr: WebToolsManager | null = null;
  let pluginRootDir = process.cwd();
  let cleanupRegistered = false;
  const packageRoot = resolvePackageRoot();
  const sessionToken = createSessionToken();

  const shouldUsePrebuiltPanel = () => {
    if (!getPrebuiltPanelDir(packageRoot)) return false;
    if (process.env.VIBENESS_WEB_PREBUILT_PANEL === '1') return true;
    // Use source panel with HMR only when developing inside this package itself
    const isSelfDev =
      path.resolve(pluginRootDir) === path.resolve(packageRoot) &&
      existsSync(path.join(pluginRootDir, 'src', 'panel', 'main.tsx'));
    return !isSelfDev;
  };

  const ensureRegistry = (
    cwd: string,
    getMcpUrl: () => string | null,
    mcpServer: VitePageMcpServer,
  ) => {
    if (!registry) {
      registry = new ThreadRegistry(cwd, getMcpUrl, (threadId) => {
        mcpServer.unbindThread(threadId);
      });
    }
    if (!cleanupRegistered) {
      cleanupRegistered = true;
      const onExit = () => {
        registry?.dispose();
        pageMcp?.dispose();
      };
      process.once('SIGINT', onExit);
      process.once('SIGTERM', onExit);
      process.once('exit', onExit);
    }
    return registry;
  };

  return {
    name: 'vite-plugin-vibeness-web-devtools',
    // Before Vite's own resolver, which would hand tools the project's React instead of the panel's.
    enforce: 'pre',
    apply: 'serve',

    config() {
      return {
        server: {
          watch: {
            ignored: ['**/.vibeness/devtools/**'],
          },
        },
      };
    },

    configResolved(config) {
      pluginRootDir = config.root;
      if (!toolsMgr) {
        toolsMgr = new WebToolsManager(config.root);
      }
    },

    resolveId(id, importer) {
      if (id === VIRTUAL_SDK_ID || id === LEGACY_SDK_ID) return RESOLVED_SDK_ID;
      if (id === VIRTUAL_REGISTRY_ID || id.startsWith(VIRTUAL_REGISTRY_ID + '?')) {
        return `\0${id}`;
      }
      // Route React imports inside `.vibeness/devtools/` tools to the panel's bundled React 19
      // so Vue / Svelte / Solid / Vanilla / React 18 projects need zero React peer deps.
      if (
        shouldUsePrebuiltPanel() &&
        importer &&
        (importer.includes(`${path.sep}.vibeness${path.sep}devtools${path.sep}`) ||
          importer.includes('/.vibeness/devtools/'))
      ) {
        if (id === 'react') return RUNTIME_REACT_ID;
        if (id === 'react/jsx-runtime' || id === 'react/jsx-dev-runtime') {
          return RUNTIME_JSX_ID;
        }
      }
      return null;
    },

    load(id) {
      if (id === RESOLVED_SDK_ID) {
        if (shouldUsePrebuiltPanel()) {
          return RUNTIME_SDK_CODE;
        }
        const sdkAbs = path.join(packageRoot, 'src', 'panel', 'web-sdk.tsx');
        return `export * from ${JSON.stringify(sdkAbs)};\n`;
      }
      if (id === RUNTIME_REACT_ID) return RUNTIME_REACT_CODE;
      if (id === RUNTIME_JSX_ID) return RUNTIME_JSX_CODE;
      if (id === RESOLVED_REGISTRY_ID || id.startsWith(RESOLVED_REGISTRY_ID + '?')) {
        const mgr = toolsMgr ?? new WebToolsManager(pluginRootDir);
        return mgr.generateRegistryModuleCode();
      }
      return null;
    },

    handleHotUpdate({ file, server }) {
      const mgr = toolsMgr ?? new WebToolsManager(pluginRootDir);
      if (file.startsWith(mgr.getBaseDir())) {
        const regMod = server.moduleGraph.getModuleById(RESOLVED_REGISTRY_ID);
        if (regMod) server.moduleGraph.invalidateModule(regMod);
        const fileMod = server.moduleGraph.getModuleById(file);
        if (fileMod) server.moduleGraph.invalidateModule(fileMod);
        server.ws.send({
          type: 'custom',
          event: 'vibeness-web:updated',
          data: { tools: mgr.listTools() },
        });
        return [];
      }
      return undefined;
    },

    devtools: {
      setup(ctx) {
        ctx.docks.register({
          id: 'vibeness-web-devtools',
          title: 'Vibeness Web DevTools',
          icon: '/__vibeness-web/logo.svg',
          type: 'action',
          action: {
            importFrom: '/__vibeness-web/dock-action.js',
          },
        });
      },
    },

    transformIndexHtml: {
      order: 'pre',
      handler(_html, ctx) {
        if (ctx.path.includes('devtools-panel.html')) {
          return [
            {
              tag: 'script',
              children: `window.__VIBENESS_WEB_TOKEN__ = ${JSON.stringify(sessionToken)};`,
              injectTo: 'head-prepend',
            },
          ];
        }
        return [
          {
            tag: 'script',
            attrs: { type: 'module', 'data-vite-claude-picker': 'true' },
            children: getHostPickerScript(sessionToken),
            injectTo: 'body',
          },
        ];
      },
    },

    configureServer(server: ViteDevServer) {
      const mcpServer = new VitePageMcpServer();
      pageMcp = mcpServer;
      const toolsMgrInst = toolsMgr ?? new WebToolsManager(server.config.root);
      toolsMgr = toolsMgrInst;
      mcpServer.setWebToolsManager(toolsMgrInst);
      mcpServer.updates = new UpdateWatcher(server, options.afterChange);
      mcpServer.addSources = (result) => addSources(server, [result]);

      const getMcpUrl = (): string | null => {
        const addr = server.httpServer?.address();
        const port =
          addr && typeof addr === 'object' && addr.port
            ? addr.port
            : (server.config.server.port ?? 5173);
        return `http://localhost:${port}/__vibeness-web/mcp?token=${encodeURIComponent(sessionToken)}`;
      };

      const threadRegistry = ensureRegistry(server.config.root, getMcpUrl, mcpServer);

      const invalidateAndNotifyTools = (changedAbsPath?: string) => {
        const regMod = server.moduleGraph.getModuleById(RESOLVED_REGISTRY_ID);
        if (regMod) server.moduleGraph.invalidateModule(regMod);
        if (changedAbsPath) {
          const fileMod = server.moduleGraph.getModuleById(changedAbsPath);
          if (fileMod) server.moduleGraph.invalidateModule(fileMod);
        }
        server.ws.send({
          type: 'custom',
          event: 'vibeness-web:updated',
          data: { tools: toolsMgrInst.listTools() },
        });
        httpController.broadcastToolsUpdated();
      };

      const httpController = createWebDevtoolsHttpHandler({
        rootDir: server.config.root,
        sessionToken,
        mcpServer,
        threadRegistry,
        toolsManager: toolsMgrInst,
        viteServer: server,
        servePrebuiltPanel: shouldUsePrebuiltPanel(),
        onToolsMutated: () => {
          const regMod = server.moduleGraph.getModuleById(RESOLVED_REGISTRY_ID);
          if (regMod) server.moduleGraph.invalidateModule(regMod);
          server.ws.send({
            type: 'custom',
            event: 'vibeness-web:updated',
            data: { tools: toolsMgrInst.listTools() },
          });
        },
      });

      toolsMgrInst.ensureDirs();
      const toolsDir = toolsMgrInst.getBaseDir();
      let toolsNotifyTimer: ReturnType<typeof setTimeout> | null = null;
      const notifyToolsChanged = (changedAbsPath?: string) => {
        if (toolsNotifyTimer) clearTimeout(toolsNotifyTimer);
        toolsNotifyTimer = setTimeout(() => {
          toolsNotifyTimer = null;
          invalidateAndNotifyTools(changedAbsPath);
        }, 60);
      };

      let toolsFsWatcher: ReturnType<typeof watch> | null = null;
      try {
        toolsFsWatcher = watch(toolsDir, { recursive: true }, (_eventType, filename) => {
          const abs = filename ? path.join(toolsDir, String(filename)) : undefined;
          notifyToolsChanged(abs);
        });
      } catch {
        server.watcher.add(toolsDir);
        server.watcher.on('add', (p) => { if (p.startsWith(toolsDir)) notifyToolsChanged(p); });
        server.watcher.on('unlink', (p) => { if (p.startsWith(toolsDir)) notifyToolsChanged(p); });
        server.watcher.on('change', (p) => { if (p.startsWith(toolsDir)) notifyToolsChanged(p); });
      }

      const buildWatcher = shouldUsePrebuiltPanel() ? watchOwnBuild(server, mcpServer) : null;

      server.httpServer?.once('close', () => {
        buildWatcher?.close();
        toolsFsWatcher?.close();
        httpController.dispose();
        threadRegistry.dispose();
        mcpServer.dispose();
        registry = null;
        pageMcp = null;
      });

      server.middlewares.use(async (req, res, next) => {
        const handled = await httpController.handle(req, res);
        if (!handled) next();
      });
    },
  };
}

const readOrNull = (file: string) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

/**
 * Follows new builds of this package while a project uses the built one: a new panel reloads in the
 * open pages; new server code only says it needs a restart, because this process already runs the old.
 */
function watchOwnBuild(server: ViteDevServer, mcpServer: VitePageMcpServer) {
  const dist = path.join(resolvePackageRoot(), 'dist');
  const panelHtml = path.join(dist, 'panel', 'devtools-panel.html');
  const serverCode = path.join(dist, 'index.js');
  let panel = readOrNull(panelHtml);
  const running = readOrNull(serverCode);
  let toldStale = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const check = () => {
    timer = null;
    const nextPanel = readOrNull(panelHtml);
    // Missing while a build empties the folder; the finished build writes it again.
    if (nextPanel !== null && nextPanel !== panel) {
      panel = nextPanel;
      mcpServer.notifyTabs({ type: 'panel-updated' });
      server.config.logger.info('[vibeness-web-devtools] new panel build, reloaded in the open pages', { timestamp: true });
    }
    const nextCode = readOrNull(serverCode);
    if (!toldStale && nextCode !== null && nextCode !== running) {
      toldStale = true;
      server.config.logger.warn('[vibeness-web-devtools] its server code was rebuilt: restart the dev server to use it', { timestamp: true });
    }
  };

  try {
    return watch(dist, { recursive: true }, () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(check, 300);
    });
  } catch {
    return null;
  }
}
