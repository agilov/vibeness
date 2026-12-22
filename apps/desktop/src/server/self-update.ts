import { execSync } from 'node:child_process';
import fs, { existsSync } from 'node:fs';
import path from 'node:path';
import git from 'isomorphic-git';
import httpClient from 'isomorphic-git/http/node';

export interface UpstreamCommit {
  hash: string;
  date: string;
  subject: string;
}

export interface SelfUpdateStatus {
  repoRoot: string;
  isGitRepo: boolean;
  gitEngine: 'system' | 'embedded';
  branch: string;
  isCustomBranch: boolean;
  headShort: string;
  hasLocalCustomizations: boolean;
  modifiedFiles: string[];
  customCommits: UpstreamCommit[];
  remoteName: string | null;
  behindCount: number;
  upstreamCommits: UpstreamCommit[];
  lastCheckpoint: string | null;
}

let cachedSystemGit: boolean | null = null;
function hasSystemGit(): boolean {
  if (cachedSystemGit !== null) return cachedSystemGit;
  try {
    execSync('git --version', { stdio: 'ignore', timeout: 2000 });
    cachedSystemGit = true;
  } catch {
    cachedSystemGit = false;
  }
  return cachedSystemGit;
}

function runGit(cwd: string, args: string): string {
  return execSync(`git ${args}`, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 8000,
  }).trim();
}

export class SelfUpdateManager {
  private readonly repoRoot: string;

  constructor(repoRoot: string) {
    this.repoRoot = repoRoot;
  }

  getRepoRoot(): string {
    return this.repoRoot;
  }

  private detectRemoteSync(): string | null {
    try {
      const remotes = runGit(this.repoRoot, 'remote')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      if (remotes.includes('upstream')) return 'upstream';
      if (remotes.includes('origin')) return 'origin';
      return remotes[0] ?? null;
    } catch {
      return null;
    }
  }

  private async detectRemoteEmbedded(): Promise<string | null> {
    try {
      const remotes = await git.listRemotes({ fs, dir: this.repoRoot });
      const names = remotes.map((r) => r.remote);
      if (names.includes('upstream')) return 'upstream';
      if (names.includes('origin')) return 'origin';
      return names[0] ?? null;
    } catch {
      return null;
    }
  }

  private async getLastCheckpoint(): Promise<string | null> {
    if (hasSystemGit()) {
      try {
        const tags = runGit(this.repoRoot, 'tag -l "vibeness-safe-*" --sort=-creatordate')
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
        return tags[0] ?? null;
      } catch {
        return null;
      }
    }
    try {
      const tags = (await git.listTags({ fs, dir: this.repoRoot }))
        .filter((t) => t.startsWith('vibeness-safe-'))
        .sort()
        .reverse();
      return tags[0] ?? null;
    } catch {
      return null;
    }
  }

  async getStatus(fetchRemote = false): Promise<SelfUpdateStatus> {
    const engine: 'system' | 'embedded' = hasSystemGit() ? 'system' : 'embedded';
    const isGitRepo = existsSync(path.join(this.repoRoot, '.git'));
    if (!isGitRepo) {
      return {
        repoRoot: this.repoRoot,
        isGitRepo: false,
        gitEngine: engine,
        branch: '',
        isCustomBranch: false,
        headShort: '',
        hasLocalCustomizations: false,
        modifiedFiles: [],
        customCommits: [],
        remoteName: null,
        behindCount: 0,
        upstreamCommits: [],
        lastCheckpoint: null,
      };
    }

    if (engine === 'system') {
      return this.getStatusSystem(fetchRemote);
    }
    return this.getStatusEmbedded(fetchRemote);
  }

  private async getStatusSystem(fetchRemote: boolean): Promise<SelfUpdateStatus> {
    let branch = 'main';
    let headShort = '';
    let modifiedFiles: string[] = [];
    try {
      branch = runGit(this.repoRoot, 'rev-parse --abbrev-ref HEAD') || 'main';
      headShort = runGit(this.repoRoot, 'rev-parse --short HEAD');
      const porcelain = runGit(this.repoRoot, 'status --porcelain');
      modifiedFiles = porcelain
        ? porcelain
            .split('\n')
            .map((l) => l.slice(3).trim())
            .filter(Boolean)
        : [];
    } catch {
      // repo may have no commits yet
    }

    const isCustomBranch = branch !== 'main' && branch !== 'master' && branch !== 'HEAD';
    let customCommits: UpstreamCommit[] = [];
    if (isCustomBranch) {
      try {
        const rawCustom = runGit(this.repoRoot, 'log main..HEAD --pretty=format:"%h|%cs|%s" -n 20');
        if (rawCustom) {
          customCommits = rawCustom.split('\n').map((line) => {
            const [hash, date, ...rest] = line.split('|');
            return { hash, date, subject: rest.join('|') };
          });
        }
      } catch {
        // ignore
      }
    }

    const remoteName = this.detectRemoteSync();
    let behindCount = 0;
    let upstreamCommits: UpstreamCommit[] = [];

    if (remoteName && headShort) {
      if (fetchRemote) {
        try {
          runGit(this.repoRoot, `fetch ${remoteName} main --quiet`);
        } catch {
          // offline or no remote access
        }
      }
      try {
        const rawLog = runGit(
          this.repoRoot,
          `log HEAD..${remoteName}/main --pretty=format:"%h|%cs|%s" -n 20`,
        );
        if (rawLog) {
          upstreamCommits = rawLog.split('\n').map((line) => {
            const [hash, date, ...rest] = line.split('|');
            return { hash, date, subject: rest.join('|') };
          });
          behindCount = upstreamCommits.length;
        }
      } catch {
        // ignore
      }
    }

    return {
      repoRoot: this.repoRoot,
      isGitRepo: true,
      gitEngine: 'system',
      branch,
      isCustomBranch,
      headShort,
      hasLocalCustomizations: modifiedFiles.length > 0 || customCommits.length > 0,
      modifiedFiles,
      customCommits,
      remoteName,
      behindCount,
      upstreamCommits,
      lastCheckpoint: await this.getLastCheckpoint(),
    };
  }

  private async getStatusEmbedded(fetchRemote: boolean): Promise<SelfUpdateStatus> {
    let branch = 'main';
    let headShort = '';
    const modifiedFiles: string[] = [];
    try {
      branch = (await git.currentBranch({ fs, dir: this.repoRoot })) || 'main';
      const oid = await git.resolveRef({ fs, dir: this.repoRoot, ref: 'HEAD' });
      headShort = oid.slice(0, 7);
      const matrix = await git.statusMatrix({ fs, dir: this.repoRoot });
      for (const [filepath, head, workdir, stage] of matrix) {
        if (head !== workdir || head !== stage) modifiedFiles.push(filepath);
      }
    } catch {
      // empty repo
    }

    const remoteName = await this.detectRemoteEmbedded();
    if (remoteName && fetchRemote) {
      try {
        await git.fetch({
          fs,
          http: httpClient,
          dir: this.repoRoot,
          remote: remoteName,
          ref: 'main',
          singleBranch: true,
        });
      } catch {
        // offline
      }
    }

    const isCustomBranch = branch !== 'main' && branch !== 'master';
    return {
      repoRoot: this.repoRoot,
      isGitRepo: true,
      gitEngine: 'embedded',
      branch,
      isCustomBranch,
      headShort,
      hasLocalCustomizations: modifiedFiles.length > 0,
      modifiedFiles,
      customCommits: [],
      remoteName,
      behindCount: 0,
      upstreamCommits: [],
      lastCheckpoint: await this.getLastCheckpoint(),
    };
  }

  async ensureCustomBranch(
    branchName = 'custom',
  ): Promise<{ ok: boolean; branch?: string; error?: string }> {
    const clean = branchName.replace(/[^a-z0-9/_-]/gi, '').slice(0, 40) || 'custom';
    try {
      if (hasSystemGit()) {
        const current = runGit(this.repoRoot, 'rev-parse --abbrev-ref HEAD');
        if (current === clean) return { ok: true, branch: clean };
        try {
          runGit(this.repoRoot, `checkout ${clean}`);
        } catch {
          runGit(this.repoRoot, `checkout -b ${clean}`);
        }
        return { ok: true, branch: clean };
      }
      const branches = await git.listBranches({ fs, dir: this.repoRoot });
      if (!branches.includes(clean)) {
        await git.branch({ fs, dir: this.repoRoot, ref: clean, checkout: true });
      } else {
        await git.checkout({ fs, dir: this.repoRoot, ref: clean });
      }
      return { ok: true, branch: clean };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async createCheckpoint(
    label = 'manual',
  ): Promise<{ ok: boolean; tag?: string; error?: string }> {
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const safeLabel = label.replace(/[^a-z0-9_-]/gi, '').slice(0, 20) || 'safe';
      const tag = `vibeness-safe-${stamp}-${safeLabel}`;
      if (hasSystemGit()) {
        runGit(this.repoRoot, `tag ${tag}`);
      } else {
        await git.tag({ fs, dir: this.repoRoot, ref: tag });
      }
      return { ok: true, tag };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async rollbackToLastCheckpoint(): Promise<{ ok: boolean; tag?: string; error?: string }> {
    const tag = await this.getLastCheckpoint();
    if (!tag) {
      return { ok: false, error: 'No safety checkpoint found yet.' };
    }
    try {
      if (hasSystemGit()) {
        runGit(this.repoRoot, 'checkout -- .');
        runGit(this.repoRoot, `reset --hard ${tag}`);
      } else {
        await git.checkout({ fs, dir: this.repoRoot, ref: tag, force: true });
      }
      return { ok: true, tag };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  buildAgentMergePrompt(status: SelfUpdateStatus): string {
    const commitsList =
      status.upstreamCommits.length > 0
        ? status.upstreamCommits.map((c) => `- ${c.hash} (${c.date}): ${c.subject}`).join('\n')
        : '(No unmerged upstream commits found yet — run `git fetch` to check again.)';
    return [
      `Review Vibeness upstream updates in ${status.repoRoot} (${status.remoteName ?? 'origin'}/main) vs my branch \`${status.branch}\`:`,
      commitsList,
      '',
      `Please inspect \`git diff HEAD..${status.remoteName ?? 'origin'}/main\` and my customizations on \`${status.branch}\`, summarize what is genuinely useful, and selectively merge only the improvements that do not break my custom extensions or core tweaks.`,
    ].join('\n');
  }
}
