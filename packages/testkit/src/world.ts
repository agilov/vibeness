import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCENARIOS, type ScenarioName } from './scenarios.ts';

export type HarnessId = 'claude' | 'codex' | 'agy';
export type HarnessState = 'ready' | 'signed-out' | 'missing';

/** Behaviour of the fake agent; re-read on every prompt, so it can be changed live. */
export interface WorldSettings {
  /** Extra delay before every streamed chunk. */
  agentDelayMs: number;
  agentModels?: Array<{ modelId: string; name: string }>;
  /** Said by the agent as soon as a session starts, before anybody asked. */
  agentGreeting?: string;
  /** Like Pi: an imported chat goes on as text in a new session. */
  agentCannotFork?: boolean;
  /** When set, the agent exits on startup with this message on stderr. */
  agentStartError: string | null;
  /** Folder returned by the native folder dialog; null means "cancelled". */
  pickDirectory: string | null;
}

export const FAKE_AGENT_PATH = fileURLToPath(new URL('./fake-agent.mjs', import.meta.url));
const FAKE_CLI_PATH = fileURLToPath(new URL('./fake-cli.mjs', import.meta.url));

const HARNESS_BINARIES: Record<HarnessId, string[]> = {
  claude: ['claude', 'claude-agent-acp'],
  codex: ['codex', 'codex-acp'],
  agy: ['agy'],
};
const LOGIN_COMMANDS: Record<HarnessId, [string, ...string[]]> = {
  claude: ['claude', 'auth', 'login'],
  codex: ['codex', 'login'],
  agy: ['agy'],
};
/** Everything that could reach the network, open a window or install software for real. */
const SHADOWED_COMMANDS = [
  'npm', 'npx', 'pnpm', 'yarn', 'brew', 'curl', 'wget', 'ssh', 'sudo', 'open', 'xdg-open',
  'osascript', 'zenity',
];

const GIT_ENV = {
  GIT_AUTHOR_NAME: 'Fake User',
  GIT_AUTHOR_EMAIL: 'fake@vibeness.test',
  GIT_COMMITTER_NAME: 'Fake User',
  GIT_COMMITTER_EMAIL: 'fake@vibeness.test',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
};

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * A sandbox that replaces everything Vibeness takes from the outside: HOME, PATH, agent CLIs,
 * their logins, the workspace and the app's own git checkout.
 *
 * The product is not aware of it. It runs the same code against different surroundings, so there
 * are no `if (test)` branches to maintain and tests cover the real detection, spawning and storage.
 */
export class World {
  readonly dir: string;
  readonly home: string;
  readonly workspace: string;
  /** Throwaway checkout used by self-update, checkpoints and `src/custom` extensions. */
  readonly source: string;
  readonly vibenessHome: string;
  scenario: ScenarioName;

  constructor(dir: string, scenario: ScenarioName) {
    mkdirSync(dir, { recursive: true });
    this.dir = realpathSync(dir);
    this.home = path.join(this.dir, 'home');
    this.workspace = path.join(this.home, 'projects', 'acme-shop');
    this.source = path.join(this.dir, 'source');
    this.vibenessHome = path.join(this.home, '.vibeness');
    this.scenario = scenario;
  }

  /** Complete environment of the fake core. Nothing is inherited from the real one. */
  get env(): Record<string, string> {
    return {
      ...GIT_ENV,
      HOME: this.home,
      USER: 'fake',
      SHELL: '/bin/sh',
      LANG: 'en_US.UTF-8',
      TERM: 'xterm-256color',
      TMPDIR: path.join(this.dir, 'tmp'),
      PATH: [path.join(this.dir, 'bin'), '/usr/bin', '/bin'].join(path.delimiter),
      VIBENESS_PATH_ONLY: '1',
      VIBENESS_WORLD_DIR: this.dir,
      VIBENESS_HOME: this.vibenessHome,
      VIBENESS_WORKSPACE: this.workspace,
      VIBENESS_SOURCE_ROOT: this.source,
      VIBENESS_HOST_NAME: 'fake-mac',
    };
  }

  /** Wipes the sandbox and builds it again from a scenario. */
  reset(scenario: ScenarioName = this.scenario): this {
    this.scenario = scenario;
    // Never delete a directory this class did not create.
    const marker = path.join(this.dir, 'world.json');
    if (readdirSync(this.dir).length > 0 && !existsSync(marker)) {
      throw new Error(`Not a Vibeness fake world, refusing to wipe: ${this.dir}`);
    }
    for (const entry of ['home', 'source', 'upstream.git', 'bin', 'lib', 'tmp']) {
      rmSync(path.join(this.dir, entry), { recursive: true, force: true });
    }
    for (const entry of ['home', 'bin', 'lib/node_modules', 'tmp']) {
      mkdirSync(path.join(this.dir, entry), { recursive: true });
    }
    mkdirSync(this.workspace, { recursive: true });
    mkdirSync(path.join(this.vibenessHome, 'threads'), { recursive: true });
    writeFileSync(marker, JSON.stringify({ scenario }, null, 2));

    for (const name of SHADOWED_COMMANDS) this.writeBinary(name);
    // The app's terminal is a login shell. System profiles rebuild PATH there and would put the real
    // curl, npm and agents before the fake ones.
    this.writeHomeFile('.profile', `export PATH=${shellQuote(this.env.PATH!)}\n`);
    writeFileSync(
      path.join(this.dir, 'install.json'),
      JSON.stringify({
        installHarness: Object.fromEntries(
          Object.entries(HARNESS_BINARIES).map(([id, names]) => [
            id,
            Object.fromEntries(names.map((name) => [name, this.wrapper(name)])),
          ]),
        ),
      }),
    );
    this.writeSettings({ agentDelayMs: 0, agentStartError: null, pickDirectory: this.workspace });
    this.createSourceCheckout();
    SCENARIOS[scenario].build(this);
    return this;
  }

  private wrapper(name: string): string {
    return `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(FAKE_CLI_PATH)} ${name} "$@"\n`;
  }

  private writeBinary(name: string): void {
    writeFileSync(path.join(this.dir, 'bin', name), this.wrapper(name), { mode: 0o755 });
  }

  setHarness(id: HarnessId, state: HarnessState): void {
    for (const file of ['.claude/.fake-auth.json', '.codex/.fake-auth.json', '.gemini/antigravity']) {
      if (file.startsWith({ claude: '.claude', codex: '.codex', agy: '.gemini' }[id])) {
        rmSync(path.join(this.home, file), { recursive: true, force: true });
      }
    }
    for (const name of HARNESS_BINARIES[id]) {
      if (state === 'missing') rmSync(path.join(this.dir, 'bin', name), { force: true });
      else this.writeBinary(name);
    }
    if (state === 'ready') this.run(...LOGIN_COMMANDS[id]);
  }

  getHarness(id: HarnessId): HarnessState {
    if (!existsSync(path.join(this.dir, 'bin', HARNESS_BINARIES[id][0]))) return 'missing';
    const auth = {
      claude: '.claude/.fake-auth.json',
      codex: '.codex/.fake-auth.json',
      agy: '.gemini/antigravity',
    }[id];
    return existsSync(path.join(this.home, auth)) ? 'ready' : 'signed-out';
  }

  /** Runs a command inside the sandbox. */
  run(command: string, ...args: string[]): string {
    const local = path.join(this.dir, 'bin', command);
    return execFileSync(existsSync(local) ? local : command, args, {
      cwd: this.workspace,
      env: this.env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  get settings(): WorldSettings {
    return JSON.parse(readFileSync(path.join(this.dir, 'settings.json'), 'utf8')) as WorldSettings;
  }

  updateSettings(patch: Partial<WorldSettings>): WorldSettings {
    const next = { ...this.settings, ...patch };
    this.writeSettings(next);
    return next;
  }

  private writeSettings(next: WorldSettings): void {
    const file = path.join(this.dir, 'settings.json');
    writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2));
    renameSync(`${file}.tmp`, file);
  }

  /** Makes the workspace a git repository with one commit. */
  commitWorkspace(message = 'first'): void {
    if (!existsSync(path.join(this.workspace, '.git'))) this.git(this.workspace, 'init', '-q', '-b', 'main');
    this.git(this.workspace, 'add', '-A');
    this.git(this.workspace, 'commit', '-q', '-m', message);
  }

  /** Writes a file relative to the workspace. */
  writeWorkspaceFile(relPath: string, content: string): string {
    return writeFile(path.join(this.workspace, relPath), content);
  }

  /** Writes a file relative to HOME. */
  writeHomeFile(relPath: string, content: string): string {
    return writeFile(path.join(this.home, relPath), content);
  }

  git(cwd: string, ...args: string[]): string {
    return execFileSync('git', args, {
      cwd,
      env: this.env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }

  private createSourceCheckout(): void {
    writeFile(path.join(this.source, 'apps/desktop/package.json'), '{ "name": "@vibeness/desktop" }\n');
    writeFile(path.join(this.source, 'README.md'), '# Vibeness (fake checkout)\n');
    this.git(this.source, 'init', '-q', '-b', 'main');
    this.git(this.source, 'add', '-A');
    this.git(this.source, 'commit', '-q', '-m', 'feat: initial release');
    const upstream = path.join(this.dir, 'upstream.git');
    this.git(this.dir, 'clone', '-q', '--bare', this.source, upstream);
    this.git(this.source, 'remote', 'add', 'origin', upstream);
    this.git(this.source, 'fetch', '-q', 'origin');
  }

  /** Publishes commits upstream that the checkout does not have yet. */
  publishUpstream(subjects: string[]): void {
    const clone = path.join(this.dir, 'tmp', 'publisher');
    this.git(this.dir, 'clone', '-q', path.join(this.dir, 'upstream.git'), clone);
    subjects.forEach((subject, i) => {
      writeFile(path.join(clone, `CHANGES-${i}.md`), `${subject}\n`);
      this.git(clone, 'add', '-A');
      this.git(clone, 'commit', '-q', '-m', subject);
    });
    this.git(clone, 'push', '-q', 'origin', 'main');
    rmSync(clone, { recursive: true, force: true });
    this.git(this.source, 'fetch', '-q', 'origin');
  }


  destroy(): void {
    rmSync(this.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

function writeFile(file: string, content: string): string {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
  return file;
}

/** Creates (or rebuilds) a fake world. Without `dir` it lives in a new temporary directory. */
export function createWorld(opts: { scenario?: ScenarioName; dir?: string } = {}): World {
  const dir =
    opts.dir ??
    path.join(os.tmpdir(), 'vibeness-worlds', `${process.pid}-${Math.random().toString(36).slice(2, 10)}`);
  return new World(dir, opts.scenario ?? 'ready').reset();
}
