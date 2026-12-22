import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  EffortOption,
  ModelFamily,
  ModelOption,
  NormalizedEffortChoice,
  NormalizedModelGroup,
} from '../types.ts';
import type {
  HarnessPlugin,
  ParsedEffortCapabilities,
  RawAcpConfigOption,
} from './types.ts';

const EFFORT_CATEGORIES = new Set(['thought_level', 'reasoning_effort', 'effort']);
const EFFORT_IDS = new Set(['effort', 'reasoning_effort', 'thought_level', 'thinking_level', 'effort_level']);

const TIER_RE =
  /\s*(?:\((Max|XHigh|Extra High|Extra|High|Medium|Low|Minimal|Default|Neon|Carbon)\)|\b(Max|XHigh|Extra High|High|Medium|Low|Minimal|Default))$/i;

const TIER_ORDER: Record<string, number> = {
  Default: 0,
  Minimal: 1,
  Low: 2,
  Medium: 3,
  High: 4,
  XHigh: 5,
  Extra: 5,
  Max: 6,
};

function normalizeTierLabel(raw: string): string {
  const stripped = raw.trim().replace(/^(?:thinking|effort|reasoning)\s*[:\-]\s*/i, '').trim();
  const lower = stripped.toLowerCase();
  if (lower === 'off' || lower === 'none') return 'Off';
  if (lower === 'xhigh' || lower === 'extra high') return 'XHigh';
  if (lower === 'extra') return 'Extra';
  if (lower === 'max') return 'Max';
  if (lower === 'high') return 'High';
  if (lower === 'medium') return 'Medium';
  if (lower === 'low') return 'Low';
  if (lower === 'minimal') return 'Minimal';
  if (lower === 'default') return 'Default';
  return stripped ? stripped.charAt(0).toUpperCase() + stripped.slice(1) : raw.trim();
}

function splitVariantName(raw: string): { base: string; tier: string } {
  const trimmed = raw.trim();
  const m = TIER_RE.exec(trimmed);
  if (!m) return { base: trimmed, tier: '' };
  const tier = normalizeTierLabel(m[1] || m[2] || '');
  const base = trimmed.slice(0, m.index).trim();
  return { base: base || trimmed, tier };
}

function inferModelFamily(nameOrId: string, defaultFamily: ModelFamily): ModelFamily {
  const s = nameOrId.toLowerCase();
  if (s.includes('claude') || s.includes('opus') || s.includes('sonnet') || s.includes('haiku') || s.includes('fable')) {
    return 'claude';
  }
  if (s.includes('gemini') || s.includes('neon') || s.includes('carbon') || s.includes('hydrogen') || s.includes('helium') || s.includes('orchestrator')) {
    return 'gemini';
  }
  if (s.includes('gpt') || s.includes('codex') || s.includes('luna') || /\bo[134]\b/.test(s) || s.includes('openai')) {
    return 'openai';
  }
  return defaultFamily;
}

function parseSeriesVersion(baseName: string): { series: string; version: number } | null {
  const m = /\b([a-zA-Z]+)\s+(\d+(?:\.\d+)?)\b/.exec(baseName);
  if (!m) {
    // Handle leading version like "6 Luna" or "5.6 Luna"
    const lead = /^(\d+(?:\.\d+)?)\s+([a-zA-Z]+)\b/.exec(baseName.trim());
    if (!lead) return null;
    return { series: lead[2].toLowerCase(), version: Number.parseFloat(lead[1]) };
  }
  return { series: m[1].toLowerCase(), version: Number.parseFloat(m[2]) };
}

function hasLegacyKeyword(text: string): boolean {
  const lower = text.toLowerCase();
  return lower.includes('legacy') || lower.includes('deprecated');
}

/**
 * Default server-side normalizer for any ACP harness plugin.
 * Collapses modelId-encoded effort variants into a single group with `effortStrategy: 'model-variant'`,
 * or attaches separate ACP configOption efforts with `effortStrategy: 'config-option'`.
 */
export function defaultNormalizeCapabilities(
  rawModels: ModelOption[],
  rawEfforts: EffortOption[],
  defaultFamily: ModelFamily = 'generic',
): NormalizedModelGroup[] {
  const map = new Map<
    string,
    {
      baseName: string;
      family: ModelFamily;
      explicitLegacy: boolean;
      variants: Array<{ modelId: string; tier: string }>;
    }
  >();

  for (const m of rawModels) {
    const { base, tier } = splitVariantName(m.name);
    const desc = (m as ModelOption & { description?: string }).description || '';
    let g = map.get(base);
    if (!g) {
      g = {
        baseName: base,
        family: inferModelFamily(m.name || m.modelId, defaultFamily),
        explicitLegacy: hasLegacyKeyword(m.name) || hasLegacyKeyword(desc),
        variants: [],
      };
      map.set(base, g);
    }
    g.variants.push({ modelId: m.modelId, tier });
  }

  // Compute max version per model series dynamically (no hardcoded version numbers!)
  const maxVersionBySeries = new Map<string, number>();
  for (const g of map.values()) {
    const parsed = parseSeriesVersion(g.baseName);
    if (parsed) {
      const prev = maxVersionBySeries.get(parsed.series) ?? -1;
      if (parsed.version > prev) maxVersionBySeries.set(parsed.series, parsed.version);
    }
  }

  const configEfforts: NormalizedEffortChoice[] = rawEfforts.map((e) => ({
    id: e.id,
    label: normalizeTierLabel(e.name),
  }));

  const groups: NormalizedModelGroup[] = [];
  for (const g of map.values()) {
    g.variants.sort((a, b) => (TIER_ORDER[a.tier] ?? 99) - (TIER_ORDER[b.tier] ?? 99));
    const med = g.variants.find((v) => v.tier === 'Medium');
    const defaultModelId = (med ?? g.variants[0]).modelId;

    const parsed = parseSeriesVersion(g.baseName);
    const isOlderInSeries =
      parsed !== null && (maxVersionBySeries.get(parsed.series) ?? parsed.version) > parsed.version;
    const isLegacy = g.explicitLegacy || isOlderInSeries;

    if (g.variants.length > 1) {
      const isNonEffortVariant = g.variants.some((v) => v.tier === 'Neon' || v.tier === 'Carbon');
      groups.push({
        baseName: g.baseName,
        family: g.family,
        isLegacy,
        defaultModelId,
        modelIds: g.variants.map((v) => v.modelId),
        effortStrategy: 'model-variant',
        effortLabel: isNonEffortVariant ? 'Variant' : 'Effort',
        efforts: g.variants.map((v) => ({
          id: v.modelId,
          label: v.tier || v.modelId,
          modelId: v.modelId,
        })),
      });
    } else if (configEfforts.length > 0) {
      groups.push({
        baseName: g.baseName,
        family: g.family,
        isLegacy,
        defaultModelId,
        modelIds: [defaultModelId],
        effortStrategy: 'config-option',
        effortLabel: 'Effort',
        efforts: configEfforts,
      });
    } else {
      groups.push({
        baseName: g.baseName,
        family: g.family,
        isLegacy,
        defaultModelId,
        modelIds: [defaultModelId],
        effortStrategy: 'none',
        effortLabel: 'Effort',
        efforts: [],
      });
    }
  }

  // Smart spoiler threshold:
  // - If total models <= 5, show all directly (no spoiler needed)
  // - If only 1 model would be hidden (or all models are legacy), don't show a 1-item spoiler
  const legacyCount = groups.filter((g) => g.isLegacy).length;
  if (groups.length <= 5 || legacyCount < 2 || legacyCount === groups.length) {
    return groups.map((g) => ({ ...g, isLegacy: false }));
  }
  return groups;
}

export function normalizeProviderCapabilities(
  providerId: string,
  rawModels: ModelOption[],
  rawEfforts: EffortOption[],
): NormalizedModelGroup[] {
  const plugin = getHarnessPlugin(providerId);
  if (plugin?.normalizeCapabilities) {
    return plugin.normalizeCapabilities(rawModels, rawEfforts);
  }
  const family: ModelFamily =
    plugin?.icon === 'claude'
      ? 'claude'
      : plugin?.icon === 'openai'
        ? 'openai'
        : plugin?.icon === 'gemini'
          ? 'gemini'
          : 'generic';
  return defaultNormalizeCapabilities(rawModels, rawEfforts, family);
}

export function defaultParseEffortConfig(
  configOptions: RawAcpConfigOption[],
): ParsedEffortCapabilities | null {
  const opt = configOptions.find(
    (c) =>
      c &&
      Array.isArray(c.options) &&
      c.options.length > 0 &&
      ((typeof c.category === 'string' && EFFORT_CATEGORIES.has(c.category.toLowerCase())) ||
        (typeof c.id === 'string' && EFFORT_IDS.has(c.id.toLowerCase()))),
  );
  if (!opt || !Array.isArray(opt.options)) return null;

  const parsed = opt.options
    .filter((o): o is { value: string; name?: string } => Boolean(o && typeof o.value === 'string'))
    .map((o) => ({
      id: o.value,
      name: (typeof o.name === 'string' && o.name.trim()) || o.value,
    }));

  if (parsed.length === 0) return null;

  return {
    configId: typeof opt.id === 'string' ? opt.id : 'effort',
    current: typeof opt.currentValue === 'string' ? opt.currentValue : parsed[0].id,
    options: parsed,
  };
}

export const BUILTIN_HARNESS_PLUGINS: HarnessPlugin[] = [
  {
    id: 'claude',
    name: 'Claude',
    subtitle: 'Claude Code CLI',
    icon: 'claude',
    isolation: {
      kind: 'env-dir',
      envVar: 'CLAUDE_CONFIG_DIR',
      systemDirName: '.claude',
      sharedSymlinks: [
        { name: 'skills', kind: 'dir' },
        { name: 'agents', kind: 'dir' },
        { name: 'commands', kind: 'dir' },
        { name: 'plugins', kind: 'dir' },
        { name: 'settings.json', kind: 'file' },
        { name: 'CLAUDE.md', kind: 'file' },
      ],
    },
    installCommand: 'curl -fsSL https://claude.ai/install.sh | bash',
    installOptions: [
      { id: 'native', label: 'Native', command: 'curl -fsSL https://claude.ai/install.sh | bash' },
      { id: 'brew', label: 'Homebrew', command: 'brew install --cask claude-code' },
      { id: 'npm', label: 'npm', command: 'npm install -g @anthropic-ai/claude-code' },
    ],
    adapterInstallCommand: 'npm install -g @agentclientprotocol/claude-agent-acp',
    loginCommand: 'claude login',
    docsUrl: 'https://docs.anthropic.com/en/docs/claude-code',
    parseEffortConfig: defaultParseEffortConfig,
  },
  {
    id: 'codex',
    name: 'Codex',
    subtitle: 'OpenAI Codex CLI',
    icon: 'openai',
    isolation: {
      kind: 'env-dir',
      envVar: 'CODEX_HOME',
      systemDirName: '.codex',
      sharedSymlinks: [
        { name: 'skills', kind: 'dir' },
        { name: 'config.toml', kind: 'file' },
        { name: 'AGENTS.md', kind: 'file' },
        { name: 'instructions.md', kind: 'file' },
      ],
    },
    installCommand: 'npm install -g @openai/codex',
    installOptions: [
      { id: 'brew', label: 'Homebrew', command: 'brew install --cask codex' },
      { id: 'npm', label: 'npm', command: 'npm install -g @openai/codex' },
      { id: 'pnpm', label: 'pnpm', command: 'pnpm add -g @openai/codex' },
    ],
    adapterInstallCommand: 'npm install -g @agentclientprotocol/codex-acp',
    loginCommand: 'codex login',
    docsUrl: 'https://github.com/openai/codex',
    parseEffortConfig: defaultParseEffortConfig,
  },
  {
    id: 'agy',
    name: 'Antigravity',
    subtitle: 'Antigravity CLI',
    icon: 'gemini',
    isolation: {
      kind: 'keychain-container',
      notice:
        'Antigravity (agy) stores OAuth in the OS Keychain. Isolated agy accounts require a container or GCP ADC.',
    },
    installCommand: 'Install Antigravity',
    installOptions: [{ id: 'app', label: 'App', command: 'Install Antigravity Desktop' }],
    loginCommand: 'agy login',
    docsUrl: 'https://antigravity.google',
    parseEffortConfig: defaultParseEffortConfig,
  },
];

const customPlugins = new Map<string, HarnessPlugin>();

export function listHarnessPlugins(): HarnessPlugin[] {
  const byId = new Map<string, HarnessPlugin>();
  for (const p of BUILTIN_HARNESS_PLUGINS) byId.set(p.id, p);
  for (const [id, p] of customPlugins) byId.set(id, p);
  return Array.from(byId.values());
}

export function getHarnessPlugin(id: string): HarnessPlugin | undefined {
  return customPlugins.get(id) ?? BUILTIN_HARNESS_PLUGINS.find((p) => p.id === id);
}

/**
 * Loads zero-build custom harness plugins from `apps/desktop/src/custom/harnesses/*.ts`.
 * Users or their AI agents can drop a single file to register any new ACP harness.
 */
export async function loadCustomHarnessPlugins(desktopRoot: string): Promise<void> {
  const dir = path.join(desktopRoot, 'src', 'custom', 'harnesses');
  if (!existsSync(dir)) return;
  try {
    const files = readdirSync(dir).filter((f) => /\.(ts|js|mjs)$/.test(f) && !f.startsWith('_'));
    for (const file of files) {
      try {
        const mod = (await import(pathToFileURL(path.join(dir, file)).href)) as {
          default?: HarnessPlugin;
          harness?: HarnessPlugin;
        };
        const plugin = mod.default ?? mod.harness;
        if (plugin && typeof plugin.id === 'string' && typeof plugin.name === 'string') {
          customPlugins.set(plugin.id, plugin);
        }
      } catch {
        // ignore invalid user harness plugin
      }
    }
  } catch {
    // ignore fs errors
  }
}
