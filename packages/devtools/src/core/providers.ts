import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { InstallOption, ModelOption, ProviderStatus } from './types.ts';

/**
 * Extensible Agent Client Protocol (ACP) provider registry.
 *
 * Ships with:
 * - `claude`: Claude Code via `@agentclientprotocol/claude-agent-acp` (uses global
 *   `claude-agent-acp` binary if installed, or transparently falls back to `npx -y`).
 * - `agy`: Antigravity (`agy acp`).
 */
export interface AcpProviderSpec {
  id: string;
  label: string;
  subtitle: string;
  command: string;
  args: string[];
  defaultModels: ModelOption[];
  installCommand: string;
  installOptions: InstallOption[];
  adapterInstallCommand?: string;
  loginCommand: string;
  docsUrl: string;
}

const AGY_DEFAULT_MODELS: ModelOption[] = [
  { modelId: 'gemini-4-neon-high', name: 'Gemini Neon (High)' },
  { modelId: 'gemini-4-neon-medium', name: 'Gemini Neon (Medium)' },
  { modelId: 'gemini-4-neon-low', name: 'Gemini Neon (Low)' },
  { modelId: 'gemini-4-carbon-high', name: 'Gemini Carbon (High)' },
  { modelId: 'gemini-4-carbon-medium', name: 'Gemini Carbon (Medium)' },
  { modelId: 'gemini-4-hydrogen-medium', name: 'Gemini Hydrogen (Medium)' },
  { modelId: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' },
  { modelId: 'claude-opus-5-5-medium', name: 'Claude Opus 5.5 (Medium)' },
  { modelId: 'claude-sonnet-5-5-medium', name: 'Claude Sonnet 5.5 (Medium)' },
];

const CLAUDE_DEFAULT_MODELS: ModelOption[] = [
  { modelId: 'default', name: 'Claude (Default)' },
  { modelId: 'opus', name: 'Claude Opus' },
  { modelId: 'sonnet', name: 'Claude Sonnet' },
  { modelId: 'haiku', name: 'Claude Haiku' },
];

const CODEX_DEFAULT_MODELS: ModelOption[] = [
  { modelId: 'default', name: 'Codex (Default)' },
];

function isExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findBinaryInPath(binName: string): string | null {
  if (!binName) return null;
  if (binName.includes(path.sep) || binName.includes('/')) {
    return existsSync(binName) ? binName : null;
  }
  const pathEnv = process.env.PATH || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  // Also check common user-local bin dirs on macOS/Linux
  const home = os.homedir();
  const extraDirs = [
    path.join(home, '.local', 'bin'),
    path.join(home, 'Library', 'pnpm'),
    path.join(home, '.local', 'share', 'pnpm'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];
  const allDirs = [...dirs, ...extraDirs.filter((d) => !dirs.includes(d))];
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];

  for (const dir of allDirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, binName + ext);
      if (isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

function resolveClaudeCommand(): { command: string; args: string[]; adapterInstalled: boolean } {
  if (process.env.CLAUDE_ACP_BIN) {
    return { command: process.env.CLAUDE_ACP_BIN, args: [], adapterInstalled: true };
  }
  const globalAcp = findBinaryInPath('claude-agent-acp');
  if (globalAcp) {
    return { command: globalAcp, args: [], adapterInstalled: true };
  }
  const npxBin = findBinaryInPath('npx') || 'npx';
  return {
    command: npxBin,
    args: ['-y', '@agentclientprotocol/claude-agent-acp'],
    adapterInstalled: false,
  };
}

function resolveCodexCommand(): { command: string; args: string[]; adapterInstalled: boolean } {
  if (process.env.CODEX_ACP_BIN) {
    return { command: process.env.CODEX_ACP_BIN, args: [], adapterInstalled: true };
  }
  const globalAcp = findBinaryInPath('codex-acp');
  if (globalAcp) {
    return { command: globalAcp, args: [], adapterInstalled: true };
  }
  const npxBin = findBinaryInPath('npx') || 'npx';
  return {
    command: npxBin,
    args: ['-y', '@agentclientprotocol/codex-acp'],
    adapterInstalled: false,
  };
}

function npmInstallCommand(pkg: string): string {
  if (process.platform !== 'win32') {
    const npmBin = findBinaryInPath('npm');
    if (npmBin) {
      const globalNodeModules = path.resolve(path.dirname(npmBin), '..', 'lib', 'node_modules');
      try {
        accessSync(globalNodeModules, constants.W_OK);
      } catch {
        return `sudo npm install -g ${pkg}`;
      }
    }
  }
  return `npm install -g ${pkg}`;
}

function resolveNpmGlobalInstall(pkg: string, brewFallback?: string): string {
  if (findBinaryInPath('pnpm')) {
    return `pnpm add -g ${pkg}`;
  }
  if (brewFallback && process.platform === 'darwin' && findBinaryInPath('brew')) {
    return brewFallback;
  }
  return npmInstallCommand(pkg);
}

function buildInstallOptions(kind: 'claude' | 'codex' | 'agy'): InstallOption[] {
  const isWin = process.platform === 'win32';
  const isMac = process.platform === 'darwin';
  const hasPnpm = Boolean(findBinaryInPath('pnpm'));
  const hasBrew = Boolean(findBinaryInPath('brew'));

  if (kind === 'claude') {
    const opts: InstallOption[] = [
      isWin
        ? { id: 'ps', label: 'PowerShell', command: 'irm https://claude.ai/install.ps1 | iex' }
        : { id: 'curl', label: 'curl', command: 'curl -fsSL https://claude.ai/install.sh | bash' },
    ];
    if (!isWin) {
      opts.push({ id: 'brew', label: 'Homebrew', command: 'brew install --cask claude-code' });
    }
    if (hasPnpm) {
      opts.push({ id: 'pnpm', label: 'pnpm', command: 'pnpm add -g @anthropic-ai/claude-code' });
    }
    opts.push({ id: 'npm', label: 'npm', command: npmInstallCommand('@anthropic-ai/claude-code') });
    return opts;
  }

  if (kind === 'codex') {
    const opts: InstallOption[] = [];
    if (hasPnpm) {
      opts.push({ id: 'pnpm', label: 'pnpm', command: 'pnpm add -g @openai/codex' });
    }
    if (isMac || hasBrew) {
      opts.push({ id: 'brew', label: 'Homebrew', command: 'brew install --cask codex' });
    }
    opts.push({ id: 'npm', label: 'npm', command: npmInstallCommand('@openai/codex') });
    opts.push(
      isWin
        ? {
            id: 'ps',
            label: 'PowerShell',
            command: 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"',
          }
        : { id: 'curl', label: 'curl', command: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh' },
    );
    return opts;
  }

  // agy
  const opts: InstallOption[] = [];
  if (hasPnpm) {
    opts.push({ id: 'pnpm', label: 'pnpm', command: 'pnpm add -g @google/antigravity' });
  }
  opts.push({ id: 'npm', label: 'npm', command: npmInstallCommand('@google/antigravity') });
  return opts;
}

function buildProviders(): Record<string, AcpProviderSpec> {
  const claudeCmd = resolveClaudeCommand();
  const codexCmd = resolveCodexCommand();
  const agyInstall = buildInstallOptions('agy');
  const claudeInstall = buildInstallOptions('claude');
  const codexInstall = buildInstallOptions('codex');
  return {
    agy: {
      id: 'agy',
      label: 'Antigravity',
      subtitle: 'agy acp',
      command: process.env.AGY_BIN || findBinaryInPath('agy') || 'agy',
      args: ['acp'],
      defaultModels: AGY_DEFAULT_MODELS,
      installCommand: agyInstall[0].command,
      installOptions: agyInstall,
      loginCommand: 'agy',
      docsUrl: 'https://antigravity.google',
    },
    claude: {
      id: 'claude',
      label: 'Claude Code',
      subtitle: 'claude-agent-acp',
      command: claudeCmd.command,
      args: claudeCmd.args,
      defaultModels: CLAUDE_DEFAULT_MODELS,
      installCommand: claudeInstall[0].command,
      installOptions: claudeInstall,
      adapterInstallCommand: resolveNpmGlobalInstall('@agentclientprotocol/claude-agent-acp'),
      loginCommand: 'claude auth login',
      docsUrl: 'https://docs.anthropic.com/en/docs/claude-code',
    },
    codex: {
      id: 'codex',
      label: 'Codex',
      subtitle: 'codex-acp',
      command: codexCmd.command,
      args: codexCmd.args,
      defaultModels: CODEX_DEFAULT_MODELS,
      installCommand: codexInstall[0].command,
      installOptions: codexInstall,
      adapterInstallCommand: resolveNpmGlobalInstall('@agentclientprotocol/codex-acp'),
      loginCommand: 'codex login',
      docsUrl: 'https://developers.openai.com/codex/cli',
    },
  };
}

export function getAcpProvider(id?: string): AcpProviderSpec {
  if (process.env.VIBENESS_TEST_AGENT) {
    const requestedId =
      id === 'claude' ? 'claude' : id === 'codex' ? 'codex' : id === 'agy' ? 'agy' : 'mock';
    return {
      id: requestedId,
      label:
        requestedId === 'claude'
          ? 'Claude Code'
          : requestedId === 'codex'
            ? 'Codex'
            : requestedId === 'agy'
              ? 'Antigravity'
              : 'Mock ACP Agent (Test)',
      subtitle:
        requestedId === 'claude'
          ? 'claude-agent-acp'
          : requestedId === 'codex'
            ? 'codex-acp'
            : 'mock acp',
      command: process.execPath,
      args: [process.env.VIBENESS_TEST_AGENT],
      defaultModels:
        requestedId === 'claude'
          ? CLAUDE_DEFAULT_MODELS
          : requestedId === 'codex'
            ? CODEX_DEFAULT_MODELS
            : AGY_DEFAULT_MODELS,
      installCommand:
        requestedId === 'codex'
          ? 'npm install -g @openai/codex'
          : 'curl -fsSL https://claude.ai/install.sh | bash',
      installOptions: [],
      loginCommand: requestedId === 'codex' ? 'codex login' : 'claude auth login',
      docsUrl: 'https://github.com/agilov/vibeness',
    };
  }
  const providers = buildProviders();
  const effectiveId = id || process.env.AGENT_PROVIDER || 'agy';
  return providers[effectiveId] ?? providers.agy;
}

export function listAcpProviders(): AcpProviderSpec[] {
  return Object.values(buildProviders());
}

function execFileText(
  command: string,
  args: string[],
  timeoutMs = 3000,
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const env = { ...process.env };
    delete env.CLAUDECODE;
    execFile(command, args, { timeout: timeoutMs, env }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
      });
    });
  });
}

async function detectClaudeStatus(spec: AcpProviderSpec): Promise<ProviderStatus> {
  const claudeBin = findBinaryInPath('claude');
  const adapterInstalled = Boolean(process.env.CLAUDE_ACP_BIN || findBinaryInPath('claude-agent-acp'));
  const hasApiKey = Boolean(process.env.ANTHROPIC_API_KEY && process.env.ANTHROPIC_API_KEY.trim());

  if (!claudeBin && !adapterInstalled && !hasApiKey) {
    return {
      id: 'claude',
      name: spec.label,
      subtitle: spec.subtitle,
      health: 'not_installed',
      installed: false,
      loggedIn: false,
      adapterInstalled: false,
      installCommand: spec.installCommand,
      installOptions: spec.installOptions,
      adapterInstallCommand: spec.adapterInstallCommand,
      loginCommand: spec.loginCommand,
      docsUrl: spec.docsUrl,
      detail: 'Claude Code CLI is not installed in PATH.',
    };
  }

  let loggedIn = hasApiKey;
  let accountLabel: string | undefined = hasApiKey ? 'ANTHROPIC_API_KEY' : undefined;
  let detail: string | undefined;

  if (claudeBin) {
    const res = await execFileText(claudeBin, ['auth', 'status'], 3000);
    if (res.stdout.trim()) {
      try {
        const parsed = JSON.parse(res.stdout) as {
          loggedIn?: boolean;
          email?: string;
          subscriptionType?: string;
          authMethod?: string;
        };
        if (parsed.loggedIn) {
          loggedIn = true;
          const parts = [parsed.email, parsed.subscriptionType].filter(Boolean);
          accountLabel = parts.length > 0 ? parts.join(' · ') : parsed.authMethod || 'Signed in';
        } else if (!hasApiKey) {
          loggedIn = false;
          detail = 'Run `claude auth login` in your terminal to sign in.';
        }
      } catch {
        // Older Claude CLI without JSON auth status — check ~/.claude existence
        if (existsSync(path.join(os.homedir(), '.claude', '.credentials.json')) || existsSync(path.join(os.homedir(), '.claude.json'))) {
          loggedIn = true;
        }
      }
    }
  }

  return {
    id: 'claude',
    name: spec.label,
    subtitle: adapterInstalled ? 'claude-agent-acp' : 'via npx @agentclientprotocol/claude-agent-acp',
    health: loggedIn ? 'ready' : 'not_logged_in',
    installed: true,
    loggedIn,
    adapterInstalled,
    accountLabel,
    installCommand: spec.installCommand,
    adapterInstallCommand: spec.adapterInstallCommand,
    loginCommand: spec.loginCommand,
    docsUrl: spec.docsUrl,
    detail,
  };
}

async function detectCodexStatus(spec: AcpProviderSpec): Promise<ProviderStatus> {
  const codexBin = findBinaryInPath('codex');
  const adapterInstalled = Boolean(process.env.CODEX_ACP_BIN || findBinaryInPath('codex-acp'));
  const hasApiKey = Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.trim());

  if (!codexBin && !adapterInstalled && !hasApiKey) {
    return {
      id: 'codex',
      name: spec.label,
      subtitle: spec.subtitle,
      health: 'not_installed',
      installed: false,
      loggedIn: false,
      adapterInstalled: false,
      installCommand: spec.installCommand,
      installOptions: spec.installOptions,
      adapterInstallCommand: spec.adapterInstallCommand,
      loginCommand: spec.loginCommand,
      docsUrl: spec.docsUrl,
      detail: 'Codex CLI (`codex`) is not installed in PATH.',
    };
  }

  let loggedIn = hasApiKey;
  let accountLabel: string | undefined = hasApiKey ? 'OPENAI_API_KEY' : undefined;
  let detail: string | undefined;

  if (codexBin) {
    const res = await execFileText(codexBin, ['login', 'status'], 3000);
    const out = `${res.stdout}\n${res.stderr}`.trim();
    if (res.ok && /logged in/i.test(out)) {
      loggedIn = true;
      const cleanLine = out.split('\n')[0]?.trim();
      accountLabel = cleanLine || 'Signed in';
    } else if (!hasApiKey) {
      loggedIn = false;
      detail = 'Run `codex login` in your terminal to sign in.';
    }
  }

  return {
    id: 'codex',
    name: spec.label,
    subtitle: adapterInstalled ? 'codex-acp' : 'via npx @agentclientprotocol/codex-acp',
    health: loggedIn ? 'ready' : 'not_logged_in',
    installed: true,
    loggedIn,
    adapterInstalled,
    accountLabel,
    installCommand: spec.installCommand,
    adapterInstallCommand: spec.adapterInstallCommand,
    loginCommand: spec.loginCommand,
    docsUrl: spec.docsUrl,
    detail,
  };
}

async function detectAgyStatus(spec: AcpProviderSpec): Promise<ProviderStatus> {
  const agyBin = process.env.AGY_BIN
    ? (existsSync(process.env.AGY_BIN) ? process.env.AGY_BIN : null)
    : findBinaryInPath('agy');

  if (!agyBin) {
    return {
      id: 'agy',
      name: spec.label,
      subtitle: spec.subtitle,
      health: 'not_installed',
      installed: false,
      loggedIn: false,
      installCommand: spec.installCommand,
      installOptions: spec.installOptions,
      loginCommand: spec.loginCommand,
      docsUrl: spec.docsUrl,
      detail: 'Antigravity CLI (`agy`) is not installed in PATH.',
    };
  }

  // Check if Antigravity local state directory exists as a lightweight sign-in heuristic
  const agyDir = path.join(os.homedir(), '.gemini', 'antigravity');
  const hasLocalConfig = existsSync(agyDir);

  return {
    id: 'agy',
    name: spec.label,
    subtitle: spec.subtitle,
    health: hasLocalConfig ? 'ready' : 'not_logged_in',
    installed: true,
    loggedIn: hasLocalConfig,
    installCommand: spec.installCommand,
    loginCommand: spec.loginCommand,
    docsUrl: spec.docsUrl,
    detail: hasLocalConfig ? undefined : 'Run `agy` in your terminal to sign in.',
  };
}

let cachedStatuses: ProviderStatus[] | null = null;
let cachedAt = 0;
const STATUS_TTL_MS = 10_000;

export async function detectProvidersStatus(forceRefresh = false): Promise<ProviderStatus[]> {
  // Deterministic test override for E2E onboarding tests
  if (process.env.VIBENESS_TEST_PROVIDERS) {
    try {
      const parsed = JSON.parse(process.env.VIBENESS_TEST_PROVIDERS) as ProviderStatus[];
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // fall through
    }
  }

  if (process.env.VIBENESS_TEST_AGENT) {
    return [
      {
        id: 'mock',
        name: 'mock',
        subtitle: 'Mock ACP Agent (Test)',
        health: 'ready',
        installed: true,
        loggedIn: true,
        installCommand: '',
        loginCommand: '',
        docsUrl: 'https://github.com/agilov/vibeness',
      },
      {
        id: 'claude',
        name: 'Claude Code',
        subtitle: 'claude-agent-acp',
        health: 'ready',
        installed: true,
        loggedIn: true,
        adapterInstalled: true,
        accountLabel: 'test@claude.ai · max',
        installCommand: 'curl -fsSL https://claude.ai/install.sh | bash',
        adapterInstallCommand: 'npm install -g @agentclientprotocol/claude-agent-acp',
        loginCommand: 'claude auth login',
        docsUrl: 'https://docs.anthropic.com/en/docs/claude-code',
      },
      {
        id: 'codex',
        name: 'Codex',
        subtitle: 'codex-acp',
        health: 'not_logged_in',
        installed: true,
        loggedIn: false,
        adapterInstalled: false,
        installCommand: 'npm install -g @openai/codex',
        adapterInstallCommand: 'npm install -g @agentclientprotocol/codex-acp',
        loginCommand: 'codex login',
        docsUrl: 'https://developers.openai.com/codex/cli',
        detail: 'Run `codex login` in your terminal to sign in.',
      },
      {
        id: 'agy',
        name: 'Antigravity',
        subtitle: 'agy acp',
        health: 'not_installed',
        installed: false,
        loggedIn: false,
        installCommand: 'npm install -g @google/antigravity',
        loginCommand: 'agy',
        docsUrl: 'https://antigravity.google',
        detail: 'Antigravity CLI (`agy`) is not installed in PATH.',
      },
    ];
  }

  const now = Date.now();
  if (!forceRefresh && cachedStatuses && now - cachedAt < STATUS_TTL_MS) {
    return cachedStatuses;
  }

  const providers = buildProviders();
  const [agy, claude, codex] = await Promise.all([
    detectAgyStatus(providers.agy),
    detectClaudeStatus(providers.claude),
    detectCodexStatus(providers.codex),
  ]);

  cachedStatuses = [claude, codex, agy];
  cachedAt = now;
  return cachedStatuses;
}

/**
 * Picks the best initial provider ID:
 * respects explicit AGENT_PROVIDER env, otherwise prefers the first ready provider.
 */
export async function pickDefaultProviderId(): Promise<string> {
  if (process.env.VIBENESS_TEST_AGENT) return 'mock';
  if (process.env.AGENT_PROVIDER) return process.env.AGENT_PROVIDER;
  const statuses = await detectProvidersStatus();
  const ready = statuses.find((s) => s.health === 'ready');
  return ready?.id ?? statuses[0]?.id ?? 'claude';
}
