import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { InstallOption } from '../types.ts';

export interface CatalogHarnessSpec {
  id: string;
  name: string;
  subtitle: string;
  binary: string;
  acpBinary?: string;
  acpArgs: string[];
  npxAdapter?: string;
  installCommand: string;
  installOptions: InstallOption[];
  loginCommand: string;
  loginHint?: string;
  configDirName?: string;
  authFiles?: string[];
  isolationEnvVar?: string;
  docsUrl: string;
}

export interface CustomHarnessEntry {
  id: string;
  name: string;
  subtitle: string;
  command: string;
  args: string[];
  loginCommand: string;
  installCommand: string;
  isolationEnvVar?: string;
  docsUrl?: string;
}

export interface HarnessesStoreData {
  version: 1;
  enabledCatalogIds: string[];
  hiddenIds: string[];
  custom: CustomHarnessEntry[];
}

export const CATALOG_HARNESSES: CatalogHarnessSpec[] = [
  {
    id: 'pi',
    name: 'Pi',
    subtitle: 'Minimalist Pi Coding Agent (via pi-acp)',
    binary: 'pi',
    acpBinary: 'pi-acp',
    acpArgs: [],
    npxAdapter: 'pi-acp',
    installCommand: 'pnpm add -g @earendil-works/pi-coding-agent pi-acp',
    installOptions: [
      { id: 'pnpm', label: 'pnpm', command: 'pnpm add -g @earendil-works/pi-coding-agent pi-acp' },
      { id: 'npm', label: 'npm', command: 'npm install -g @earendil-works/pi-coding-agent pi-acp' },
    ],
    loginCommand: 'pi',
    loginHint:
      'Pi is multi-provider: models come from accounts connected via `pi` → `/login` (Claude, ChatGPT, Copilot, Gemini) or shell API keys (ANTHROPIC_API_KEY, OPENAI_API_KEY, GEMINI_API_KEY).',
    configDirName: path.join('.pi', 'agent'),
    authFiles: ['auth', 'auth.json'],
    isolationEnvVar: 'PI_CODING_AGENT_DIR',
    docsUrl: 'https://pi.dev',
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    subtitle: 'Google Gemini CLI (ACP mode)',
    binary: 'gemini',
    acpArgs: ['--experimental-acp'],
    installCommand: 'npm install -g @google/gemini-cli',
    installOptions: [
      { id: 'pnpm', label: 'pnpm', command: 'pnpm add -g @google/gemini-cli' },
      { id: 'npm', label: 'npm', command: 'npm install -g @google/gemini-cli' },
      { id: 'brew', label: 'Homebrew', command: 'brew install gemini-cli' },
    ],
    loginCommand: 'gemini',
    configDirName: '.gemini',
    authFiles: ['oauth_creds.json', 'settings.json'],
    docsUrl: 'https://github.com/google-gemini/gemini-cli',
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    subtitle: 'Open-source AI coding agent (ACP)',
    binary: 'opencode',
    acpArgs: ['acp'],
    installCommand: 'npm install -g opencode-ai',
    installOptions: [
      { id: 'brew', label: 'Homebrew', command: 'brew install anomalyco/tap/opencode' },
      { id: 'npm', label: 'npm', command: 'npm install -g opencode-ai' },
    ],
    loginCommand: 'opencode auth login',
    configDirName: path.join('.config', 'opencode'),
    docsUrl: 'https://opencode.ai',
  },
  {
    id: 'goose',
    name: 'Goose',
    subtitle: 'Block Goose extensible agent (ACP)',
    binary: 'goose',
    acpArgs: ['acp'],
    installCommand: 'brew install block-goose-cli',
    installOptions: [
      { id: 'brew', label: 'Homebrew', command: 'brew install block-goose-cli' },
    ],
    loginCommand: 'goose configure',
    configDirName: path.join('.config', 'goose'),
    docsUrl: 'https://block.github.io/goose',
  },
];

export class HarnessesStore {
  private readonly filePath: string;
  private data: HarnessesStoreData;

  constructor(homeDir: string) {
    this.filePath = path.join(homeDir, 'harnesses.json');
    this.data = this.load();
  }

  private load(): HarnessesStoreData {
    try {
      if (existsSync(this.filePath)) {
        const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<HarnessesStoreData>;
        return {
          version: 1,
          enabledCatalogIds: Array.isArray(parsed.enabledCatalogIds) ? parsed.enabledCatalogIds : [],
          hiddenIds: Array.isArray(parsed.hiddenIds) ? parsed.hiddenIds : [],
          custom: Array.isArray(parsed.custom) ? parsed.custom : [],
        };
      }
    } catch {
      // ignore corrupted store
    }
    return { version: 1, enabledCatalogIds: [], hiddenIds: [], custom: [] };
  }

  private save(next: HarnessesStoreData): HarnessesStoreData {
    this.data = next;
    try {
      mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
      renameSync(tmp, this.filePath);
    } catch {
      // ignore disk errors
    }
    return next;
  }

  getData(): HarnessesStoreData {
    this.data = this.load();
    return this.data;
  }

  enableCatalog(id: string): HarnessesStoreData {
    const cur = this.getData();
    if (!CATALOG_HARNESSES.some((c) => c.id === id)) {
      throw new Error(`Unknown catalog harness: ${id}`);
    }
    const enabled = Array.from(new Set([...cur.enabledCatalogIds, id]));
    const hidden = cur.hiddenIds.filter((h) => h !== id);
    return this.save({ ...cur, enabledCatalogIds: enabled, hiddenIds: hidden });
  }

  toggleHidden(id: string, hidden: boolean): HarnessesStoreData {
    const cur = this.getData();
    const nextHidden = hidden
      ? Array.from(new Set([...cur.hiddenIds, id]))
      : cur.hiddenIds.filter((h) => h !== id);
    return this.save({ ...cur, hiddenIds: nextHidden });
  }

  addCustom(input: {
    name: string;
    command: string;
    args?: string[];
    loginCommand?: string;
    installCommand?: string;
    isolationEnvVar?: string;
    subtitle?: string;
  }): { entry: CustomHarnessEntry; data: HarnessesStoreData } {
    const cur = this.getData();
    const cleanName = input.name.trim().slice(0, 40);
    const cleanCmd = input.command.trim();
    if (!cleanName || !cleanCmd) throw new Error('Name and command are required');
    const baseSlug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'custom';
    let id = baseSlug;
    let n = 2;
    while (cur.custom.some((c) => c.id === id) || ['claude', 'codex', 'agy'].includes(id)) {
      id = `${baseSlug}-${n++}`;
    }
    const entry: CustomHarnessEntry = {
      id,
      name: cleanName,
      subtitle: input.subtitle?.trim() || `Custom ACP (${cleanCmd})`,
      command: cleanCmd,
      args: Array.isArray(input.args) ? input.args.filter(Boolean) : [],
      loginCommand: input.loginCommand?.trim() || `${cleanCmd} login`,
      installCommand: input.installCommand?.trim() || cleanCmd,
      isolationEnvVar: input.isolationEnvVar?.trim() || undefined,
    };
    const data = this.save({
      ...cur,
      custom: [...cur.custom, entry],
      hiddenIds: cur.hiddenIds.filter((h) => h !== id),
    });
    return { entry, data };
  }

  remove(id: string): HarnessesStoreData {
    const cur = this.getData();
    return this.save({
      ...cur,
      enabledCatalogIds: cur.enabledCatalogIds.filter((x) => x !== id),
      hiddenIds: cur.hiddenIds.filter((x) => x !== id),
      custom: cur.custom.filter((x) => x.id !== id),
    });
  }

  hasAuthFiles(spec: CatalogHarnessSpec, env?: Record<string, string>): boolean {
    if (!env?.HOME && (
      process.env.ANTHROPIC_API_KEY ||
      process.env.OPENAI_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.OPENROUTER_API_KEY
    )) {
      return true;
    }
    const baseDir =
      (spec.isolationEnvVar && env?.[spec.isolationEnvVar]) ||
      (spec.configDirName ? path.join(env?.HOME ?? os.homedir(), spec.configDirName) : null);
    if (!baseDir || !existsSync(baseDir)) return false;
    if (!spec.authFiles || spec.authFiles.length === 0) return true;
    return spec.authFiles.some((f) => {
      const full = path.join(baseDir, f);
      if (!existsSync(full)) return false;
      try {
        const raw = readFileSync(full, 'utf8').trim();
        if (!raw) return false;
        if (f.endsWith('.json')) {
          const parsed = JSON.parse(raw) as unknown;
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return Object.keys(parsed as Record<string, unknown>).length > 0;
          }
          return Array.isArray(parsed) && parsed.length > 0;
        }
        return raw.length > 2;
      } catch {
        return false;
      }
    });
  }
}
