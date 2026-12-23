import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { EffortOption, ModelOption, ModeOption, SlashCommandOption } from './types.ts';

/**
 * What a harness offers, kept on disk so that a new chat shows its models, modes and commands at once
 * instead of after the harness has started. Every chat that starts brings it up to date for free.
 */
export interface HarnessInfo {
  /** Of its command line program. */
  version?: string;
  models: ModelOption[];
  efforts: EffortOption[];
  defaultModelId: string | null;
  modes: ModeOption[];
  commands: SlashCommandOption[];
  updatedAt: number;
}

export type HarnessOffer = Partial<Omit<HarnessInfo, 'updatedAt'>>;

const EMPTY: HarnessInfo = { models: [], efforts: [], defaultModelId: null, modes: [], commands: [], updatedAt: 0 };
/** Models also change on the side of the provider, without a new version. */
const MAX_AGE = 7 * 86_400_000;

export class HarnessInfoStore {
  private readonly file: string;
  private entries: Record<string, HarnessInfo> = {};
  private readonly probedAt = new Map<string, number>();

  constructor(home: string) {
    this.file = path.join(home, 'harness-info.json');
    // Before, only models and efforts were kept, in another file.
    for (const file of [this.file, path.join(home, 'model-cache.json')]) {
      try {
        if (!existsSync(file)) continue;
        const { entries } = JSON.parse(readFileSync(file, 'utf8')) as { entries: Record<string, Partial<HarnessInfo>> };
        for (const [key, entry] of Object.entries(entries)) this.entries[key] = { ...EMPTY, ...entry };
        break;
      } catch {
        // Broken: it fills up again with the next chat.
      }
    }
  }

  get(profileId: string, harness: string): HarnessInfo | null {
    return this.entries[`${profileId}:${harness}`] ?? null;
  }

  /** Empty lists mean "not known yet" and never replace what is known. */
  save(profileId: string, harness: string, offer: HarnessOffer): HarnessInfo {
    const key = `${profileId}:${harness}`;
    const known = Object.fromEntries(
      Object.entries(offer).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0)),
    );
    const before = this.entries[key] ?? EMPTY;
    // The age is that of the models: a version alone says nothing about them.
    const next: HarnessInfo = { ...before, ...known, updatedAt: known.models ? Date.now() : before.updatedAt };
    this.entries[key] = next;
    const changed = JSON.stringify({ ...before, updatedAt: 0 }) !== JSON.stringify({ ...next, updatedAt: 0 });
    if (changed || next.updatedAt - before.updatedAt > 60_000) this.write();
    return next;
  }

  private write(): void {
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      writeFileSync(`${this.file}.tmp`, JSON.stringify({ version: 1, entries: this.entries }, null, 2));
      renameSync(`${this.file}.tmp`, this.file);
    } catch {
      // The disk is full or read-only: the information lasts until the core stops.
    }
  }

  /**
   * Whether to start the harness only to ask what it offers. As rarely as possible: Antigravity leaves
   * an empty conversation in the user's history each time (checked with 1.6.2).
   */
  needsProbe(profileId: string, harness: string, version: string | null, now = Date.now()): boolean {
    // A harness that does not start must not be started again and again.
    const last = this.probedAt.get(`${profileId}:${harness}`);
    if (last !== undefined && now - last < 86_400_000) return false;
    const info = this.get(profileId, harness);
    if (!info || info.models.length === 0) return true;
    // A version seen for the first time is not a new one.
    if (version && info.version && version !== info.version) return true;
    return now - info.updatedAt > MAX_AGE;
  }

  probed(profileId: string, harness: string, now = Date.now()): void {
    this.probedAt.set(`${profileId}:${harness}`, now);
  }
}

/** Asks a program for its version: takes no time and leaves no traces. */
export function readVersion(binary: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(binary, ['--version'], { env, timeout: 5_000 }, (err, stdout) => {
      resolve(err ? null : (stdout.match(/\d+\.\d+(?:\.\d+)?(?:-[\w.]+)?/)?.[0] ?? null));
    });
  });
}
