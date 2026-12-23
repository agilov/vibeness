import { randomUUID } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type HarnessAuthMode = 'system' | 'isolated' | 'inherit';

export interface HarnessProfileConfig {
  mode: HarnessAuthMode;
  inheritFromProfileId?: string;
  /**
   * Only applies when `mode === 'isolated'`.
   * - `true` (default): symlink skills/agents/commands/settings/instructions from ~/.claude or ~/.codex
   *   so user's existing harness setup works immediately, while auth & session history stay isolated.
   * - `false`: completely clean sandbox.
   */
  shareSystemConfig?: boolean;
}

export interface VibenessProfile {
  id: string;
  name: string;
  color: string;
  /** Optional emoji or short icon shown in the top-left profile pill instead of the color dot. */
  icon?: string;
  /** Clean, visible default folder for user projects (no hidden .claude/.codex clutter inside). */
  baseDir: string;
  defaultProviderId: string;
  createdAt: number;
  /** What agents of this profile may use of Vibeness itself. Off unless the user turns it on. */
  agentAccess?: { chats?: boolean };
  harnesses: {
    claude: HarnessProfileConfig;
    codex: HarnessProfileConfig;
    agy: HarnessProfileConfig;
  };
}

export interface ProfilesStore {
  activeProfileId: string;
  profiles: VibenessProfile[];
}

export interface VaultItemStatus {
  name: string;
  kind: 'file' | 'dir';
  state: 'linked' | 'local' | 'missing';
}

const PROFILE_COLORS = ['#8b5cf6', '#38bdf8', '#34d399', '#f59e0b', '#f472b6', '#fb7185'];

const CLAUDE_SHARED_ITEMS: Array<{ name: string; kind: 'file' | 'dir' }> = [
  { name: 'skills', kind: 'dir' },
  { name: 'agents', kind: 'dir' },
  { name: 'commands', kind: 'dir' },
  { name: 'plugins', kind: 'dir' },
  { name: 'settings.json', kind: 'file' },
  { name: 'CLAUDE.md', kind: 'file' },
];

const CODEX_SHARED_ITEMS: Array<{ name: string; kind: 'file' | 'dir' }> = [
  { name: 'skills', kind: 'dir' },
  { name: 'config.toml', kind: 'file' },
  { name: 'AGENTS.md', kind: 'file' },
  { name: 'instructions.md', kind: 'file' },
];

export function getVibenessHome(): string {
  return process.env.VIBENESS_HOME || path.join(os.homedir(), '.vibeness');
}

export function getDefaultProfilesRoot(): string {
  return path.join(os.homedir(), 'Vibeness');
}

function safeLstat(p: string) {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
}

export class ProfileManager {
  private readonly homeDir: string;
  private readonly storePath: string;
  private readonly profilesRootDir: string;
  private readonly vaultRootDir: string;
  private store: ProfilesStore;

  constructor(homeDir = getVibenessHome()) {
    this.homeDir = homeDir;
    this.storePath = path.join(homeDir, 'profiles.json');
    this.profilesRootDir = getDefaultProfilesRoot();
    this.vaultRootDir = path.join(homeDir, 'profiles');
    this.store = this.load();
  }

  private createDefaultStore(): ProfilesStore {
    const defaultProfile: VibenessProfile = {
      id: 'default',
      name: 'Personal',
      color: '#8b5cf6',
      baseDir: path.join(this.profilesRootDir, 'Personal'),
      defaultProviderId: 'claude',
      createdAt: Date.now(),
      harnesses: {
        claude: { mode: 'system' },
        codex: { mode: 'system' },
        agy: { mode: 'system' },
      },
    };
    return {
      activeProfileId: 'default',
      profiles: [defaultProfile],
    };
  }

  private load(): ProfilesStore {
    try {
      if (existsSync(this.storePath)) {
        const parsed = JSON.parse(readFileSync(this.storePath, 'utf8')) as Partial<ProfilesStore>;
        if (Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
          const normalized = parsed.profiles.map((p) => ({
            ...p,
            baseDir: p.baseDir || path.join(this.profilesRootDir, p.id),
            harnesses: {
              claude: p.harnesses?.claude ?? { mode: 'system' },
              codex: p.harnesses?.codex ?? { mode: 'system' },
              agy: p.harnesses?.agy ?? { mode: 'system' },
            },
          }));
          const activeId =
            parsed.activeProfileId && normalized.some((p) => p.id === parsed.activeProfileId)
              ? parsed.activeProfileId
              : normalized[0].id;
          return {
            activeProfileId: activeId,
            profiles: normalized,
          };
        }
      }
    } catch {
      // fallback to default store
    }
    const fresh = this.createDefaultStore();
    this.save(fresh);
    return fresh;
  }

  private save(next: ProfilesStore): void {
    this.store = next;
    try {
      mkdirSync(this.homeDir, { recursive: true });
      const tmp = `${this.storePath}.tmp`;
      writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
      renameSync(tmp, this.storePath);
    } catch {
      // ignore disk errors
    }
  }

  list(): ProfilesStore {
    return {
      activeProfileId: this.store.activeProfileId,
      profiles: this.store.profiles,
    };
  }

  getActiveProfile(): VibenessProfile {
    return (
      this.store.profiles.find((p) => p.id === this.store.activeProfileId) ?? this.store.profiles[0]
    );
  }

  getProfile(id: string): VibenessProfile | undefined {
    return this.store.profiles.find((p) => p.id === id);
  }

  setActiveProfile(id: string): VibenessProfile {
    const found = this.getProfile(id);
    if (!found) throw new Error(`Profile not found: ${id}`);
    this.save({ ...this.store, activeProfileId: found.id });
    return found;
  }

  private resolveUserPath(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return this.profilesRootDir;
    if (trimmed === '~') return os.homedir();
    if (trimmed.startsWith('~/')) return path.join(os.homedir(), trimmed.slice(2));
    return path.resolve(trimmed);
  }

  getVaultDir(profileId: string, harness: 'claude' | 'codex'): string {
    return path.join(this.vaultRootDir, profileId, harness);
  }

  private syncVaultSymlinks(
    vaultDir: string,
    systemDir: string,
    items: Array<{ name: string; kind: 'file' | 'dir' }>,
    shareSystemConfig: boolean,
  ): void {
    mkdirSync(vaultDir, { recursive: true });

    for (const item of items) {
      const targetPath = path.join(vaultDir, item.name);
      const sourcePath = path.join(systemDir, item.name);
      const existing = safeLstat(targetPath);

      if (shareSystemConfig) {
        if (!existing && existsSync(sourcePath)) {
          try {
            symlinkSync(sourcePath, targetPath, item.kind === 'dir' ? 'dir' : 'file');
          } catch {
            // ignore symlink errors (e.g. restricted fs)
          }
        }
      } else {
        // Clean sandbox: remove symlinks only, never touch local files
        if (existing?.isSymbolicLink()) {
          try {
            unlinkSync(targetPath);
          } catch {
            // ignore
          }
        }
      }
    }
  }

  private ensureProfileDirs(profile: VibenessProfile): void {
    try {
      mkdirSync(profile.baseDir, { recursive: true });
    } catch {
      // ignore fs errors
    }

    if (profile.harnesses.claude.mode === 'isolated') {
      const share = profile.harnesses.claude.shareSystemConfig !== false;
      this.syncVaultSymlinks(
        this.getVaultDir(profile.id, 'claude'),
        path.join(os.homedir(), '.claude'),
        CLAUDE_SHARED_ITEMS,
        share,
      );
    }

    if (profile.harnesses.codex.mode === 'isolated') {
      const share = profile.harnesses.codex.shareSystemConfig !== false;
      this.syncVaultSymlinks(
        this.getVaultDir(profile.id, 'codex'),
        path.join(os.homedir(), '.codex'),
        CODEX_SHARED_ITEMS,
        share,
      );
    }
  }

  /**
   * Detaches a symlinked config item in an isolated profile's vault by replacing
   * the symlink with a standalone local copy.
   */
  detachVaultItem(profileId: string, harness: 'claude' | 'codex', itemName: string): void {
    const allowed = (harness === 'claude' ? CLAUDE_SHARED_ITEMS : CODEX_SHARED_ITEMS).find(
      (i) => i.name === itemName,
    );
    if (!allowed) throw new Error(`Unknown vault item: ${itemName}`);

    const vaultDir = this.getVaultDir(profileId, harness);
    const systemDir = path.join(os.homedir(), harness === 'claude' ? '.claude' : '.codex');
    const targetPath = path.join(vaultDir, itemName);
    const sourcePath = path.join(systemDir, itemName);

    const st = safeLstat(targetPath);
    if (st?.isSymbolicLink()) {
      unlinkSync(targetPath);
      if (existsSync(sourcePath)) {
        cpSync(sourcePath, targetPath, { recursive: true });
      }
    }
  }

  getVaultLinksStatus(
    profileId: string,
    harness: 'claude' | 'codex',
  ): VaultItemStatus[] {
    const vaultDir = this.getVaultDir(profileId, harness);
    const items = harness === 'claude' ? CLAUDE_SHARED_ITEMS : CODEX_SHARED_ITEMS;
    return items.map((item) => {
      const st = safeLstat(path.join(vaultDir, item.name));
      if (!st) return { ...item, state: 'missing' as const };
      if (st.isSymbolicLink()) return { ...item, state: 'linked' as const };
      return { ...item, state: 'local' as const };
    });
  }

  createProfile(input: {
    name: string;
    color?: string;
    icon?: string;
    baseDir?: string;
    defaultProviderId?: string;
    agentAccess?: VibenessProfile['agentAccess'];
    harnesses?: Partial<VibenessProfile['harnesses']>;
  }): VibenessProfile {
    const cleanName = input.name.trim().slice(0, 40) || 'New Profile';
    const id = `prof_${randomUUID().slice(0, 8)}`;
    const color =
      input.color || PROFILE_COLORS[this.store.profiles.length % PROFILE_COLORS.length];
    const cleanIcon = input.icon?.trim().slice(0, 8) || undefined;
    const slug = cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || id;
    const baseDir = input.baseDir?.trim()
      ? this.resolveUserPath(input.baseDir)
      : path.join(this.profilesRootDir, slug);

    const profile: VibenessProfile = {
      id,
      name: cleanName,
      color,
      icon: cleanIcon,
      baseDir,
      defaultProviderId: input.defaultProviderId || 'claude',
      createdAt: Date.now(),
      agentAccess: { chats: input.agentAccess?.chats === true },
      harnesses: {
        claude: input.harnesses?.claude ?? { mode: 'isolated', shareSystemConfig: true },
        codex: input.harnesses?.codex ?? { mode: 'isolated', shareSystemConfig: true },
        agy: input.harnesses?.agy ?? { mode: 'system' },
      },
    };

    this.ensureProfileDirs(profile);

    this.save({
      activeProfileId: profile.id,
      profiles: [...this.store.profiles, profile],
    });
    return profile;
  }

  updateProfile(
    profileId: string,
    input: {
      name?: string;
      color?: string;
      icon?: string;
      baseDir?: string;
      agentAccess?: VibenessProfile['agentAccess'];
      harnesses?: Partial<VibenessProfile['harnesses']>;
    },
  ): VibenessProfile {
    const target = this.getProfile(profileId);
    if (!target) throw new Error(`Profile not found: ${profileId}`);

    const nextIcon =
      input.icon !== undefined ? input.icon.trim().slice(0, 8) || undefined : target.icon;

    const updated: VibenessProfile = {
      ...target,
      name: input.name?.trim() ? input.name.trim().slice(0, 40) : target.name,
      color: input.color || target.color,
      icon: nextIcon,
      baseDir: input.baseDir?.trim() ? this.resolveUserPath(input.baseDir) : target.baseDir,
      agentAccess: input.agentAccess ? { chats: input.agentAccess.chats === true } : target.agentAccess,
      harnesses: {
        claude: input.harnesses?.claude ?? target.harnesses.claude,
        codex: input.harnesses?.codex ?? target.harnesses.codex,
        agy: input.harnesses?.agy ?? target.harnesses.agy,
      },
    };
    this.ensureProfileDirs(updated);

    const nextProfiles = this.store.profiles.map((p) => (p.id === profileId ? updated : p));
    this.save({ ...this.store, profiles: nextProfiles });
    return updated;
  }

  updateHarnessConfig(
    profileId: string,
    harnessId: 'claude' | 'codex' | 'agy',
    config: HarnessProfileConfig,
  ): VibenessProfile {
    const target = this.getProfile(profileId);
    if (!target) throw new Error(`Profile not found: ${profileId}`);

    const updated: VibenessProfile = {
      ...target,
      harnesses: {
        ...target.harnesses,
        [harnessId]: config,
      },
    };
    this.ensureProfileDirs(updated);

    const nextProfiles = this.store.profiles.map((p) => (p.id === profileId ? updated : p));
    this.save({ ...this.store, profiles: nextProfiles });
    return updated;
  }

  deleteProfile(profileId: string): ProfilesStore {
    if (profileId === 'default' || this.store.profiles.length <= 1) {
      throw new Error('Cannot delete the default profile');
    }
    const nextProfiles = this.store.profiles
      .filter((p) => p.id !== profileId)
      .map((p) => {
        const fix = (cfg: HarnessProfileConfig): HarnessProfileConfig =>
          cfg.mode === 'inherit' && cfg.inheritFromProfileId === profileId
            ? { mode: 'system' }
            : cfg;
        return {
          ...p,
          harnesses: {
            claude: fix(p.harnesses.claude),
            codex: fix(p.harnesses.codex),
            agy: fix(p.harnesses.agy),
          },
        };
      });

    const nextActive =
      this.store.activeProfileId === profileId ? nextProfiles[0].id : this.store.activeProfileId;

    // Only delete the internal vault, NEVER delete user's visible projects folder (baseDir)!
    try {
      rmSync(path.join(this.vaultRootDir, profileId), { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }

    const nextStore: ProfilesStore = { activeProfileId: nextActive, profiles: nextProfiles };
    this.save(nextStore);
    return nextStore;
  }

  /**
   * Computes isolated or inherited environment variables for a given profile & harness.
   * - `system`: returns `{}` -> harness uses native ~/.claude or ~/.codex directly.
   * - `isolated`: points to Harness Vault (`~/.vibeness/profiles/<id>/{claude,codex}`),
   *   syncing symlinks for shared skills/settings if `shareSystemConfig !== false`.
   * - `inherit`: recursively resolves the parent profile's env.
   */
  resolveHarnessEnv(
    profileId: string,
    providerId: string,
    visited = new Set<string>(),
  ): Record<string, string> {
    if (visited.has(profileId)) return {};
    visited.add(profileId);

    const profile = this.getProfile(profileId) ?? this.getActiveProfile();
    if (!profile) return {};

    if (providerId === 'claude') {
      const cfg = profile.harnesses.claude;
      if (cfg.mode === 'isolated') {
        const dir = this.getVaultDir(profile.id, 'claude');
        this.syncVaultSymlinks(
          dir,
          path.join(os.homedir(), '.claude'),
          CLAUDE_SHARED_ITEMS,
          cfg.shareSystemConfig !== false,
        );
        return { CLAUDE_CONFIG_DIR: dir };
      }
      if (cfg.mode === 'inherit' && cfg.inheritFromProfileId) {
        return this.resolveHarnessEnv(cfg.inheritFromProfileId, 'claude', visited);
      }
      return {};
    }

    if (providerId === 'codex') {
      const cfg = profile.harnesses.codex;
      if (cfg.mode === 'isolated') {
        const dir = this.getVaultDir(profile.id, 'codex');
        this.syncVaultSymlinks(
          dir,
          path.join(os.homedir(), '.codex'),
          CODEX_SHARED_ITEMS,
          cfg.shareSystemConfig !== false,
        );
        return { CODEX_HOME: dir };
      }
      if (cfg.mode === 'inherit' && cfg.inheritFromProfileId) {
        return this.resolveHarnessEnv(cfg.inheritFromProfileId, 'codex', visited);
      }
      return {};
    }

    return {};
  }

  /**
   * Combined environment for an integrated terminal running inside a profile.
   * Any `claude login`, `claude mcp add`, `codex login`, etc. will automatically
   * target this profile's active vault or system config.
   */
  resolveProfileTerminalEnv(profileId: string): Record<string, string> {
    const profile = this.getProfile(profileId) ?? this.getActiveProfile();
    if (!profile) return {};
    return {
      ...this.resolveHarnessEnv(profile.id, 'claude'),
      ...this.resolveHarnessEnv(profile.id, 'codex'),
      VIBENESS_PROFILE: profile.name,
      VIBENESS_PROFILE_ID: profile.id,
    };
  }

  getProfileMetadata(profileId: string): {
    claudeConfigDir: string | null;
    codexHome: string | null;
    claudeLinks: VaultItemStatus[];
    codexLinks: VaultItemStatus[];
    agyNotice: string;
  } {
    const claudeEnv = this.resolveHarnessEnv(profileId, 'claude');
    const codexEnv = this.resolveHarnessEnv(profileId, 'codex');
    return {
      claudeConfigDir: claudeEnv.CLAUDE_CONFIG_DIR ?? null,
      codexHome: codexEnv.CODEX_HOME ?? null,
      claudeLinks: claudeEnv.CLAUDE_CONFIG_DIR ? this.getVaultLinksStatus(profileId, 'claude') : [],
      codexLinks: codexEnv.CODEX_HOME ? this.getVaultLinksStatus(profileId, 'codex') : [],
      agyNotice:
        'Antigravity (agy) stores OAuth in the OS Keychain. Isolated agy accounts require a container or GCP ADC.',
    };
  }
}
