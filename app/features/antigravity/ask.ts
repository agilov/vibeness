import { askProgram, findProgram } from '@vibeness/sdk/internal';
import type { Group } from './usage.ts';

/** Null: an old version, or nobody is signed in with an account. */
export async function askUsage(): Promise<Group[] | null> {
  const agy = findProgram('agy');
  if (!agy) return null;
  try {
    const { groups } = JSON.parse((await askProgram(agy, ['usage', '--json'], { timeoutMs: 10_000 })).out).command.data as { groups: any[] };
    const all = groups.map(({ name, description, buckets }): Group => ({
      name: String(name),
      models: /:\s*(.+)$/.exec(String(description ?? ''))?.[1]?.split(',').map((m) => m.trim()).filter(Boolean) ?? [],
      buckets: (buckets as any[] ?? []).filter((b) => typeof b.remaining_fraction === 'number')
        .map((b) => ({ window: String(b.window), left: Math.round(b.remaining_fraction * 100), resetsAt: typeof b.reset_time === 'string' ? b.reset_time : null })),
    })).filter((g) => g.buckets.length > 0);
    return all.length > 0 ? all : null;
  } catch {
    return null;
  }
}
