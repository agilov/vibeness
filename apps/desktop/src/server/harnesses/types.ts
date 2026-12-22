import type {
  EffortOption,
  InstallOption,
  ModelOption,
  NormalizedModelGroup,
} from '../types.ts';

export type HarnessBrandIcon = 'claude' | 'openai' | 'gemini' | 'custom';
export type CapabilitiesSource = 'none' | 'cached' | 'live';

export interface HarnessSymlinkItem {
  name: string;
  kind: 'file' | 'dir';
}

export interface HarnessIsolationSpec {
  kind: 'env-dir' | 'keychain-container';
  /** Environment variable pointing to the isolated config dir (e.g. CLAUDE_CONFIG_DIR, CODEX_HOME). */
  envVar?: string;
  /** Relative path under os.homedir() for the system default config (e.g. '.claude', '.codex'). */
  systemDirName?: string;
  /** Non-secret items symlinked from systemDir into isolated vault when shareSystemConfig is enabled. */
  sharedSymlinks?: HarnessSymlinkItem[];
  /** Human-readable notice shown when OS keychain or container isolation applies. */
  notice?: string;
}

export interface RawAcpConfigOption {
  id?: string;
  category?: string;
  name?: string;
  currentValue?: string;
  options?: Array<{ value?: string; name?: string }>;
}

export interface ParsedEffortCapabilities {
  configId: string;
  current: string | null;
  options: EffortOption[];
}

export interface HarnessPlugin {
  id: string;
  name: string;
  subtitle: string;
  icon: HarnessBrandIcon;
  isolation: HarnessIsolationSpec;
  installCommand: string;
  installOptions: InstallOption[];
  adapterInstallCommand?: string;
  loginCommand: string;
  docsUrl: string;
  /**
   * Optional fallback models ONLY used if the harness returns zero models after warmup.
   * Never masquerades as `capabilitiesSource: 'live'`.
   */
  fallbackModels?: ModelOption[];
  /**
   * Parses effort / reasoning_effort configOptions returned by this harness's ACP adapter.
   */
  parseEffortConfig?: (configOptions: RawAcpConfigOption[]) => ParsedEffortCapabilities | null;
  /**
   * Normalizes raw ACP models + efforts into UI-ready model groups with explicit effortStrategy.
   * Keeps all vendor-specific regexes and legacy rules strictly inside the plugin on the server.
   */
  normalizeCapabilities?: (
    rawModels: ModelOption[],
    rawEfforts: EffortOption[],
  ) => NormalizedModelGroup[];
}
