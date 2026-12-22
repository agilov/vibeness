import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ViteDevServer } from 'vite';
import type { WebToolHistoryEntry, WebToolMeta, WebToolSlot } from './types.ts';

const SCOPES: Array<'local' | 'shared'> = ['shared', 'local'];
const TOOL_FILE_RE = /^(.+)\.tool\.(tsx|ts|jsx|js)$/;
const SERVER_EXTS = ['.server.ts', '.server.mts', '.server.js', '.server.mjs'];
const MAX_HISTORY = 100;
const VALID_SLOTS = new Set<WebToolSlot>(['none', 'dock', 'above-composer', 'plus-menu']);

export interface WebToolsSettings {
  order: string[];
  slots: Record<string, WebToolSlot>;
}

export class WebToolsManager {
  private readonly rootDir: string;
  private readonly baseDir: string;
  private readonly settingsPath: string;
  private history: WebToolHistoryEntry[] = [];

  constructor(rootDir: string) {
    this.rootDir = rootDir;
    this.baseDir = path.join(rootDir, '.vibeness/web-devtools');
    this.settingsPath = path.join(this.baseDir, 'local', 'settings.json');
  }

  getSettings(): WebToolsSettings {
    try {
      if (!existsSync(this.settingsPath)) return { order: [], slots: {} };
      const parsed = JSON.parse(readFileSync(this.settingsPath, 'utf8')) as Partial<WebToolsSettings>;
      const slots: Record<string, WebToolSlot> = {};
      if (parsed.slots && typeof parsed.slots === 'object') {
        for (const [k, v] of Object.entries(parsed.slots)) {
          if (typeof k === 'string' && VALID_SLOTS.has(v as WebToolSlot)) {
            slots[k] = v as WebToolSlot;
          }
        }
      }
      return {
        order: Array.isArray(parsed.order)
          ? parsed.order.filter((id): id is string => typeof id === 'string')
          : [],
        slots,
      };
    } catch {
      return { order: [], slots: {} };
    }
  }

  private writeSettings(next: WebToolsSettings): WebToolsSettings {
    try {
      mkdirSync(path.dirname(this.settingsPath), { recursive: true });
      const tmp = `${this.settingsPath}.tmp`;
      writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
      renameSync(tmp, this.settingsPath);
    } catch {
      // ignore write errors
    }
    return next;
  }

  saveOrder(order: string[]): WebToolsSettings {
    const cleaned = Array.from(new Set(order.filter((id) => typeof id === 'string' && id.length > 0)));
    const prev = this.getSettings();
    return this.writeSettings({ ...prev, order: cleaned });
  }

  saveSlot(toolId: string, slot: WebToolSlot): WebToolsSettings {
    const prev = this.getSettings();
    const nextSlots: Record<string, WebToolSlot> = { ...prev.slots };
    if (VALID_SLOTS.has(slot)) {
      nextSlots[toolId] = slot;
    }
    return this.writeSettings({ ...prev, slots: nextSlots });
  }

  getBaseDir(): string {
    return this.baseDir;
  }

  ensureDirs(): void {
    try {
      mkdirSync(path.join(this.baseDir, 'local'), { recursive: true });
      mkdirSync(path.join(this.baseDir, 'shared'), { recursive: true });
    } catch {
      // ignore if read-only fs
    }
  }

  private assertInsideBase(targetPath: string): string {
    const resolvedBase = path.resolve(this.baseDir);
    const resolvedTarget = path.resolve(targetPath);
    if (
      resolvedTarget !== resolvedBase &&
      !resolvedTarget.startsWith(`${resolvedBase}${path.sep}`)
    ) {
      throw new Error('Blocked path traversal outside .vibeness/web-devtools/');
    }
    return resolvedTarget;
  }

  listTools(): WebToolMeta[] {
    const tools: WebToolMeta[] = [];

    for (const scope of SCOPES) {
      const dir = path.join(this.baseDir, scope);
      if (!existsSync(dir)) continue;

      let entries: string[];
      try {
        entries = readdirSync(dir);
      } catch {
        continue;
      }

      for (const fileName of entries) {
        const match = TOOL_FILE_RE.exec(fileName);
        if (!match) continue;
        const slug = match[1];
        const absClient = path.join(dir, fileName);

        let updatedAt = 0;
        try {
          updatedAt = statSync(absClient).mtimeMs;
        } catch {
          continue;
        }

        let serverPath: string | undefined;
        for (const ext of SERVER_EXTS) {
          const candidate = path.join(dir, `${slug}${ext}`);
          if (existsSync(candidate)) {
            serverPath = `.vibeness/web-devtools/${scope}/${slug}${ext}`;
            try {
              updatedAt = Math.max(updatedAt, statSync(candidate).mtimeMs);
            } catch {
              // ignore
            }
            break;
          }
        }

        tools.push({
          id: `${scope}:${slug}`,
          fileName,
          scope,
          clientPath: `.vibeness/web-devtools/${scope}/${fileName}`,
          serverPath,
          hasServer: Boolean(serverPath),
          updatedAt,
        });
      }
    }

    const { order } = this.getSettings();
    const orderIdx = new Map(order.map((id, i) => [id, i]));

    return tools.sort((a, b) => {
      const ia = orderIdx.has(a.id) ? orderIdx.get(a.id)! : Number.MAX_SAFE_INTEGER;
      const ib = orderIdx.has(b.id) ? orderIdx.get(b.id)! : Number.MAX_SAFE_INTEGER;
      if (ia !== ib) return ia - ib;
      return b.updatedAt - a.updatedAt;
    });
  }

  findTool(idOrSlug: string): WebToolMeta | undefined {
    const all = this.listTools();
    return (
      all.find((t) => t.id === idOrSlug) ??
      all.find((t) => t.id.endsWith(`:${idOrSlug}`)) ??
      all.find((t) => t.clientPath === idOrSlug)
    );
  }

  generateRegistryModuleCode(): string {
    const tools = this.listTools();
    const imports: string[] = [];
    const items: string[] = [];

    tools.forEach((meta, idx) => {
      const ident = `tool_${idx}`;
      // Use root-relative path so Vite transforms TSX & resolves virtual:vibeness-web-sdk cleanly
      imports.push(`import * as ${ident} from ${JSON.stringify(`/${meta.clientPath}`)};`);
      items.push(
        `  { meta: ${JSON.stringify(meta)}, definition: ${ident}.default ?? ${ident}.tool ?? null }`,
      );
    });

    return `${imports.join('\n')}\n\nexport const webTools = [\n${items.join(',\n')}\n];\nexport default webTools;\n`;
  }

  async runServerAction(
    server: ViteDevServer | null,
    toolIdOrSlug: string,
    action: string,
    payload: unknown,
  ): Promise<unknown> {
    const meta = this.findTool(toolIdOrSlug);
    if (!meta) {
      throw new Error(`Tool not found: ${toolIdOrSlug}`);
    }
    if (!meta.serverPath) {
      throw new Error(`Tool "${meta.id}" has no .server.ts file.`);
    }

    const absServer = this.assertInsideBase(path.join(this.rootDir, meta.serverPath));
    try {
      const mod = (
        server
          ? await server.ssrLoadModule(absServer)
          : await import(`${pathToFileURL(absServer).href}?t=${Date.now()}`)
      ) as Record<string, unknown>;
      const defaultObj =
        mod.default && typeof mod.default === 'object'
          ? (mod.default as Record<string, unknown>)
          : null;
      const fn =
        (typeof mod[action] === 'function' ? mod[action] : null) ??
        (defaultObj && typeof defaultObj[action] === 'function' ? defaultObj[action] : null);

      if (typeof fn !== 'function') {
        throw new Error(`Server action "${action}" is not exported by ${meta.serverPath}`);
      }

      const result = await (
        fn as (
          input: unknown,
          ctx: { root: string; env: NodeJS.ProcessEnv; toolId: string },
        ) => unknown
      )(payload, {
        root: this.rootDir,
        env: process.env,
        toolId: meta.id,
      });

      this.pushHistory({
        id: `vh_${randomUUID().slice(0, 8)}`,
        toolId: meta.id,
        action,
        source: 'server',
        payload,
        result,
        timestamp: Date.now(),
      });

      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.pushHistory({
        id: `vh_${randomUUID().slice(0, 8)}`,
        toolId: meta.id,
        action,
        source: 'server',
        payload,
        error: message,
        timestamp: Date.now(),
      });
      throw err;
    }
  }

  recordClientLog(toolId: string, action: string, payload?: unknown): void {
    this.pushHistory({
      id: `vh_${randomUUID().slice(0, 8)}`,
      toolId,
      action,
      source: 'client',
      payload,
      timestamp: Date.now(),
    });
  }

  getHistory(limit = 30): WebToolHistoryEntry[] {
    const n = Math.max(1, Math.min(MAX_HISTORY, limit));
    return this.history.slice(-n);
  }

  moveToolScope(toolId: string, targetScope: 'local' | 'shared'): WebToolMeta {
    const meta = this.findTool(toolId);
    if (!meta) throw new Error(`Tool not found: ${toolId}`);
    if (meta.scope === targetScope) return meta;

    const targetDir = path.join(this.baseDir, targetScope);
    mkdirSync(targetDir, { recursive: true });

    const srcClient = this.assertInsideBase(path.join(this.rootDir, meta.clientPath));
    const dstClient = this.assertInsideBase(path.join(targetDir, meta.fileName));
    renameSync(srcClient, dstClient);

    if (meta.serverPath) {
      const srcServer = this.assertInsideBase(path.join(this.rootDir, meta.serverPath));
      const dstServer = this.assertInsideBase(path.join(targetDir, path.basename(meta.serverPath)));
      if (existsSync(srcServer)) {
        renameSync(srcServer, dstServer);
      }
    }

    const slug = meta.id.slice(meta.scope.length + 1);
    const moved = this.findTool(`${targetScope}:${slug}`);
    if (!moved) throw new Error('Failed to locate moved tool');
    return moved;
  }

  deleteTool(toolId: string): boolean {
    const meta = this.findTool(toolId);
    if (!meta) return false;
    const absClient = this.assertInsideBase(path.join(this.rootDir, meta.clientPath));
    if (existsSync(absClient)) unlinkSync(absClient);
    if (meta.serverPath) {
      const absServer = this.assertInsideBase(path.join(this.rootDir, meta.serverPath));
      if (existsSync(absServer)) unlinkSync(absServer);
    }
    return true;
  }

  private pushHistory(entry: WebToolHistoryEntry): void {
    this.history.push(entry);
    if (this.history.length > MAX_HISTORY) {
      this.history = this.history.slice(-MAX_HISTORY);
    }
  }
}
