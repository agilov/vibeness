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
import type {
  VibecoolHistoryEntry,
  VibecoolLayer,
  VibecoolMeta,
  VibecoolSlot,
} from './types.ts';

const TOOL_FILE_RE = /^(.+)\.tool\.(tsx|ts|jsx|js)$/;
const SERVER_EXTS = ['.server.ts', '.server.mts', '.server.js', '.server.mjs'];
const MAX_HISTORY = 100;
const VALID_SLOTS = new Set<VibecoolSlot>(['none', 'dock', 'above-composer', 'plus-menu']);

export interface VibecoolsSettings {
  order: string[];
  slots: Record<string, VibecoolSlot>;
}

export interface VibecoolsManagerOptions {
  homeDir?: string;
  profileToolsDir?: string;
  globalToolsDir?: string;
}

export class VibecoolsManager {
  private readonly rootDir: string;
  private readonly projectToolsDir: string;
  private readonly profileToolsDir: string | null;
  private readonly globalToolsDir: string | null;
  private readonly settingsPath: string;
  private readonly trustStorePath: string | null;
  private history: VibecoolHistoryEntry[] = [];
  private absClientMap = new Map<string, string>();
  private absServerMap = new Map<string, string>();

  constructor(rootDir: string, opts?: VibecoolsManagerOptions) {
    this.rootDir = path.resolve(rootDir);
    this.projectToolsDir = path.join(this.rootDir, '.vibeness', 'tools');
    this.profileToolsDir = opts?.profileToolsDir ? path.resolve(opts.profileToolsDir) : null;
    this.globalToolsDir = opts?.globalToolsDir ? path.resolve(opts.globalToolsDir) : null;
    this.settingsPath = opts?.homeDir
      ? path.join(opts.homeDir, 'tools-settings.json')
      : path.join(this.rootDir, '.vibeness', 'tools-settings.json');
    this.trustStorePath = opts?.homeDir
      ? path.join(opts.homeDir, 'trusted-workspaces.json')
      : null;
  }

  private loadTrustedSet(): Set<string> {
    if (!this.trustStorePath || !existsSync(this.trustStorePath)) return new Set();
    try {
      const parsed = JSON.parse(readFileSync(this.trustStorePath, 'utf8')) as { paths?: string[] };
      return new Set(Array.isArray(parsed.paths) ? parsed.paths : []);
    } catch {
      return new Set();
    }
  }

  isWorkspaceTrusted(): boolean {
    if (!this.trustStorePath) return true;
    return this.loadTrustedSet().has(this.rootDir);
  }

  trustWorkspace(): void {
    if (!this.trustStorePath) return;
    const set = this.loadTrustedSet();
    set.add(this.rootDir);
    try {
      mkdirSync(path.dirname(this.trustStorePath), { recursive: true });
      const tmp = `${this.trustStorePath}.tmp`;
      writeFileSync(tmp, JSON.stringify({ paths: Array.from(set) }, null, 2), 'utf8');
      renameSync(tmp, this.trustStorePath);
    } catch {
      // ignore disk errors
    }
  }

  getWatchDirs(): string[] {
    const dirs: string[] = [];
    for (const d of [this.projectToolsDir, this.profileToolsDir, this.globalToolsDir]) {
      if (d && existsSync(d)) dirs.push(d);
    }
    return dirs;
  }

  resolveClientFile(idOrPath: string): string | null {
    this.listTools();
    const direct = this.absClientMap.get(idOrPath);
    if (direct && existsSync(direct)) return direct;
    // Fallback by relative clientPath
    for (const [, abs] of this.absClientMap) {
      if (abs.endsWith(idOrPath) && existsSync(abs)) return abs;
    }
    return null;
  }

  getSettings(): VibecoolsSettings {
    try {
      if (!existsSync(this.settingsPath)) return { order: [], slots: {} };
      const parsed = JSON.parse(readFileSync(this.settingsPath, 'utf8')) as Partial<VibecoolsSettings>;
      const slots: Record<string, VibecoolSlot> = {};
      if (parsed.slots && typeof parsed.slots === 'object') {
        for (const [k, v] of Object.entries(parsed.slots)) {
          if (typeof k === 'string' && VALID_SLOTS.has(v as VibecoolSlot)) {
            slots[k] = v as VibecoolSlot;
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

  private writeSettings(next: VibecoolsSettings): VibecoolsSettings {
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

  saveOrder(order: string[]): VibecoolsSettings {
    const cleaned = Array.from(new Set(order.filter((id) => typeof id === 'string' && id.length > 0)));
    const prev = this.getSettings();
    return this.writeSettings({ ...prev, order: cleaned });
  }

  saveSlot(toolId: string, slot: VibecoolSlot): VibecoolsSettings {
    const prev = this.getSettings();
    const nextSlots: Record<string, VibecoolSlot> = { ...prev.slots };
    if (VALID_SLOTS.has(slot)) {
      nextSlots[toolId] = slot;
    }
    return this.writeSettings({ ...prev, slots: nextSlots });
  }

  ensureDirs(): void {
    try {
      if (this.profileToolsDir) mkdirSync(this.profileToolsDir, { recursive: true });
      if (this.globalToolsDir) mkdirSync(this.globalToolsDir, { recursive: true });
    } catch {
      // ignore if read-only fs
    }
  }

  listTools(): VibecoolMeta[] {
    const tools: VibecoolMeta[] = [];
    this.absClientMap.clear();
    this.absServerMap.clear();

    const wsTrusted = this.isWorkspaceTrusted();

    const sources: Array<{
      dir: string;
      scope: VibecoolMeta['scope'];
      layer: VibecoolLayer;
      displayPrefix: string;
      trusted: boolean;
    }> = [
      {
        dir: this.projectToolsDir,
        scope: 'project',
        layer: 'project',
        displayPrefix: '.vibeness/tools',
        trusted: wsTrusted,
      },
    ];

    if (this.profileToolsDir) {
      sources.push({
        dir: this.profileToolsDir,
        scope: 'profile',
        layer: 'profile',
        displayPrefix: '~/.vibeness/profile/tools',
        trusted: true,
      });
    }
    if (this.globalToolsDir) {
      sources.push({
        dir: this.globalToolsDir,
        scope: 'global',
        layer: 'global',
        displayPrefix: '~/.vibeness/tools',
        trusted: true,
      });
    }

    for (const src of sources) {
      if (!existsSync(src.dir)) continue;

      let entries: string[];
      try {
        entries = readdirSync(src.dir);
      } catch {
        continue;
      }

      for (const fileName of entries) {
        const match = TOOL_FILE_RE.exec(fileName);
        if (!match) continue;
        const slug = match[1];
        const absClient = path.join(src.dir, fileName);

        let updatedAt = 0;
        try {
          updatedAt = statSync(absClient).mtimeMs;
        } catch {
          continue;
        }

        let serverPath: string | undefined;
        let absServer: string | undefined;
        for (const ext of SERVER_EXTS) {
          const candidate = path.join(src.dir, `${slug}${ext}`);
          if (existsSync(candidate)) {
            serverPath = `${src.displayPrefix}/${slug}${ext}`;
            absServer = candidate;
            try {
              updatedAt = Math.max(updatedAt, statSync(candidate).mtimeMs);
            } catch {
              // ignore
            }
            break;
          }
        }

        const id = `${src.scope}:${slug}`;
        const clientPath = `${src.displayPrefix}/${fileName}`;
        this.absClientMap.set(id, absClient);
        this.absClientMap.set(clientPath, absClient);
        if (absServer) this.absServerMap.set(id, absServer);

        tools.push({
          id,
          fileName,
          scope: src.scope,
          layer: src.layer,
          clientPath,
          serverPath,
          hasServer: Boolean(serverPath),
          trusted: src.trusted,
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

  findTool(idOrSlug: string): VibecoolMeta | undefined {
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
      // Use root-relative path so Vite transforms TSX & resolves virtual:vibecools-sdk cleanly
      imports.push(`import * as ${ident} from ${JSON.stringify(`/${meta.clientPath}`)};`);
      items.push(
        `  { meta: ${JSON.stringify(meta)}, definition: ${ident}.default ?? ${ident}.tool ?? null }`,
      );
    });

    return `${imports.join('\n')}\n\nexport const vibecools = [\n${items.join(',\n')}\n];\nexport default vibecools;\n`;
  }

  async runServerAction(
    toolIdOrSlug: string,
    action: string,
    payload: unknown,
  ): Promise<unknown> {
    const meta = this.findTool(toolIdOrSlug);
    if (!meta) {
      throw new Error(`Vibeness tool not found: ${toolIdOrSlug}`);
    }
    if (!meta.serverPath) {
      throw new Error(`Tool "${meta.id}" has no .server.ts file.`);
    }

    if (!meta.trusted) {
      throw new Error(`Workspace tools in ${this.rootDir} are not trusted yet.`);
    }
    const absServer = this.absServerMap.get(meta.id);
    if (!absServer || !existsSync(absServer)) {
      throw new Error(`Server file not found for tool "${meta.id}".`);
    }
    try {
      const mod = (await import(`${pathToFileURL(absServer).href}?t=${Date.now()}`)) as Record<
        string,
        unknown
      >;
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

  getHistory(limit = 30): VibecoolHistoryEntry[] {
    const n = Math.max(1, Math.min(MAX_HISTORY, limit));
    return this.history.slice(-n);
  }

  /**
   * Deletes a tool's client file and its optional server sibling from the layer it lives in.
   * Only exact ids are accepted, and paths come from the directory scan, never from the caller.
   */
  deleteTool(toolId: string): boolean {
    const meta = this.listTools().find((t) => t.id === toolId);
    const absClient = meta && this.absClientMap.get(meta.id);
    if (!meta || !absClient) return false;
    unlinkSync(absClient);
    const absServer = this.absServerMap.get(meta.id);
    if (absServer) unlinkSync(absServer);
    return true;
  }

  private pushHistory(entry: VibecoolHistoryEntry): void {
    this.history.push(entry);
    if (this.history.length > MAX_HISTORY) {
      this.history = this.history.slice(-MAX_HISTORY);
    }
  }
}
