import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { EffortOption, ModelOption } from './types.ts';

export interface CachedProviderModels {
  models: ModelOption[];
  efforts: EffortOption[];
  defaultModelId?: string | null;
  updatedAt: number;
}

interface ModelCacheFile {
  version: 2;
  entries: Record<string, CachedProviderModels>;
}

export class ModelCacheStore {
  private readonly filePath: string;
  private entries: Record<string, CachedProviderModels> = {};

  constructor(homeDir: string) {
    this.filePath = path.join(homeDir, 'model-cache.json');
    this.load();
  }

  private key(profileId: string, providerId: string): string {
    return `${profileId}:${providerId}`;
  }

  private load(): void {
    try {
      if (!existsSync(this.filePath)) return;
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<ModelCacheFile>;
      if (parsed.version === 2 && parsed.entries && typeof parsed.entries === 'object') {
        this.entries = parsed.entries;
      }
    } catch {
      // ignore corrupted cache
    }
  }

  private save(): void {
    try {
      mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp`;
      const payload: ModelCacheFile = { version: 2, entries: this.entries };
      writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
      renameSync(tmp, this.filePath);
    } catch {
      // ignore disk errors
    }
  }

  get(profileId: string, providerId: string): CachedProviderModels | null {
    return this.entries[this.key(profileId, providerId)] ?? null;
  }

  set(
    profileId: string,
    providerId: string,
    data: { models: ModelOption[]; efforts: EffortOption[]; defaultModelId?: string | null },
  ): CachedProviderModels {
    const entry: CachedProviderModels = {
      models: data.models,
      efforts: data.efforts,
      defaultModelId: data.defaultModelId ?? null,
      updatedAt: Date.now(),
    };
    this.entries[this.key(profileId, providerId)] = entry;
    this.save();
    return entry;
  }
}
