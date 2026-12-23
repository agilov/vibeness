// First: it sets the PATH that everything else looks for programs in.
import { endWithParent, IS_PACKAGED } from './packaged.ts';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, watch, writeFileSync } from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AcpSessionManager } from './acp-session.ts';
import {
  CliSyncStore,
  deleteCliSessionFile,
  discoverCliSessions,
  parseCliSessionTranscript,
  resolveCliSessionFile,
} from './cli-sessions.ts';
import { ChatIndex, type ChatSource } from './chat-index.ts';
import { MessageStream } from './message-stream.ts';
import { Tasks } from './tasks.ts';
import { VibenessMcp } from './vibeness-mcp.ts';
import { LiveClaude, openClaudeSessions } from './live-claude.ts';
import { overlaps } from './scope.ts';
import type { OpenSession, Task } from './types.ts';
import { describeMcpServer, readClaudeMcpServers } from './guest-session.ts';
import { GuestChats, GuestStore } from './guests.ts';
import {
  createGuestLink,
  createPairingTokenForIdentity,
  loadOrCreateDaemonIdentity,
  RelayDaemonClient,
  saveDaemonIdentity,
  VIBENESS_VERSION,
} from './daemon.ts';
import { ExtensionsManager, ProfileSecretsStore } from './extensions.ts';
import { HostsStore } from './hosts.ts';
import {
  loadCustomHarnessPlugins,
  normalizeProviderCapabilities,
} from './harnesses/registry.ts';
import { HarnessInfoStore, readVersion, type HarnessInfo } from './harness-info.ts';
import {
  ProfileManager,
  getVibenessHome,
  type HarnessProfileConfig,
  type VibenessProfile,
} from './profiles.ts';
import { CATALOG_HARNESSES } from './harnesses/store.ts';
import {
  detectProvidersStatus,
  getHarnessesStore,
  invalidateProvidersCache,
  pickDefaultProviderId,
} from './providers.ts';
import { createSessionToken, verifyLocalRequest } from './security.ts';
import { SelfUpdateManager } from './self-update.ts';
import { resolveSourceLayout } from './source-layout.ts';
import { TerminalManager } from './terminal.ts';
import { ThreadRegistry } from './thread-registry.ts';
import {
  API_BASE,
  type ElementContext,
  type FileAttachment,
  type ServerEvent,
  type UserMessageSegment,
  type VibecoolSlot,
} from './types.ts';
import { VibecoolsManager } from './vibecools-manager.ts';

// ─── CLI subcommand: `vibenessd pair [--relay wss://...] [--direct https://...] [--rotate]` ───
if (process.argv[2] === 'pair') {
  const args = process.argv.slice(3);
  const getArg = (flag: string): string | undefined => {
    const idx = args.indexOf(flag);
    return idx !== -1 && args[idx + 1] ? args[idx + 1] : undefined;
  };
  const rotate = args.includes('--rotate');
  const relayArg = getArg('--relay');
  const directArg = getArg('--direct');
  const nameArg = getArg('--name');

  const identity = await loadOrCreateDaemonIdentity();
  if (relayArg) identity.relayUrl = relayArg;
  if (directArg) identity.directUrl = directArg;
  if (nameArg) identity.name = nameArg;
  if (rotate) {
    identity.pairSecret = createSessionToken();
    identity.directToken = createSessionToken();
  }
  saveDaemonIdentity(identity);

  const mode: 'relay' | 'direct' = relayArg
    ? 'relay'
    : directArg
      ? 'direct'
      : identity.relayUrl
        ? 'relay'
        : 'direct';

  try {
    const token = createPairingTokenForIdentity(identity, {
      mode,
      relayUrl: relayArg || identity.relayUrl,
      directUrl: directArg || identity.directUrl,
      name: nameArg || identity.name,
    });
    console.log('');
    console.log(`Vibeness Host Pairing (${identity.name} · ${identity.nodeId})`);
    console.log(`Transport: ${mode === 'relay' ? `E2EE Relay (${relayArg || identity.relayUrl})` : `Direct (${directArg || identity.directUrl})`}`);
    console.log('');
    console.log('Paste this pairing token in Vibeness -> Customize -> Hosts -> Add Host:');
    console.log('');
    console.log(token);
    console.log('');
    process.exit(0);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    console.error('Example: vibenessd pair --relay wss://relay.yourdomain.com');
    console.error('     or: vibenessd pair --direct https://vibeness.yourdomain.com');
    process.exit(1);
  }
}

const daemonIdentity = await loadOrCreateDaemonIdentity();
const IS_DAEMON = process.env.VIBENESS_DAEMON === '1' || process.argv[2] === 'daemon';
const ALLOW_REMOTE = IS_DAEMON || process.env.VIBENESS_ALLOW_REMOTE === '1';
const BIND_HOST = process.env.VIBENESS_HOST || '127.0.0.1';
const PORT = Number(process.env.VIBENESS_PORT || 1421);
const SESSION_TOKEN =
  process.env.VIBENESS_TOKEN || (IS_DAEMON ? daemonIdentity.directToken : createSessionToken());
const { repoRoot: APP_REPO_ROOT, desktopRoot: DESKTOP_ROOT, hasSource: HAS_SOURCE } = resolveSourceLayout(
  process.env.VIBENESS_SOURCE_ROOT || process.cwd(),
);
// Package scripts run with cwd = apps/desktop; open the whole checkout as the workspace then.
const INITIAL_WORKSPACE =
  process.env.VIBENESS_WORKSPACE ||
  (IS_PACKAGED
    ? new ProfileManager().getActiveProfile().baseDir
    : process.cwd() === DESKTOP_ROOT
      ? APP_REPO_ROOT
      : process.cwd());
const STATIC_UI_DIR = process.env.VIBENESS_UI_DIR || path.join(DESKTOP_ROOT, 'dist', 'ui');
const hostsStore = new HostsStore();
let relayDaemonClient: RelayDaemonClient | null = null;
const startedAt = Date.now();

const RUNTIME_MODULES: Record<string, string> = {
  '/__vibeness/runtime/sdk.js': `
const rt = window.__VIBECOOLS_RUNTIME__;
if (!rt || !rt.sdk) throw new Error('[vibeness] Runtime not initialized');
export const defineTool = rt.sdk.defineTool;
export const VIBECOOL_UI = rt.sdk.VIBECOOL_UI;
export const ds = rt.ds || {};
export const { useCallback, useEffect, useMemo, useRef, useState } = rt.sdk;
export default rt.sdk;
`,
  '/__vibeness/runtime/react.js': `
const R = window.__VIBECOOLS_RUNTIME__?.React;
if (!R) throw new Error('[vibeness] React runtime not initialized');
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
  '/__vibeness/runtime/jsx.js': `
const J = window.__VIBECOOLS_RUNTIME__?.jsxRuntime;
if (!J) throw new Error('[vibeness] JSX runtime not initialized');
export const jsx = J.jsx;
export const jsxs = J.jsxs;
export const jsxDEV = J.jsx;
export const Fragment = J.Fragment;
`,
  '/__vibeness/runtime/icons.js': `
const I = window.__VIBECOOLS_RUNTIME__?.icons || {};
export default I;
`,
};

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
};

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'target',
  '.vite',
  '.next',
  '.nuxt',
  'coverage',
]);

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function rewriteToolImports(code: string): string {
  return code
    .replace(/(['"])virtual:vibecools-sdk\1/g, "'/__vibeness/runtime/sdk.js'")
    .replace(/(['"])virtual:vibeness-sdk\1/g, "'/__vibeness/runtime/sdk.js'")
    .replace(/(['"])react\/jsx-dev-runtime\1/g, "'/__vibeness/runtime/jsx.js'")
    .replace(/(['"])react\/jsx-runtime\1/g, "'/__vibeness/runtime/jsx.js'")
    .replace(/(['"])react\1/g, "'/__vibeness/runtime/react.js'");
}

function transpileToolSource(source: string, filePath: string): string {
  const loader = filePath.endsWith('.tsx')
    ? 'tsx'
    : filePath.endsWith('.ts')
      ? 'ts'
      : filePath.endsWith('.jsx')
        ? 'jsx'
        : 'js';
  const transpiler = new Bun.Transpiler({
    loader,
    target: 'browser',
    tsconfig: {
      compilerOptions: {
        jsx: 'react',
        jsxFactory: 'window.__VIBECOOLS_RUNTIME__.React.createElement',
        jsxFragmentFactory: 'window.__VIBECOOLS_RUNTIME__.React.Fragment',
      },
    },
  });
  return rewriteToolImports(transpiler.transformSync(source));
}

function indexWorkspaceFiles(rootDir: string) {
  const results: Array<{ path: string; name: string; uri: string }> = [];
  const walk = (dir: string, prefix: string) => {
    if (results.length >= 2000) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= 2000) break;
      if (entry.isDirectory()) {
        if (IGNORED_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
        walk(path.join(dir, entry.name), prefix ? `${prefix}/${entry.name}` : entry.name);
      } else if (entry.isFile()) {
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        results.push({
          path: rel,
          name: entry.name,
          uri: pathToFileURL(path.join(dir, entry.name)).href,
        });
      }
    }
  };
  walk(rootDir, '');
  return results;
}

const profileManager = new ProfileManager();
const harnessInfo = new HarnessInfoStore(getVibenessHome());
const inFlightProbes = new Map<string, Promise<HarnessInfo | null>>();
const selfUpdateManager = new SelfUpdateManager(APP_REPO_ROOT);
if (IS_PACKAGED) endWithParent();
void loadCustomHarnessPlugins(DESKTOP_ROOT);
const terminalManager = new TerminalManager();
const extensionsManager = new ExtensionsManager(DESKTOP_ROOT);
extensionsManager.startWatching();
const secretsStore = new ProfileSecretsStore((profileId) =>
  path.join(getVibenessHome(), 'profiles', profileId, 'secrets.json'),
);

let activeWorkspace = INITIAL_WORKSPACE;
const registriesByKey = new Map<string, ThreadRegistry>();
function createToolsManager(): VibecoolsManager {
  const activeProfile = profileManager.getActiveProfile();
  const homeDir = getVibenessHome();
  return new VibecoolsManager(activeWorkspace, {
    homeDir,
    profileToolsDir: path.join(homeDir, 'profiles', activeProfile.id, 'tools'),
    globalToolsDir: path.join(homeDir, 'tools'),
  });
}

let toolsMgr = createToolsManager();
toolsMgr.ensureDirs();
let toolsFsWatchers: Array<ReturnType<typeof watch>> = [];
const toolsSseClients = new Set<ServerResponse>();

function broadcastToolsUpdated() {
  const payload = `data: ${JSON.stringify({ type: 'updated', ts: Date.now() })}\n\n`;
  for (const c of toolsSseClients) {
    if (!c.writableEnded) {
      try {
        c.write(payload);
      } catch {
        toolsSseClients.delete(c);
      }
    } else {
      toolsSseClients.delete(c);
    }
  }
}

function setupToolsWatcher() {
  for (const w of toolsFsWatchers) {
    try {
      w.close();
    } catch {
      // ignore
    }
  }
  toolsFsWatchers = [];
  toolsMgr = createToolsManager();
  toolsMgr.ensureDirs();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const trigger = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      broadcastToolsUpdated();
    }, 60);
  };
  for (const dir of toolsMgr.getWatchDirs()) {
    try {
      toolsFsWatchers.push(watch(dir, { recursive: true }, trigger));
    } catch {
      // ignore watcher failures
    }
  }
}

setupToolsWatcher();

const cliSyncStores = new Map<string, CliSyncStore>();

function getActiveCliSyncStore(): CliSyncStore {
  return getCliSyncStore(profileManager.getActiveProfile().id);
}

function getCliSyncStore(profileId: string): CliSyncStore {
  let store = cliSyncStores.get(profileId);
  if (!store) {
    const dir = path.join(getVibenessHome(), 'profiles', profileId);
    store = new CliSyncStore(dir);
    cliSyncStores.set(profileId, store);
  }
  return store;
}

function getActiveRegistry(): ThreadRegistry {
  return getProfileRegistry(profileManager.getActiveProfile().id);
}

function getProfileRegistry(key: string): ThreadRegistry {
  let reg = registriesByKey.get(key);
  if (!reg) {
    const storePath = path.join(getVibenessHome(), 'threads', `${key}.json`);
    reg = new ThreadRegistry(
      activeWorkspace,
      (threadId) => `http://127.0.0.1:${PORT}${vibenessMcp.pathFor({ profileId: key, threadId })}`,
      undefined,
      storePath,
      (providerId) => profileManager.resolveHarnessEnv(key, providerId),
      ({ providerId, externalSessionId }) => {
        if (externalSessionId) {
          getActiveCliSyncStore().dismiss(providerId, externalSessionId);
        }
      },
      {
        get: (harness) => harnessInfo.get(key, harness),
        save: (harness, offer) => void harnessInfo.save(key, harness, offer),
      },
    );
    registriesByKey.set(key, reg);
  }
  return reg;
}

// ─── What agents may see of the other chats ───
const mayReadChats = (profileId: string) => profileManager.getProfile(profileId)?.agentAccess?.chats === true;
const chatIndexes = new Map<string, ChatIndex>();

const vibenessMcp = new VibenessMcp({
  secret: SESSION_TOKEN,
  isAllowed: ({ profileId }) => mayReadChats(profileId),
  index({ profileId }) {
    let index = chatIndexes.get(profileId);
    if (!index) {
      index = new ChatIndex(path.join(getVibenessHome(), 'index', `${profileId}.db`));
      chatIndexes.set(profileId, index);
    }
    index.update(chatSources(profileId));
    return index;
  },
  hasTask: ({ profileId, threadId }) => Boolean(getTasks(profileId).byThread(threadId)),
  async proposeTask({ profileId, threadId }, draft) {
    const thread = getProfileRegistry(profileId).findThread(threadId);
    if (!thread) throw new Error('This chat is gone');
    const tasks = getTasks(profileId);
    const { id, folder, scope } = await tasks.create({
      ...draft,
      folder: thread.cwd,
      harness: draft.harness ?? thread.manager.getSnapshot().providerId,
      proposedBy: threadId,
    });
    const open = tasks.list().filter((t) => t.id !== id && t.folder === folder && ['proposed', 'todo', 'started'].includes(t.state));
    return { id, meets: open.filter((t) => overlaps(t.scope, scope)).map((t) => t.id) };
  },
  reportResult: ({ profileId, threadId }, summary) => void getTasks(profileId).report(threadId, summary),
  folderOf: ({ profileId, threadId }) => getProfileRegistry(profileId).findThread(threadId)?.cwd,
  journalDir: path.join(getVibenessHome(), 'journal'),
});

// ─── Tasks ───
const tasksByProfile = new Map<string, Tasks>();
const taskListeners = new Set<() => void>();

function getTasks(profileId = profileManager.getActiveProfile().id): Tasks {
  let tasks = tasksByProfile.get(profileId);
  if (!tasks) {
    const registry = getProfileRegistry(profileId);
    tasks = new Tasks(
      getVibenessHome(),
      profileId,
      {
        start({ folder, harness, title, message, like }) {
          const thread = registry.createThread({ cwd: folder, fromThreadId: like });
          thread.manager.setProvider(harness);
          registry.renameThread(thread.id, title);
          thread.manager.submit({ text: message, contexts: [], attachments: [] });
          return thread.id;
        },
        send(threadId, message) {
          const thread = registry.findThread(threadId);
          thread?.manager.submit({ text: message, contexts: [], attachments: [] });
          return Boolean(thread);
        },
        stop: (threadId) => registry.findThread(threadId)?.manager.stopAgent(),
        state(threadId) {
          const thread = registry.findThread(threadId);
          if (!thread) return null;
          const { isRunning, pendingPermissions } = thread.manager.getSnapshot();
          return { running: isRunning, asks: pendingPermissions.length > 0 };
        },
      },
      () => taskListeners.forEach((notify) => notify()),
    );
    tasksByProfile.set(profileId, tasks);
  }
  return tasks;
}

/** Chats of Vibeness, and sessions of the harnesses that are only on disk. Each conversation once. */
function chatSources(profileId: string): ChatSource[] {
  const registry = getProfileRegistry(profileId);
  const threads = registry.listForSearch();
  const inVibeness = new Map(threads.map((t) => [`${t.summary.providerId}:${t.sessionId}`, t]));
  const sources = new Map<string, ChatSource>();

  const settings = getCliSyncStore(profileId);
  for (const session of discoverCliSessions(
    (providerId) => profileManager.resolveHarnessEnv(profileId, providerId),
    registry.getImportedSessionIndex(),
  )) {
    const key = `${session.providerId}:${session.externalSessionId}`;
    // Deleted in Vibeness: it must not come back through the search.
    if (settings.isDismissed(session.providerId, session.externalSessionId)) continue;
    const thread = inVibeness.get(key)?.summary;
    const title = thread?.title || session.title;
    sources.set(key, {
      key,
      harness: session.providerId,
      title,
      cwd: thread?.cwd || session.cwd,
      updatedAt: Math.max(session.updatedAt, thread?.updatedAt ?? 0),
      running: thread?.isRunning ?? false,
      threadId: thread?.id ?? null,
      stamp: `${session.updatedAt}|${session.messageCount}|${title}`,
      load: () => parseCliSessionTranscript(session.providerId, session.filePath)?.messages ?? [],
    });
  }
  for (const { summary, sessionId, messages } of threads) {
    // The harness's own transcript is more complete, when there is one.
    const key = sessionId ? `${summary.providerId}:${sessionId}` : `thread:${summary.id}`;
    if (sources.has(key) || messages.length === 0) continue;
    const last = messages[messages.length - 1];
    sources.set(key, {
      key,
      harness: summary.providerId,
      title: summary.title,
      cwd: summary.cwd,
      updatedAt: summary.updatedAt,
      running: summary.isRunning,
      threadId: summary.id,
      stamp: `${messages.length}|${last.id}|${last.parts.length}|${last.finishedAt ?? ''}|${summary.title}`,
      load: () => messages,
    });
  }
  return [...sources.values()];
}

const guestChats = new GuestChats(new GuestStore(getVibenessHome()), getProfileRegistry);

function claudeMcpServers() {
  const env = profileManager.resolveHarnessEnv(profileManager.getActiveProfile().id, 'claude');
  return readClaudeMcpServers(activeWorkspace, { ...process.env, ...env });
}

/** Connects this machine to a relay, or moves it there from another one. */
function connectRelay(relayUrl: string): void {
  if (relayDaemonClient?.getRelayUrl() === relayUrl) return;
  relayDaemonClient?.stop();
  relayDaemonClient = new RelayDaemonClient({
    identity: daemonIdentity,
    localPort: PORT,
    localToken: SESSION_TOKEN,
    relayUrl,
    guests: guestChats,
  });
  relayDaemonClient.start();
}

function runCliSyncAndDiscovery(opts?: { autoImport?: boolean }) {
  const profile = profileManager.getActiveProfile();
  const reg = getActiveRegistry();
  const syncStore = getActiveCliSyncStore();
  const settings = syncStore.getSettings();
  const getEnv = (providerId: string) => profileManager.resolveHarnessEnv(profile.id, providerId);

  let sessions = discoverCliSessions(getEnv, reg.getImportedSessionIndex());
  let importedCount = 0;

  if (opts?.autoImport && settings.autoImportNew) {
    for (const s of sessions) {
      if (s.alreadyImported) continue;
      if (s.updatedAt <= settings.autoImportSince) continue;
      if (syncStore.isDismissed(s.providerId, s.externalSessionId)) continue;
      const parsed = parseCliSessionTranscript(s.providerId, s.filePath);
      if (parsed) {
        reg.importCliThread(parsed, s.filePath);
        importedCount++;
      }
    }
    if (importedCount > 0) {
      sessions = discoverCliSessions(getEnv, reg.getImportedSessionIndex());
    }
  }

  const importableCount = sessions.filter((s) => !s.alreadyImported).length;
  return { sessions, importableCount, importedCount, settings };
}

// ─── What the harnesses offer ───
/** Starts a harness, without a question to it, only to learn its models, modes and commands. */
function probeHarness(profileId: string, providerId: string): Promise<HarnessInfo | null> {
  const key = `${profileId}:${providerId}`;
  const running = inFlightProbes.get(key);
  if (running) return running;
  const probe = (async () => {
    const manager = new AcpSessionManager(
      activeWorkspace,
      providerId,
      () => null,
      undefined,
      (pid) => profileManager.resolveHarnessEnv(profileId, pid),
      {
        info: { get: () => null, save: (harness, offer) => void harnessInfo.save(profileId, harness, offer) },
      },
    );
    try {
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 15_000);
        manager.on('event', (ev: ServerEvent) => {
          if (ev.type !== 'status') return;
          const failed = ev.data.status === 'error';
          if (!failed && ev.data.capabilitiesSource !== 'live') return;
          clearTimeout(timeout);
          // Commands come right after the rest.
          setTimeout(resolve, failed || ev.data.availableCommands.length > 0 ? 0 : 1_500);
        });
        manager.warmUp();
      });
      return harnessInfo.get(profileId, providerId);
    } finally {
      manager.dispose();
      inFlightProbes.delete(key);
    }
  })();
  inFlightProbes.set(key, probe);
  return probe;
}

const HARNESS_CHECK_INTERVAL = 2 * 3_600_000;

/** Notices new versions, and starts a harness only then. See `needsProbe`. */
async function checkHarnesses(): Promise<void> {
  const profileId = profileManager.getActiveProfile().id;
  const env = {
    claude: profileManager.resolveHarnessEnv(profileId, 'claude'),
    codex: profileManager.resolveHarnessEnv(profileId, 'codex'),
  };
  for (const provider of await detectProvidersStatus(false, env)) {
    if (provider.health !== 'ready') continue;
    const binary = CATALOG_HARNESSES.find((h) => h.id === provider.id)?.binary ?? provider.id;
    const version = ['claude', 'codex', 'agy'].includes(provider.id) || binary !== provider.id ? await readVersion(binary) : null;
    // One after another: this is background work.
    if (harnessInfo.needsProbe(profileId, provider.id, version)) {
      harnessInfo.probed(profileId, provider.id);
      await probeHarness(profileId, provider.id);
    }
    if (version) harnessInfo.save(profileId, provider.id, { version });
  }
}

const checkQuietly = () => void checkHarnesses().catch(() => {});
setTimeout(checkQuietly, 20_000).unref();
setInterval(checkQuietly, HARNESS_CHECK_INTERVAL).unref();

// ─── Chats that are open in Claude Code at the same time ───
const liveClaude = new LiveClaude(getVibenessHome());
let openSessions: OpenSession[] = [];
const openSessionListeners = new Set<() => void>();

function claudeConfigDir(): string {
  const env = profileManager.resolveHarnessEnv(profileManager.getActiveProfile().id, 'claude');
  return env.CLAUDE_CONFIG_DIR || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

function followClaudeCode(): void {
  const configDir = claudeConfigDir();
  const registry = getActiveRegistry();
  const enabled = liveClaude.isInstalled(configDir);
  const open = new Map((enabled ? openClaudeSessions(configDir) : []).map((s) => [s.sessionId, s]));
  for (const id of registry.followLive(open, (sessionId) => liveClaude.isListening(sessionId))) {
    liveClaude.discard(id);
  }

  const known = registry.getImportedSessionIndex();
  const next = [...open.values()]
    .filter((s) => !known.has(`claude:${s.sessionId}`))
    .filter((s) => resolveCliSessionFile('claude', s.sessionId, () => ({ CLAUDE_CONFIG_DIR: configDir })))
    .map(({ sessionId, name, cwd, busy, app }) => ({ sessionId, title: name || path.basename(cwd), cwd, busy, app }));
  if (JSON.stringify(next) === JSON.stringify(openSessions)) return;
  openSessions = next;
  for (const notify of openSessionListeners) notify();
}

setInterval(() => {
  try {
    followClaudeCode();
  } catch {
    // The files belong to Claude Code and may change under our hands. Next time.
  }
}, 700);

// Lightweight background poll to auto-import new CLI sessions (only when enabled)
setInterval(() => {
  try {
    const syncStore = getActiveCliSyncStore();
    if (!syncStore.getSettings().autoImportNew) return;
    runCliSyncAndDiscovery({ autoImport: true });
  } catch {
    // ignore background scan errors
  }
}, 12_000);

function setCorsHeaders(req: IncomingMessage, res: ServerResponse) {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, x-vibeness-token, x-vibecools-token',
    );
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
  }
}

const server = http.createServer(async (req, res) => {
  setCorsHeaders(req, res);
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  const pathname = (req.url || '/').split('?')[0];

  // Unauthenticated health probe for Tauri Rust watchdog
  if (req.method === 'GET' && pathname === '/__vibeness/health') {
    sendJson(res, 200, { ok: true, pid: process.pid, workspace: activeWorkspace });
    return;
  }

  // Dev bootstrap endpoint (only when VIBENESS_DEV_NO_TAURI=1 so browser dev works seamlessly)
  if (
    req.method === 'GET' &&
    pathname === '/__vibeness/dev-bootstrap' &&
    process.env.VIBENESS_DEV_BOOTSTRAP === '1'
  ) {
    sendJson(res, 200, { token: SESSION_TOKEN, port: PORT });
    return;
  }

  // Runtime shims & on-the-fly Bun.Transpiler for .vibeness/tools/*.tool.tsx
  if (req.method === 'GET' && RUNTIME_MODULES[pathname]) {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(RUNTIME_MODULES[pathname]);
    return;
  }

  if (req.method === 'GET' && pathname === '/__vibeness/extensions-registry.js') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(extensionsManager.generateUiRegistryJs());
    return;
  }

  if (req.method === 'GET' && pathname === '/__vibeness/ext-ui-module') {
    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const file = parsed.searchParams.get('file') || '';
      const js = extensionsManager.transpileUiExtension(file);
      if (!js) {
        res.statusCode = 404;
        res.end('// Extension not found');
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.end(js);
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.end(
        `throw new Error(${JSON.stringify(err instanceof Error ? err.message : String(err))});`,
      );
    }
    return;
  }

  // Zero-build custom Bun server extensions: /__vibeness/ext/<extId>/<subRoute>
  if (pathname.startsWith('/__vibeness/ext/')) {
    if (!verifyLocalRequest(req, SESSION_TOKEN, ALLOW_REMOTE)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden' });
      return;
    }
    const rest = pathname.slice('/__vibeness/ext/'.length);
    const slashIdx = rest.indexOf('/');
    const extId = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
    const subRoute = slashIdx === -1 ? '/' : rest.slice(slashIdx);
    const activeProfile = profileManager.getActiveProfile();
    try {
      const handled = await extensionsManager.handleServerExtensionRequest(
        extId,
        subRoute,
        req,
        res,
        {
          profileId: activeProfile.id,
          workspace: activeWorkspace,
          secrets: secretsStore.forProfile(activeProfile.id),
        },
      );
      if (!handled) sendJson(res, 404, { ok: false, error: `Extension route not found: ${pathname}` });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }

  if (req.method === 'GET' && pathname === '/__vibeness/registry.js') {
    const tools = toolsMgr.listTools();
    const imports: string[] = [];
    const items: string[] = [];
    tools.forEach((meta, idx) => {
      if (meta.trusted === false) {
        items.push(`  { meta: ${JSON.stringify(meta)}, definition: null }`);
        return;
      }
      const ident = `__vn_${idx}`;
      const url = `/__vibeness/tool-module?id=${encodeURIComponent(meta.id)}&t=${meta.updatedAt}`;
      imports.push(`import * as ${ident} from ${JSON.stringify(url)};`);
      items.push(
        `  { meta: ${JSON.stringify(meta)}, definition: ${ident}.default ?? ${ident}.tool ?? null }`,
      );
    });
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.end(
      `${imports.join('\n')}\n\nexport const vibecools = [\n${items.join(',\n')}\n];\nexport default vibecools;\n`,
    );
    return;
  }

  if (req.method === 'GET' && pathname === '/__vibeness/tool-module') {
    try {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const id = parsed.searchParams.get('id') || parsed.searchParams.get('path') || '';
      const abs = toolsMgr.resolveClientFile(id);
      if (!abs || !existsSync(abs)) {
        res.statusCode = 404;
        res.end('// Tool not found');
        return;
      }
      const js = transpileToolSource(readFileSync(abs, 'utf8'), abs);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.end(js);
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.end(
        `throw new Error(${JSON.stringify(err instanceof Error ? err.message : String(err))});`,
      );
    }
    return;
  }

  // Its own address and rights: an agent must not get the token of the whole core.
  if (pathname.startsWith('/__vibeness/mcp/')) {
    await vibenessMcp.handle(req, res, pathname);
    return;
  }

  if (pathname.startsWith(API_BASE)) {
    if (!verifyLocalRequest(req, SESSION_TOKEN, ALLOW_REMOTE)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden' });
      return;
    }

    const route = pathname.slice(API_BASE.length);
    const threadRegistry = getActiveRegistry();

    // ─── Host Info & Pairing (vibenessd / Multi-Host) ───
    if (req.method === 'GET' && route === '/host/info') {
      const threads = threadRegistry.listThreads();
      const runningCount = threads.filter(
        (t) => t.status === 'running' || t.status === 'waiting_permission',
      ).length;
      sendJson(res, 200, {
        ok: true,
        nodeId: daemonIdentity.nodeId,
        name: daemonIdentity.name,
        hostname: os.hostname(),
        version: VIBENESS_VERSION,
        platform: `${process.platform}/${process.arch}`,
        daemonMode: IS_DAEMON,
        relayConnected: relayDaemonClient?.isConnected() ?? false,
        relayUrl: relayDaemonClient?.getRelayUrl() ?? daemonIdentity.relayUrl ?? null,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        workspace: activeWorkspace,
        threadsCount: threads.length,
        runningCount,
      });
      return;
    }

    // ─── Websites with access to a chat (see guests.ts) ───
    if (route === '/guests' && req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        relayUrl: daemonIdentity.relayUrl ?? null,
        mcpServers: Object.entries(claudeMcpServers()).map(([name, config]) => ({
          name,
          detail: describeMcpServer(config),
        })),
        guests: guestChats.store.list().map((g) => ({
          id: g.id,
          origin: g.origin,
          workspace: g.workspace,
          tools: g.tools,
          mcpServers: g.mcpServers,
          connected: Boolean(g.client),
          createdAt: g.createdAt,
          expiresAt: g.expiresAt,
          lastSeenAt: g.client?.lastSeenAt ?? null,
        })),
      });
      return;
    }

    if (route === '/guests' && req.method === 'POST') {
      const body = await readJsonBody<{
        origin?: string;
        relayUrl?: string;
        tools?: string;
        mcpServers?: string[];
      }>(req);
      const relayUrl = body.relayUrl?.trim() || daemonIdentity.relayUrl;
      try {
        if (!relayUrl || !/^(wss?|https?):\/\//i.test(relayUrl)) {
          throw new Error('Enter the address of a relay, for example wss://relay.example.com');
        }
        const tools = body.tools ?? 'project';
        if (tools !== 'project' && tools !== 'mcp') throw new Error('Unknown kind of access');
        const mcpServers = Array.isArray(body.mcpServers) ? body.mcpServers.map(String) : [];
        const known = claudeMcpServers();
        const missing = mcpServers.find((name) => !Object.hasOwn(known, name));
        if (missing) throw new Error(`Claude Code has no MCP server "${missing}"`);
        const { grant, secret } = guestChats.store.create({
          tools,
          mcpServers,
          origin: body.origin ?? '',
          workspace: activeWorkspace,
          profileId: profileManager.getActiveProfile().id,
        });
        if (daemonIdentity.relayUrl !== relayUrl) {
          daemonIdentity.relayUrl = relayUrl;
          saveDaemonIdentity(daemonIdentity);
        }
        connectRelay(relayUrl);
        sendJson(res, 200, {
          ok: true,
          id: grant.id,
          origin: grant.origin,
          link: createGuestLink(daemonIdentity, relayUrl, secret),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (route === '/guests' && req.method === 'DELETE') {
      const id = new URL(req.url || '/', 'http://localhost').searchParams.get('id') ?? '';
      sendJson(res, 200, { ok: guestChats.revoke(id) });
      return;
    }

    if (req.method === 'POST' && route === '/host/pair-token') {
      const body = await readJsonBody<{
        mode?: 'relay' | 'direct';
        relayUrl?: string;
        directUrl?: string;
        name?: string;
        rotate?: boolean;
      }>(req).catch(
        () =>
          ({} as {
            mode?: 'relay' | 'direct';
            relayUrl?: string;
            directUrl?: string;
            name?: string;
            rotate?: boolean;
          }),
      );
      if (body.relayUrl) daemonIdentity.relayUrl = body.relayUrl.trim();
      if (body.directUrl) daemonIdentity.directUrl = body.directUrl.trim();
      if (body.name?.trim()) daemonIdentity.name = body.name.trim();
      if (body.rotate) {
        daemonIdentity.pairSecret = createSessionToken();
        daemonIdentity.directToken = createSessionToken();
      }
      saveDaemonIdentity(daemonIdentity);

      // Start relay daemon client on-demand if a relayUrl was just configured
      if (daemonIdentity.relayUrl) connectRelay(daemonIdentity.relayUrl);

      try {
        const pairingToken = createPairingTokenForIdentity(daemonIdentity, {
          mode: body.mode,
          relayUrl: body.relayUrl || daemonIdentity.relayUrl,
          directUrl: body.directUrl || daemonIdentity.directUrl,
          name: body.name || daemonIdentity.name,
        });
        sendJson(res, 200, {
          ok: true,
          pairingToken,
          nodeId: daemonIdentity.nodeId,
          name: daemonIdentity.name,
          relayConnected: relayDaemonClient?.isConnected() ?? false,
        });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    // ─── Remote Hosts Registry (per-profile multi-host) ───
    if (req.method === 'GET' && route === '/hosts') {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const profileId = parsed.searchParams.get('profileId') || undefined;
      const all = parsed.searchParams.get('all') === '1';
      const hosts = await hostsStore.listHosts(all ? undefined : profileId);
      const clientIdentity = await hostsStore.getClientIdentity();
      sendJson(res, 200, { ok: true, hosts, clientIdentity });
      return;
    }

    if (req.method === 'POST' && route === '/hosts') {
      const body = await readJsonBody<{
        pairingToken?: string;
        profileId?: string;
        name?: string;
        directUrl?: string;
        directToken?: string;
        relayToken?: string;
      }>(req);
      const targetProfileId = body.profileId || profileManager.getActiveProfile().id;
      try {
        if (body.pairingToken?.trim()) {
          const host = await hostsStore.addFromPairingToken(
            body.pairingToken.trim(),
            targetProfileId,
            { name: body.name, relayToken: body.relayToken },
          );
          sendJson(res, 200, { ok: true, host });
          return;
        }
        if (body.directUrl?.trim()) {
          const host = await hostsStore.addDirectHost({
            name: body.name || '',
            directUrl: body.directUrl,
            directToken: body.directToken || '',
            profileId: targetProfileId,
          });
          sendJson(res, 200, { ok: true, host });
          return;
        }
        sendJson(res, 400, { ok: false, error: 'Provide either pairingToken or directUrl' });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return;
    }

    if (req.method === 'PATCH' && route === '/hosts') {
      const body = await readJsonBody<{
        id?: string;
        name?: string;
        profileIds?: string[];
        directUrl?: string;
        directToken?: string;
        relayUrl?: string;
        relayToken?: string;
        color?: string;
      }>(req);
      if (!body.id) {
        sendJson(res, 400, { ok: false, error: 'Missing host id' });
        return;
      }
      const updated = await hostsStore.updateHost(body.id, body);
      if (!updated) {
        sendJson(res, 404, { ok: false, error: 'Host not found' });
        return;
      }
      sendJson(res, 200, { ok: true, host: updated });
      return;
    }

    if (req.method === 'DELETE' && route === '/hosts') {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const id = parsed.searchParams.get('id') || '';
      if (!id) {
        sendJson(res, 400, { ok: false, error: 'Missing host id' });
        return;
      }
      const ok = await hostsStore.deleteHost(id);
      sendJson(res, ok ? 200 : 404, { ok });
      return;
    }

    // ─── Native OS Folder Picker (opens in user's home directory by default) ───
    if (req.method === 'GET' && route === '/fs/dirs') {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const rawPath = parsed.searchParams.get('path')?.trim() || '';
      const targetDir = rawPath
        ? path.resolve(rawPath.startsWith('~') ? path.join(os.homedir(), rawPath.slice(1)) : rawPath)
        : activeWorkspace;

      if (!existsSync(targetDir)) {
        sendJson(res, 404, { ok: false, error: `Directory not found: ${targetDir}` });
        return;
      }

      try {
        const entries = readdirSync(targetDir, { withFileTypes: true });
        const dirs = entries
          .filter(
            (e) =>
              e.isDirectory() &&
              !e.name.startsWith('.') &&
              !IGNORED_DIRS.has(e.name),
          )
          .map((e) => ({
            name: e.name,
            path: path.join(targetDir, e.name),
          }))
          .sort((a, b) => a.name.localeCompare(b.name))
          .slice(0, 80);

        const parent = path.dirname(targetDir);
        sendJson(res, 200, {
          ok: true,
          path: targetDir,
          parent: parent !== targetDir ? parent : null,
          home: os.homedir(),
          dirs,
        });
      } catch (err) {
        sendJson(res, 500, {
          ok: false,
          error: err instanceof Error ? err.message : 'Failed to list directory',
        });
      }
      return;
    }

    if (req.method === 'POST' && route === '/pick-directory') {
      const body = await readJsonBody<{ defaultPath?: string }>(req).catch(
        () => ({} as { defaultPath?: string }),
      );
      const startDir =
        body.defaultPath && existsSync(body.defaultPath) ? body.defaultPath : os.homedir();

      const pickMac = (): Promise<string | null> =>
        new Promise((resolve) => {
          const escaped = startDir.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
          const script = `POSIX path of (choose folder default location POSIX file "${escaped}" with prompt "Choose base folder for this profile")`;
          execFile('osascript', ['-e', script], { timeout: 120_000 }, (err, stdout) => {
            if (err) return resolve(null);
            const chosen = String(stdout || '').trim().replace(/\/+$/, '');
            resolve(chosen || null);
          });
        });

      const pickLinux = (): Promise<string | null> =>
        new Promise((resolve) => {
          execFile(
            'zenity',
            ['--file-selection', '--directory', `--filename=${startDir}/`],
            { timeout: 120_000 },
            (err, stdout) => {
              if (err) return resolve(null);
              const chosen = String(stdout || '').trim().replace(/\/+$/, '');
              resolve(chosen || null);
            },
          );
        });

      const picked =
        process.platform === 'darwin'
          ? await pickMac()
          : process.platform === 'linux'
            ? await pickLinux()
            : null;
      if (!picked) {
        sendJson(res, 200, { ok: false, cancelled: true });
      } else {
        sendJson(res, 200, {
          ok: true,
          path: picked,
          name: path.basename(picked) || picked,
          uri: pathToFileURL(picked).href,
        });
      }
      return;
    }

    // ─── Profiles API ───
    if (req.method === 'GET' && route === '/profiles') {
      const store = profileManager.list();
      const activeMeta = profileManager.getProfileMetadata(store.activeProfileId);
      sendJson(res, 200, { ok: true, ...store, activeMeta, homeDir: os.homedir() });
      return;
    }

    if (req.method === 'POST' && route === '/profiles') {
      try {
        const body = await readJsonBody<{
          name?: string;
          color?: string;
          icon?: string;
          baseDir?: string;
          defaultProviderId?: string;
          agentAccess?: VibenessProfile['agentAccess'];
          harnesses?: Partial<Record<'claude' | 'codex' | 'agy', HarnessProfileConfig>>;
        }>(req);
        const created = profileManager.createProfile({
          name: body.name || 'New Profile',
          color: body.color,
          icon: body.icon,
          baseDir: body.baseDir,
          defaultProviderId: body.defaultProviderId,
          agentAccess: body.agentAccess,
          harnesses: body.harnesses,
        });
        sendJson(res, 200, {
          ok: true,
          profile: created,
          ...profileManager.list(),
          activeMeta: profileManager.getProfileMetadata(created.id),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (req.method === 'POST' && route === '/profiles/update') {
      try {
        const body = await readJsonBody<{
          profileId?: string;
          name?: string;
          color?: string;
          icon?: string;
          baseDir?: string;
          agentAccess?: VibenessProfile['agentAccess'];
          harnesses?: Partial<Record<'claude' | 'codex' | 'agy', HarnessProfileConfig>>;
        }>(req);
        if (!body.profileId) {
          sendJson(res, 400, { ok: false, error: 'Missing profileId' });
          return;
        }
        const updated = profileManager.updateProfile(body.profileId, {
          name: body.name,
          color: body.color,
          icon: body.icon,
          baseDir: body.baseDir,
          agentAccess: body.agentAccess,
          harnesses: body.harnesses,
        });
        sendJson(res, 200, {
          ok: true,
          profile: updated,
          ...profileManager.list(),
          activeMeta: profileManager.getProfileMetadata(profileManager.getActiveProfile().id),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (req.method === 'POST' && route === '/profiles/active') {
      try {
        const body = await readJsonBody<{ profileId?: string }>(req);
        if (!body.profileId) {
          sendJson(res, 400, { ok: false, error: 'Missing profileId' });
          return;
        }
        const active = profileManager.setActiveProfile(body.profileId);
        setupToolsWatcher();
        broadcastToolsUpdated();
        sendJson(res, 200, {
          ok: true,
          ...profileManager.list(),
          activeMeta: profileManager.getProfileMetadata(active.id),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (req.method === 'POST' && route === '/profiles/harness') {
      try {
        const body = await readJsonBody<{
          profileId?: string;
          harnessId?: 'claude' | 'codex' | 'agy';
          config?: HarnessProfileConfig;
        }>(req);
        if (!body.profileId || !body.harnessId || !body.config) {
          sendJson(res, 400, { ok: false, error: 'Missing profileId, harnessId, or config' });
          return;
        }
        const updated = profileManager.updateHarnessConfig(
          body.profileId,
          body.harnessId,
          body.config,
        );
        sendJson(res, 200, {
          ok: true,
          profile: updated,
          ...profileManager.list(),
          activeMeta: profileManager.getProfileMetadata(profileManager.getActiveProfile().id),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (req.method === 'POST' && route === '/profiles/delete') {
      try {
        const body = await readJsonBody<{ profileId?: string }>(req);
        if (!body.profileId) {
          sendJson(res, 400, { ok: false, error: 'Missing profileId' });
          return;
        }
        const next = profileManager.deleteProfile(body.profileId);
        sendJson(res, 200, {
          ok: true,
          ...next,
          activeMeta: profileManager.getProfileMetadata(next.activeProfileId),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (req.method === 'GET' && route === '/profiles/vault-status') {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const profileId = parsed.searchParams.get('profileId') || profileManager.getActiveProfile().id;
      sendJson(res, 200, {
        ok: true,
        profileId,
        meta: profileManager.getProfileMetadata(profileId),
      });
      return;
    }

    if (req.method === 'POST' && route === '/profiles/vault-detach') {
      try {
        const body = await readJsonBody<{
          profileId?: string;
          harness?: 'claude' | 'codex';
          itemName?: string;
        }>(req);
        if (!body.profileId || !body.harness || !body.itemName) {
          sendJson(res, 400, { ok: false, error: 'Missing profileId, harness, or itemName' });
          return;
        }
        profileManager.detachVaultItem(body.profileId, body.harness, body.itemName);
        sendJson(res, 200, {
          ok: true,
          meta: profileManager.getProfileMetadata(body.profileId),
        });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    // ─── Workspace Context Chain Inspector ───
    if (req.method === 'GET' && route === '/workspace/context-chain') {
      const profile = profileManager.getActiveProfile();
      const home = os.homedir();
      const layers: Array<{
        dir: string;
        files: string[];
        isGitRoot: boolean;
        aboveGitRoot: boolean;
      }> = [];
      let cur = path.resolve(activeWorkspace);
      let passedGitRoot = false;
      const seen = new Set<string>();
      while (!seen.has(cur)) {
        seen.add(cur);
        const isGitRoot = existsSync(path.join(cur, '.git'));
        const files: string[] = [];
        for (const candidate of ['CLAUDE.md', 'AGENTS.md', '.mcp.json', '.claude', '.codex']) {
          // Skip ~/.claude and ~/.codex as directory-level hits since they are user-level homes
          if (cur === home && (candidate === '.claude' || candidate === '.codex')) continue;
          if (existsSync(path.join(cur, candidate))) {
            files.push(candidate);
          }
        }
        if (files.length > 0 || isGitRoot) {
          layers.push({ dir: cur, files, isGitRoot, aboveGitRoot: passedGitRoot });
        }
        if (isGitRoot) passedGitRoot = true;
        if (cur === home) break;
        const parent = path.dirname(cur);
        if (parent === cur) break;
        cur = parent;
      }
      sendJson(res, 200, {
        ok: true,
        cwd: activeWorkspace,
        profileId: profile.id,
        profileName: profile.name,
        meta: profileManager.getProfileMetadata(profile.id),
        layers,
      });
      return;
    }

    // ─── Integrated Terminal (Bun native PTY) API ───
    if (req.method === 'GET' && route === '/terminal') {
      sendJson(res, 200, { ok: true, sessions: terminalManager.list() });
      return;
    }

    if (req.method === 'POST' && route === '/terminal') {
      try {
        const body = await readJsonBody<{
          profileId?: string;
          cwd?: string;
          cols?: number;
          rows?: number;
        }>(req);
        const profile =
          (body.profileId ? profileManager.getProfile(body.profileId) : null) ??
          profileManager.getActiveProfile();
        const cwd =
          body.cwd && existsSync(body.cwd) && statSync(body.cwd).isDirectory()
            ? body.cwd
            : existsSync(activeWorkspace)
              ? activeWorkspace
              : profile.baseDir;
        const env = profileManager.resolveProfileTerminalEnv(profile.id);
        const info = terminalManager.create({
          profileId: profile.id,
          profileName: profile.name,
          cwd,
          env,
          cols: body.cols,
          rows: body.rows,
        });
        sendJson(res, 200, { ok: true, session: info });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (req.method === 'GET' && route === '/terminal/stream') {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const id = parsed.searchParams.get('id') || '';
      if (!id || !terminalManager.attachStream(id, res)) {
        sendJson(res, 404, { ok: false, error: 'Terminal session not found' });
      }
      return;
    }

    if (req.method === 'POST' && route === '/terminal/input') {
      const body = await readJsonBody<{ id?: string; data?: string }>(req);
      if (!body.id || typeof body.data !== 'string') {
        sendJson(res, 400, { ok: false, error: 'Missing id or data' });
        return;
      }
      const ok = terminalManager.write(body.id, body.data);
      sendJson(res, ok ? 200 : 404, { ok });
      return;
    }

    if (req.method === 'POST' && route === '/terminal/resize') {
      const body = await readJsonBody<{ id?: string; cols?: number; rows?: number }>(req);
      if (!body.id || !body.cols || !body.rows) {
        sendJson(res, 400, { ok: false, error: 'Missing id, cols, or rows' });
        return;
      }
      const ok = terminalManager.resize(body.id, body.cols, body.rows);
      sendJson(res, ok ? 200 : 404, { ok });
      return;
    }

    if (req.method === 'POST' && route === '/terminal/kill') {
      const body = await readJsonBody<{ id?: string }>(req);
      if (!body.id) {
        sendJson(res, 400, { ok: false, error: 'Missing id' });
        return;
      }
      const ok = terminalManager.kill(body.id);
      sendJson(res, 200, { ok });
      return;
    }

    // ─── Onboarding (first-run wizard) ───
    if (route === '/onboarding' && (req.method === 'GET' || req.method === 'POST')) {
      const file = path.join(getVibenessHome(), 'onboarding.json');
      if (req.method === 'POST') {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify({ completedAt: Date.now() }, null, 2));
      }
      sendJson(res, 200, { ok: true, done: existsSync(file) });
      return;
    }

    // ─── Workspace API ───
    if (req.method === 'GET' && route === '/workspace') {
      sendJson(res, 200, { ok: true, cwd: activeWorkspace, appRepoRoot: APP_REPO_ROOT });
      return;
    }

    if (req.method === 'POST' && route === '/workspace') {
      try {
        const body = await readJsonBody<{ cwd?: string }>(req);
        if (!body.cwd) {
          sendJson(res, 400, { ok: false, error: 'Missing cwd' });
          return;
        }
        const resolved = path.resolve(body.cwd);
        if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
          sendJson(res, 400, { ok: false, error: `Directory not found: ${resolved}` });
          return;
        }
        activeWorkspace = resolved;
        setupToolsWatcher();
        broadcastToolsUpdated();
        sendJson(res, 200, { ok: true, cwd: activeWorkspace });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    // ─── Extensions API ───
    if (req.method === 'GET' && route === '/extensions') {
      sendJson(res, 200, { ok: true, extensions: extensionsManager.listExtensions() });
      return;
    }

    if (req.method === 'GET' && route === '/extensions/events') {
      extensionsManager.registerSseClient(req, res);
      return;
    }

    // ─── Tasks ───
    if (route === '/tasks' || route.startsWith('/tasks/')) {
      const tasks = getTasks();
      try {
        if (req.method === 'GET') {
          const query = new URL(req.url || '/', 'http://localhost').searchParams;
          const id = query.get('id') ?? '';
          if (route === '/tasks') return sendJson(res, 200, { ok: true, tasks: tasks.list() });
          if (route === '/tasks/review') return sendJson(res, 200, { ok: true, review: await tasks.review(id) });
          if (route === '/tasks/diff') return sendJson(res, 200, { ok: true, diff: await tasks.diff(id, query.get('file') ?? '') });
        } else if (req.method === 'POST') {
          const body = await readJsonBody<{ id?: string; title?: string; brief?: string; scope?: unknown; harness?: string; folder?: string }>(req);
          const id = body.id ?? '';
          const steps: Record<string, () => Promise<Task> | Task> = {
            '/tasks': () =>
              tasks.create({
                title: body.title ?? '',
                brief: body.brief ?? '',
                scope: body.scope,
                harness: body.harness,
                folder: body.folder || activeWorkspace,
              }),
            '/tasks/update': () => tasks.update(id, body),
            '/tasks/start': () => tasks.start(id),
            '/tasks/accept': () => tasks.accept(id),
            '/tasks/drop': () => tasks.drop(id),
            '/tasks/solve': () => tasks.solveConflicts(id),
          };
          const step = steps[route];
          if (step) {
            const task = await step();
            if (!existsSync(activeWorkspace)) {
              activeWorkspace = tasks.projectOf(activeWorkspace);
              setupToolsWatcher();
            }
            return sendJson(res, 200, { ok: true, task, tasks: tasks.list() });
          }
        }
        sendJson(res, 404, { ok: false, error: `Unknown API route: ${route}` });
      } catch (err) {
        sendJson(res, 409, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    // ─── Self-Update & Safe-Mode Checkpoint API ───
    if (route.startsWith('/self-update/') && !HAS_SOURCE) {
      sendJson(res, 200, { ok: false, noSource: true, error: 'This copy of Vibeness has no source code to change.' });
      return;
    }

    if (req.method === 'GET' && route === '/self-update/status') {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const fetchRemote = parsed.searchParams.get('fetch') === '1';
      const status = await selfUpdateManager.getStatus(fetchRemote);
      sendJson(res, 200, {
        ok: true,
        status,
        agentMergePrompt: selfUpdateManager.buildAgentMergePrompt(status),
      });
      return;
    }

    if (req.method === 'POST' && route === '/self-update/checkpoint') {
      const body = await readJsonBody<{ label?: string }>(req).catch(() => ({} as { label?: string }));
      const result = await selfUpdateManager.createCheckpoint(body.label);
      sendJson(res, result.ok ? 200 : 400, result);
      return;
    }

    if (req.method === 'POST' && route === '/self-update/rollback') {
      const result = await selfUpdateManager.rollbackToLastCheckpoint();
      sendJson(res, result.ok ? 200 : 400, result);
      return;
    }

    if (req.method === 'POST' && route === '/self-update/custom-branch') {
      const body = await readJsonBody<{ branch?: string }>(req).catch(() => ({} as { branch?: string }));
      const result = await selfUpdateManager.ensureCustomBranch(body.branch || 'custom');
      sendJson(res, result.ok ? 200 : 400, result);
      return;
    }

    // ─── Tools API ───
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
      return;
    }

    if (req.method === 'GET' && route === '/tools') {
      const settings = toolsMgr.getSettings();
      sendJson(res, 200, {
        tools: toolsMgr.listTools(),
        order: settings.order,
        slots: settings.slots,
        history: toolsMgr.getHistory(30),
      });
      return;
    }

    if (req.method === 'POST' && route === '/tools/order') {
      const body = await readJsonBody<{ order?: string[] }>(req);
      if (!Array.isArray(body.order)) {
        sendJson(res, 400, { ok: false, error: 'Missing order' });
        return;
      }
      sendJson(res, 200, { ok: true, order: toolsMgr.saveOrder(body.order).order });
      return;
    }

    if (req.method === 'POST' && route === '/tools/slot') {
      const body = await readJsonBody<{ toolId?: string; slot?: VibecoolSlot }>(req);
      if (!body.toolId || !body.slot) {
        sendJson(res, 400, { ok: false, error: 'Missing toolId or slot' });
        return;
      }
      sendJson(res, 200, { ok: true, slots: toolsMgr.saveSlot(body.toolId, body.slot).slots });
      return;
    }

    if (req.method === 'POST' && route === '/tools/trust') {
      toolsMgr.trustWorkspace();
      broadcastToolsUpdated();
      sendJson(res, 200, { ok: true, trusted: true });
      return;
    }

    if (req.method === 'POST' && route === '/tools/run') {
      try {
        const body = await readJsonBody<{ toolId?: string; action?: string; payload?: unknown }>(req);
        if (!body.toolId || !body.action) {
          sendJson(res, 400, { ok: false, error: 'Missing toolId or action' });
          return;
        }
        const result = await toolsMgr.runServerAction(body.toolId, body.action, body.payload);
        sendJson(res, 200, { ok: true, result });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (req.method === 'POST' && route === '/tools/log') {
      const body = await readJsonBody<{ toolId?: string; action?: string; payload?: unknown }>(req).catch(
        () => ({} as { toolId?: string; action?: string; payload?: unknown }),
      );
      if (body.toolId && body.action) toolsMgr.recordClientLog(body.toolId, body.action, body.payload);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && route === '/tools/delete') {
      try {
        const body = await readJsonBody<{ toolId?: string }>(req);
        if (!body.toolId) {
          sendJson(res, 400, { ok: false, error: 'Missing toolId' });
          return;
        }
        const deleted = toolsMgr.deleteTool(body.toolId);
        broadcastToolsUpdated();
        sendJson(res, 200, { ok: deleted, tools: toolsMgr.listTools() });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    // ─── Files & Chat/ACP API ───
    if (req.method === 'GET' && route === '/files') {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const q = (parsed.searchParams.get('q') || '').trim().toLowerCase();
      const all = indexWorkspaceFiles(activeWorkspace);
      const matched = q
        ? all.filter((f) => f.name.toLowerCase().includes(q) || f.path.toLowerCase().includes(q)).slice(0, 25)
        : all.slice(0, 25);
      sendJson(res, 200, { files: matched });
      return;
    }

    if (req.method === 'GET' && route === '/events') {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const thread = threadRegistry.getThread(parsed.searchParams.get('threadId'));
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      const writeEvent = (ev: ServerEvent) => {
        if (!res.writableEnded) res.write(`data: ${JSON.stringify(ev)}\n\n`);
      };
      writeEvent({
        type: 'threads',
        data: { threads: threadRegistry.listThreads(), activeThreadId: thread.id },
      });
      // A desktop of an older version on another machine knows only whole messages.
      const stream = parsed.searchParams.get('patches') === '1' ? new MessageStream(writeEvent) : null;
      const onEvent = (ev: ServerEvent) => (stream ? stream.event(ev) : writeEvent(ev));
      onEvent({ type: 'snapshot', data: thread.manager.getSnapshot() });
      const onThreadsChanged = () =>
        writeEvent({
          type: 'threads',
          data: { threads: threadRegistry.listThreads(), activeThreadId: thread.id },
        });
      const onOpenSessions = () => writeEvent({ type: 'open_sessions', data: { sessions: openSessions } });
      onOpenSessions();
      openSessionListeners.add(onOpenSessions);
      let lastTasks = '';
      const onTasks = () => {
        const list = getTasks().list();
        // Every step of every chat ends up here; most change nothing about the tasks.
        const next = JSON.stringify(list);
        if (next === lastTasks) return;
        lastTasks = next;
        writeEvent({ type: 'tasks', data: { tasks: list } });
      };
      onTasks();
      taskListeners.add(onTasks);
      threadRegistry.on('threads_changed', onTasks);
      thread.manager.on('event', onEvent);
      threadRegistry.on('threads_changed', onThreadsChanged);
      const hb = setInterval(() => {
        if (!res.writableEnded) res.write(': ping\n\n');
      }, 20000);
      hb.unref();
      req.on('close', () => {
        clearInterval(hb);
        openSessionListeners.delete(onOpenSessions);
        taskListeners.delete(onTasks);
        threadRegistry.off('threads_changed', onTasks);
        stream?.close();
        thread.manager.off('event', onEvent);
        threadRegistry.off('threads_changed', onThreadsChanged);
      });
      return;
    }

    if (req.method === 'GET' && route === '/messages') {
      const query = new URL(req.url || '/', 'http://localhost').searchParams;
      const thread = threadRegistry.findThread(query.get('threadId') ?? '');
      const messages = thread?.manager.getSnapshot().messages ?? [];
      const end = messages.findIndex((m) => m.id === query.get('before'));
      const start = Math.max(0, end - 50);
      sendJson(res, end === -1 ? 404 : 200, { ok: end !== -1, messages: messages.slice(start, Math.max(end, 0)), earlier: start });
      return;
    }

    if (req.method === 'GET' && route === '/threads') {
      sendJson(res, 200, {
        ok: true,
        activeThreadId: threadRegistry.getThread().id,
        threads: threadRegistry.listThreads(),
      });
      return;
    }

    if (req.method === 'POST' && route === '/threads') {
      const body = await readJsonBody<{ fromThreadId?: string; cwd?: string }>(req).catch(
        () => ({} as { fromThreadId?: string; cwd?: string }),
      );
      const threadCwd =
        body.cwd && existsSync(body.cwd) && statSync(body.cwd).isDirectory()
          ? body.cwd
          : getTasks().projectOf(activeWorkspace);
      const created = threadRegistry.createThread({
        fromThreadId: body.fromThreadId,
        cwd: threadCwd,
      });
      sendJson(res, 200, { ok: true, threadId: created.id, threads: threadRegistry.listThreads() });
      return;
    }

    if (req.method === 'POST' && route === '/threads/rename') {
      const body = await readJsonBody<{ threadId?: string; title?: string }>(req);
      if (!body.threadId || typeof body.title !== 'string') {
        sendJson(res, 400, { ok: false, error: 'Missing threadId or title' });
        return;
      }
      threadRegistry.renameThread(body.threadId, body.title);
      sendJson(res, 200, { ok: true, threads: threadRegistry.listThreads() });
      return;
    }

    if (req.method === 'POST' && route === '/threads/delete') {
      const body = await readJsonBody<{ threadId?: string; deleteFromHarness?: boolean }>(req);
      if (!body.threadId) {
        sendJson(res, 400, { ok: false, error: 'Missing threadId' });
        return;
      }
      if (body.deleteFromHarness) {
        const target = threadRegistry.getThread(body.threadId);
        if (target && target.id === body.threadId) {
          const snap = target.manager.getSnapshot();
          const exported = target.manager.exportState();
          const sid = exported.sessionId || snap.sessionId || null;
          const activeProfile = profileManager.getActiveProfile();
          const getEnv = (pid: string) => profileManager.resolveHarnessEnv(activeProfile.id, pid);
          const filePath =
            target.externalFilePath ||
            (sid ? resolveCliSessionFile(snap.providerId, sid, getEnv) : null) ||
            '';
          if (filePath || sid) {
            deleteCliSessionFile(snap.providerId, filePath, getEnv, sid);
          }
        }
      }
      const { nextThreadId } = threadRegistry.deleteThread(body.threadId);
      sendJson(res, 200, { ok: true, nextThreadId, threads: threadRegistry.listThreads() });
      return;
    }

    // ─── CLI Sessions Import & Sync API ───
    if (req.method === 'GET' && route === '/cli-sessions') {
      const result = runCliSyncAndDiscovery({ autoImport: true });
      sendJson(res, 200, {
        ok: true,
        sessions: result.sessions,
        importableCount: result.importableCount,
        settings: result.settings,
      });
      return;
    }

    if (req.method === 'POST' && route === '/cli-sessions/import') {
      const body = await readJsonBody<{
        items?: Array<{ providerId: string; filePath: string; externalSessionId?: string }>;
        activateFirst?: boolean;
      }>(req);
      const items = Array.isArray(body.items) ? body.items : [];
      const syncStore = getActiveCliSyncStore();
      const importedThreadIds: string[] = [];

      for (const item of items) {
        if (!item || typeof item.providerId !== 'string' || typeof item.filePath !== 'string') {
          continue;
        }
        const parsed = parseCliSessionTranscript(item.providerId, item.filePath);
        if (!parsed) continue;
        syncStore.undismiss(parsed.providerId, parsed.externalSessionId);
        const rec = threadRegistry.importCliThread(parsed, item.filePath);
        importedThreadIds.push(rec.id);
      }

      const after = runCliSyncAndDiscovery({ autoImport: false });
      sendJson(res, 200, {
        ok: true,
        importedThreadIds,
        activeThreadId: body.activateFirst ? importedThreadIds[0] ?? null : null,
        threads: threadRegistry.listThreads(),
        importableCount: after.importableCount,
        sessions: after.sessions,
      });
      return;
    }

    if (req.method === 'POST' && route === '/cli-sessions/sync') {
      const body = await readJsonBody<{ threadId?: string; fullScan?: boolean }>(req).catch(
        () => ({} as { threadId?: string; fullScan?: boolean }),
      );
      const synced = body.threadId ? threadRegistry.syncThreadFromCli(body.threadId) : false;
      // When switching threads, only sync that thread (sub-millisecond stat check) unless fullScan requested
      if (body.threadId && body.fullScan === false) {
        sendJson(res, 200, { ok: true, synced });
        return;
      }
      const result = runCliSyncAndDiscovery({ autoImport: true });
      sendJson(res, 200, {
        ok: true,
        synced,
        importedCount: result.importedCount,
        importableCount: result.importableCount,
        threads: threadRegistry.listThreads(),
      });
      return;
    }

    if (route === '/live-sessions' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, enabled: liveClaude.isInstalled(claudeConfigDir()), sessions: openSessions });
      return;
    }

    if (route === '/live-sessions' && req.method === 'POST') {
      const body = await readJsonBody<{ enabled?: boolean }>(req);
      try {
        liveClaude.setInstalled(claudeConfigDir(), body.enabled === true);
        followClaudeCode();
        sendJson(res, 200, { ok: true, enabled: body.enabled === true, sessions: openSessions });
      } catch (err) {
        sendJson(res, 409, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (route === '/live-sessions/open' && req.method === 'POST') {
      const body = await readJsonBody<{ sessionId?: string }>(req);
      const configDir = claudeConfigDir();
      const known = openSessions.some((s) => s.sessionId === body.sessionId);
      const file = known && resolveCliSessionFile('claude', body.sessionId!, () => ({ CLAUDE_CONFIG_DIR: configDir }));
      const parsed = file ? parseCliSessionTranscript('claude', file) : null;
      if (!file || !parsed) {
        sendJson(res, 404, { ok: false, error: 'This session is not open in Claude Code any more.' });
        return;
      }
      const title = openSessions.find((s) => s.sessionId === body.sessionId)!.title;
      getActiveCliSyncStore().undismiss('claude', parsed.externalSessionId);
      const rec = threadRegistry.importCliThread({ ...parsed, title }, file);
      followClaudeCode();
      sendJson(res, 200, { ok: true, threadId: rec.id, threads: threadRegistry.listThreads() });
      return;
    }

    if (req.method === 'POST' && route === '/cli-sessions/settings') {
      const body = await readJsonBody<{ autoImportNew?: boolean }>(req);
      const syncStore = getActiveCliSyncStore();
      const settings = syncStore.update({ autoImportNew: body.autoImportNew });
      sendJson(res, 200, { ok: true, settings });
      return;
    }

    if (req.method === 'POST' && route === '/cli-sessions/delete') {
      const body = await readJsonBody<{
        items?: Array<{ providerId: string; externalSessionId: string; filePath: string; importedThreadId?: string }>;
      }>(req);
      const items = Array.isArray(body.items) ? body.items : [];
      const activeProfile = profileManager.getActiveProfile();
      const getEnv = (pid: string) => profileManager.resolveHarnessEnv(activeProfile.id, pid);
      let deletedCount = 0;

      for (const item of items) {
        if (!item || typeof item.providerId !== 'string' || typeof item.filePath !== 'string') continue;
        if (item.importedThreadId) {
          threadRegistry.deleteThread(item.importedThreadId);
        }
        if (deleteCliSessionFile(item.providerId, item.filePath, getEnv, item.externalSessionId)) {
          deletedCount++;
        }
      }

      const after = runCliSyncAndDiscovery({ autoImport: false });
      sendJson(res, 200, {
        ok: true,
        deletedCount,
        threads: threadRegistry.listThreads(),
        importableCount: after.importableCount,
        sessions: after.sessions,
      });
      return;
    }

    if (req.method === 'POST' && route === '/send') {
      const body = await readJsonBody<{
        threadId?: string;
        text?: string;
        contexts?: ElementContext[];
        segments?: UserMessageSegment[];
        attachments?: FileAttachment[];
        /** Stop the agent for this message instead of queueing it. */
        now?: boolean;
      }>(req);
      const thread = threadRegistry.getThread(body.threadId);
      const { sessionId } = thread.manager.exportState();
      if (thread.manager.liveLink && sessionId) {
        try {
          thread.manager.sendToLive(
            {
              text: body.text ?? '',
              contexts: Array.isArray(body.contexts) ? body.contexts : [],
              segments: Array.isArray(body.segments) ? body.segments : undefined,
              attachments: Array.isArray(body.attachments) ? body.attachments : [],
            },
            (prompt) => liveClaude.send(sessionId, prompt),
          );
          sendJson(res, 200, { ok: true, threadId: thread.id });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
        return;
      }
      thread.manager.submit(
        {
          text: body.text ?? '',
          contexts: Array.isArray(body.contexts) ? body.contexts : [],
          segments: Array.isArray(body.segments) ? body.segments : undefined,
          attachments: Array.isArray(body.attachments) ? body.attachments : [],
        },
        body.now === true,
      );
      sendJson(res, 200, { ok: true, threadId: thread.id });
      return;
    }

    if (req.method === 'POST' && route === '/queue') {
      const body = await readJsonBody<{ threadId?: string; id?: string; send?: boolean }>(req);
      const thread = threadRegistry.getThread(body.threadId);
      sendJson(res, 200, { ok: thread.manager.takeQueued(body.id ?? '', body.send === true) });
      return;
    }

    if (req.method === 'POST' && route === '/permission') {
      const body = await readJsonBody<{
        threadId?: string;
        requestId?: string;
        optionId?: string;
        cancelled?: boolean;
      }>(req);
      if (!body.requestId) {
        sendJson(res, 400, { ok: false, error: 'Missing requestId' });
        return;
      }
      const thread = threadRegistry.getThread(body.threadId);
      sendJson(res, 200, {
        ok: thread.manager.respondPermission(body.requestId, body.optionId, Boolean(body.cancelled)),
      });
      return;
    }

    // ─── Harnesses Management API (~/.vibeness/harnesses.json + Catalog + ACP Test) ───
    if (req.method === 'GET' && route === '/harnesses') {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const refresh = parsed.searchParams.get('refresh') === '1';
      const activeProfile = profileManager.getActiveProfile();
      const envByProvider = {
        claude: profileManager.resolveHarnessEnv(activeProfile.id, 'claude'),
        codex: profileManager.resolveHarnessEnv(activeProfile.id, 'codex'),
      };
      const all = await detectProvidersStatus(refresh, envByProvider, true);
      const storeData = getHarnessesStore().getData();
      sendJson(res, 200, {
        ok: true,
        active: all.map((p) => ({ ...p, version: harnessInfo.get(activeProfile.id, p.id)?.version })),
        hiddenIds: storeData.hiddenIds,
        enabledCatalogIds: storeData.enabledCatalogIds,
        custom: storeData.custom,
        catalog: CATALOG_HARNESSES,
      });
      return;
    }

    if (req.method === 'POST' && route === '/harnesses/enable') {
      try {
        const body = await readJsonBody<{ id?: string }>(req);
        if (!body.id) {
          sendJson(res, 400, { ok: false, error: 'Missing harness id' });
          return;
        }
        getHarnessesStore().enableCatalog(body.id);
        invalidateProvidersCache();
        sendJson(res, 200, { ok: true });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (req.method === 'POST' && route === '/harnesses/toggle-hidden') {
      const body = await readJsonBody<{ id?: string; hidden?: boolean }>(req);
      if (!body.id || typeof body.hidden !== 'boolean') {
        sendJson(res, 400, { ok: false, error: 'Missing id or hidden' });
        return;
      }
      getHarnessesStore().toggleHidden(body.id, body.hidden);
      invalidateProvidersCache();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && route === '/harnesses/custom') {
      try {
        const body = await readJsonBody<{
          name?: string;
          command?: string;
          args?: string[];
          loginCommand?: string;
          installCommand?: string;
          isolationEnvVar?: string;
          subtitle?: string;
        }>(req);
        const { entry } = getHarnessesStore().addCustom({
          name: body.name || '',
          command: body.command || '',
          args: body.args,
          loginCommand: body.loginCommand,
          installCommand: body.installCommand,
          isolationEnvVar: body.isolationEnvVar,
          subtitle: body.subtitle,
        });
        invalidateProvidersCache();
        sendJson(res, 200, { ok: true, entry });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (req.method === 'POST' && route === '/harnesses/remove') {
      const body = await readJsonBody<{ id?: string }>(req);
      if (!body.id) {
        sendJson(res, 400, { ok: false, error: 'Missing id' });
        return;
      }
      getHarnessesStore().remove(body.id);
      invalidateProvidersCache();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && route === '/harnesses/test') {
      const body = await readJsonBody<{ id?: string }>(req);
      if (!body.id) {
        sendJson(res, 400, { ok: false, error: 'Missing id' });
        return;
      }
      const activeProfile = profileManager.getActiveProfile();
      const testMgr = new AcpSessionManager(
        activeWorkspace,
        body.id,
        () => null,
        undefined,
        (pid) => profileManager.resolveHarnessEnv(activeProfile.id, pid),
      );
      try {
        await new Promise<void>((resolve) => {
          const timeout = setTimeout(resolve, 14_000);
          const onEv = (ev: ServerEvent) => {
            if (ev.type === 'status' || ev.type === 'snapshot') {
              if (ev.data.capabilitiesSource === 'live' || ev.data.status === 'error') {
                clearTimeout(timeout);
                testMgr.off('event', onEv);
                resolve();
              }
            }
          };
          testMgr.on('event', onEv);
          testMgr.warmUp();
        });
        const snap = testMgr.getSnapshot();
        if (snap.status === 'error') {
          sendJson(res, 200, { ok: false, error: snap.error || 'ACP handshake failed' });
        } else {
          if (snap.availableModels.length > 0) {
            harnessInfo.save(activeProfile.id, body.id, {
              models: snap.availableModels,
              efforts: snap.availableEfforts,
            });
          }
          sendJson(res, 200, {
            ok: true,
            modelsCount: snap.availableModels.length,
            models: snap.availableModels.slice(0, 6).map((m) => m.name),
          });
        }
      } catch (err) {
        sendJson(res, 200, { ok: false, error: err instanceof Error ? err.message : String(err) });
      } finally {
        testMgr.dispose();
      }
      return;
    }

    if (req.method === 'GET' && route === '/providers') {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const refresh = parsed.searchParams.get('refresh') === '1';
      const activeProfile = profileManager.getActiveProfile();
      const envByProvider = {
        claude: profileManager.resolveHarnessEnv(activeProfile.id, 'claude'),
        codex: profileManager.resolveHarnessEnv(activeProfile.id, 'codex'),
      };
      const providers = await detectProvidersStatus(refresh, envByProvider);
      const recommendedId = await pickDefaultProviderId();
      sendJson(res, 200, {
        ok: true,
        providers,
        recommendedId,
        preferredProviderId: threadRegistry.getPreferredProviderId() || activeProfile.defaultProviderId,
      });
      return;
    }

    if (req.method === 'GET' && route === '/providers/models') {
      const parsed = new URL(req.url || '/', 'http://localhost');
      const providerId = parsed.searchParams.get('providerId') || '';
      const activeProfile = profileManager.getActiveProfile();
      if (!providerId) {
        sendJson(res, 400, { ok: false, error: 'Missing providerId' });
        return;
      }
      // Check active thread first ONLY if it already has live capabilities for this provider
      const activeThread = threadRegistry.getDefaultThread();
      const snap = activeThread.manager.getSnapshot();
      if (
        snap.providerId === providerId &&
        snap.capabilitiesSource === 'live' &&
        snap.availableModels.length > 0
      ) {
        const saved = harnessInfo.save(activeProfile.id, providerId, {
          models: snap.availableModels,
          efforts: snap.availableEfforts,
        });
        sendJson(res, 200, {
          ok: true,
          providerId,
          cached: false,
          ...saved,
          normalizedModels: normalizeProviderCapabilities(providerId, saved.models, saved.efforts),
        });
        return;
      }
      const cached = harnessInfo.get(activeProfile.id, providerId);
      const cachedModels = cached?.models ?? [];
      const cachedEfforts = cached?.efforts ?? [];
      sendJson(res, 200, {
        ok: true,
        providerId,
        cached: Boolean(cached),
        models: cachedModels,
        efforts: cachedEfforts,
        normalizedModels: normalizeProviderCapabilities(providerId, cachedModels, cachedEfforts),
        defaultModelId: cached?.defaultModelId ?? null,
        updatedAt: cached?.updatedAt ?? 0,
      });
      return;
    }

    if (req.method === 'POST' && route === '/providers/probe') {
      const body = await readJsonBody<{ providerId?: string }>(req).catch(
        () => ({} as { providerId?: string }),
      );
      const providerId = body.providerId || '';
      if (!providerId) {
        sendJson(res, 400, { ok: false, error: 'Missing providerId' });
        return;
      }
      const activeProfile = profileManager.getActiveProfile();
      const activeThread = threadRegistry.getDefaultThread();
      const snap = activeThread.manager.getSnapshot();
      if (
        snap.providerId === providerId &&
        snap.capabilitiesSource === 'live' &&
        snap.availableModels.length > 0
      ) {
        const saved = harnessInfo.save(activeProfile.id, providerId, {
          models: snap.availableModels,
          efforts: snap.availableEfforts,
        });
        sendJson(res, 200, {
          ok: true,
          providerId,
          ...saved,
          normalizedModels: normalizeProviderCapabilities(providerId, saved.models, saved.efforts),
        });
        return;
      }

      const result = await probeHarness(activeProfile.id, providerId);
      const probedModels = result?.models ?? [];
      const probedEfforts = result?.efforts ?? [];
      sendJson(res, 200, {
        ok: true,
        providerId,
        models: probedModels,
        efforts: probedEfforts,
        normalizedModels: normalizeProviderCapabilities(providerId, probedModels, probedEfforts),
        defaultModelId: result?.defaultModelId ?? null,
        updatedAt: result?.updatedAt ?? 0,
      });
      return;
    }

    if (req.method === 'POST' && route === '/provider') {
      const body = await readJsonBody<{
        threadId?: string;
        providerId?: string;
        modelId?: string;
      }>(req);
      if (!body.providerId) {
        sendJson(res, 400, { ok: false, error: 'Missing providerId' });
        return;
      }
      const thread = threadRegistry.getThread(body.threadId);
      thread.manager.setProvider(body.providerId);
      threadRegistry.setPreferredProviderId(body.providerId);
      if (body.modelId) {
        void thread.manager.setModel(body.modelId);
      }
      sendJson(res, 200, { ok: true, providerId: body.providerId, modelId: body.modelId ?? null });
      return;
    }

    if (req.method === 'POST' && route === '/model') {
      const body = await readJsonBody<{ threadId?: string; modelId?: string }>(req);
      if (!body.modelId) {
        sendJson(res, 400, { ok: false, error: 'Missing modelId' });
        return;
      }
      await threadRegistry.getThread(body.threadId).manager.setModel(body.modelId);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && route === '/effort') {
      const body = await readJsonBody<{ threadId?: string; effortId?: string }>(req);
      if (!body.effortId) {
        sendJson(res, 400, { ok: false, error: 'Missing effortId' });
        return;
      }
      await threadRegistry.getThread(body.threadId).manager.setEffort(body.effortId);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && route === '/mode') {
      const body = await readJsonBody<{ threadId?: string; modeId?: string }>(req);
      if (!body.modeId) {
        sendJson(res, 400, { ok: false, error: 'Missing modeId' });
        return;
      }
      await threadRegistry.getThread(body.threadId).manager.setMode(body.modeId);
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && route === '/warmup') {
      const body = await readJsonBody<{ threadId?: string }>(req).catch(() => ({} as { threadId?: string }));
      threadRegistry.getThread(body.threadId).manager.warmUp();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && route === '/cancel') {
      const body = await readJsonBody<{ threadId?: string }>(req).catch(() => ({} as { threadId?: string }));
      threadRegistry.getThread(body.threadId).manager.cancel();
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === 'POST' && route === '/reset') {
      const body = await readJsonBody<{ threadId?: string }>(req).catch(() => ({} as { threadId?: string }));
      threadRegistry.getThread(body.threadId).manager.reset();
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 404, { ok: false, error: `Unknown API route: ${route}` });
    return;
  }

  // Static UI serving (for compiled Bun binary / Tauri production mode)
  if (req.method === 'GET' && existsSync(STATIC_UI_DIR)) {
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const abs = path.resolve(STATIC_UI_DIR, rel);
    if (abs.startsWith(STATIC_UI_DIR) && existsSync(abs) && statSync(abs).isFile()) {
      const ext = path.extname(abs).toLowerCase();
      res.statusCode = 200;
      res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
      res.end(readFileSync(abs));
      return;
    }
  }

  res.statusCode = 404;
  res.end('Not found');
});

server.listen(PORT, BIND_HOST, () => {
  console.log(
    JSON.stringify({
      event: 'vibeness:ready',
      port: PORT,
      host: BIND_HOST,
      pid: process.pid,
      workspace: activeWorkspace,
      daemon: IS_DAEMON,
      nodeId: daemonIdentity.nodeId,
    }),
  );

  // Websites that were given access keep it after a restart.
  const wanted = IS_DAEMON || guestChats.store.list().length > 0;
  const relayUrl = process.env.VIBENESS_RELAY_URL || (wanted ? daemonIdentity.relayUrl : undefined);
  if (relayUrl) connectRelay(relayUrl);
});

const shutdown = () => {
  relayDaemonClient?.stop();
  for (const w of toolsFsWatchers) w.close();
  extensionsManager.dispose();
  for (const reg of registriesByKey.values()) reg.dispose();
  server.close();
  process.exit(0);
};
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
