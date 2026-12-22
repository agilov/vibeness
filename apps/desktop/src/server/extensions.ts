import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, watch, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export type UiExtensionSlot =
  | 'sidebar-top'
  | 'sidebar-bottom'
  | 'chat-header'
  | 'composer-dock'
  | 'above-composer';

export interface ExtensionMeta {
  id: string;
  kind: 'ui' | 'server';
  fileName: string;
  relPath: string;
  updatedAt: number;
}

export interface ServerExtensionContext {
  profileId: string;
  workspace: string;
  secrets: {
    get: (key: string) => string | null;
    set: (key: string, value: string) => void;
    delete: (key: string) => void;
  };
}

export interface ServerExtensionModule {
  id?: string;
  routes?: Record<
    string,
    (req: IncomingMessage, res: ServerResponse, ctx: ServerExtensionContext) => unknown | Promise<unknown>
  >;
  default?: {
    id?: string;
    routes?: ServerExtensionModule['routes'];
  };
}

/**
 * Per-profile secret store kept OUTSIDE the git repo (`~/.vibeness/profiles/<id>/secrets.json`, chmod 0600)
 * so custom extensions can store API tokens without ever leaking them into the user's `custom` git branch.
 */
export class ProfileSecretsStore {
  private readonly getSecretsFile: (profileId: string) => string;

  constructor(getSecretsFile: (profileId: string) => string) {
    this.getSecretsFile = getSecretsFile;
  }

  private readAll(profileId: string): Record<string, string> {
    const file = this.getSecretsFile(profileId);
    try {
      if (!existsSync(file)) return {};
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') out[k] = v;
      }
      return out;
    } catch {
      return {};
    }
  }

  private writeAll(profileId: string, map: Record<string, string>): void {
    const file = this.getSecretsFile(profileId);
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify(map, null, 2), { encoding: 'utf8', mode: 0o600 });
    } catch {
      // ignore fs errors
    }
  }

  forProfile(profileId: string) {
    return {
      get: (key: string): string | null => this.readAll(profileId)[key] ?? null,
      set: (key: string, value: string): void => {
        const all = this.readAll(profileId);
        all[key] = value;
        this.writeAll(profileId, all);
      },
      delete: (key: string): void => {
        const all = this.readAll(profileId);
        delete all[key];
        this.writeAll(profileId, all);
      },
    };
  }
}

function rewriteUiImports(code: string): string {
  return code
    .replace(/(['"])virtual:vibeness-sdk\1/g, "'/__vibeness/runtime/sdk.js'")
    .replace(/(['"])virtual:vibecools-sdk\1/g, "'/__vibeness/runtime/sdk.js'")
    .replace(/(['"])lucide-react\1/g, "'/__vibeness/runtime/icons.js'")
    .replace(/(['"])react\/jsx-dev-runtime\1/g, "'/__vibeness/runtime/jsx.js'")
    .replace(/(['"])react\/jsx-runtime\1/g, "'/__vibeness/runtime/jsx.js'")
    .replace(/(['"])react\1/g, "'/__vibeness/runtime/react.js'");
}

/**
 * Zero-build extension manager for `src/custom/`:
 * - `src/custom/ui/*.tsx` -> transpiled on the fly via embedded `Bun.Transpiler` & hot-reloaded via SSE
 * - `src/custom/server/*.ts` -> executed directly by the compiled Bun binary via dynamic `import()` (zero Bun install required!)
 */
export class ExtensionsManager {
  private readonly customDir: string;
  private readonly uiDir: string;
  private readonly serverDir: string;
  private watcher: ReturnType<typeof watch> | null = null;
  private sseClients = new Set<ServerResponse>();

  constructor(desktopRoot: string) {
    this.customDir = path.join(desktopRoot, 'src', 'custom');
    this.uiDir = path.join(this.customDir, 'ui');
    this.serverDir = path.join(this.customDir, 'server');
    this.ensureDirs();
  }

  ensureDirs(): void {
    try {
      mkdirSync(this.uiDir, { recursive: true });
      mkdirSync(this.serverDir, { recursive: true });
    } catch {
      // ignore
    }
  }

  startWatching(): void {
    if (this.watcher) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      this.watcher = watch(this.customDir, { recursive: true }, () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          this.broadcastUpdated();
        }, 60);
      });
    } catch {
      // ignore
    }
  }

  dispose(): void {
    this.watcher?.close();
    this.watcher = null;
    for (const c of this.sseClients) {
      try {
        c.end();
      } catch {
        // ignore
      }
    }
    this.sseClients.clear();
  }

  registerSseClient(req: IncomingMessage, res: ServerResponse): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.write(': connected\n\n');
    this.sseClients.add(res);
    const hb = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, 25000);
    hb.unref();
    req.on('close', () => {
      clearInterval(hb);
      this.sseClients.delete(res);
    });
  }

  broadcastUpdated(): void {
    const payload = `data: ${JSON.stringify({ type: 'updated', ts: Date.now() })}\n\n`;
    for (const c of this.sseClients) {
      if (!c.writableEnded) {
        try {
          c.write(payload);
        } catch {
          this.sseClients.delete(c);
        }
      } else {
        this.sseClients.delete(c);
      }
    }
  }

  listExtensions(): ExtensionMeta[] {
    const items: ExtensionMeta[] = [];
    const scan = (dir: string, kind: 'ui' | 'server', re: RegExp, prefix: string) => {
      if (!existsSync(dir)) return;
      for (const fileName of readdirSync(dir)) {
        const m = re.exec(fileName);
        if (!m) continue;
        const abs = path.join(dir, fileName);
        try {
          const st = statSync(abs);
          if (!st.isFile()) continue;
          items.push({
            id: m[1],
            kind,
            fileName,
            relPath: `${prefix}/${fileName}`,
            updatedAt: st.mtimeMs,
          });
        } catch {
          // ignore
        }
      }
    };
    scan(this.uiDir, 'ui', /^(.+)\.(tsx|ts|jsx|js)$/, 'src/custom/ui');
    scan(this.serverDir, 'server', /^(.+)\.(ts|js|mjs)$/, 'src/custom/server');
    return items.sort((a, b) => a.id.localeCompare(b.id));
  }

  generateUiRegistryJs(): string {
    const uiExts = this.listExtensions().filter((e) => e.kind === 'ui');
    const imports: string[] = [];
    const entries: string[] = [];
    uiExts.forEach((meta, idx) => {
      const ident = `__ext_${idx}`;
      const url = `/__vibeness/ext-ui-module?file=${encodeURIComponent(meta.fileName)}&t=${meta.updatedAt}`;
      imports.push(`import * as ${ident} from ${JSON.stringify(url)};`);
      entries.push(
        `  { meta: ${JSON.stringify(meta)}, extension: ${ident}.default ?? ${ident}.extension ?? null }`,
      );
    });
    return `${imports.join('\n')}\n\nexport const extensions = [\n${entries.join(',\n')}\n];\nexport default extensions;\n`;
  }

  transpileUiExtension(fileName: string): string | null {
    const cleanName = path.basename(fileName);
    const abs = path.resolve(this.uiDir, cleanName);
    if (!abs.startsWith(this.uiDir + path.sep) || !existsSync(abs)) return null;
    const source = readFileSync(abs, 'utf8');
    const loader = cleanName.endsWith('.tsx')
      ? 'tsx'
      : cleanName.endsWith('.ts')
        ? 'ts'
        : cleanName.endsWith('.jsx')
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
    return rewriteUiImports(transpiler.transformSync(source));
  }

  async handleServerExtensionRequest(
    extId: string,
    subRoute: string,
    req: IncomingMessage,
    res: ServerResponse,
    ctx: ServerExtensionContext,
  ): Promise<boolean> {
    const cleanId = extId.replace(/[^a-z0-9_-]/gi, '');
    const candidates = ['.ts', '.js', '.mjs'].map((ext) => path.join(this.serverDir, cleanId + ext));
    const abs = candidates.find((p) => existsSync(p));
    if (!abs || !abs.startsWith(this.serverDir + path.sep)) return false;

    const mtime = statSync(abs).mtimeMs;
    const mod = (await import(`${pathToFileURL(abs).href}?t=${mtime}`)) as ServerExtensionModule;
    const routes = mod.routes ?? mod.default?.routes;
    if (!routes) return false;

    const handler = routes[subRoute] ?? routes[`${req.method} ${subRoute}`] ?? routes['*'];
    if (typeof handler !== 'function') return false;

    const result = await handler(req, res, ctx);
    if (!res.writableEnded && result !== undefined) {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(result));
    }
    return true;
  }
}
