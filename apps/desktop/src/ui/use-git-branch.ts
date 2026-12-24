import { useEffect, useState } from 'react';
import { hostApiFetch } from './api';

/** The branch of a folder, unless it is the usual one. Agents and terminals change it: asks again after them. */
export function useGitBranch(hostId: string, cwd: string, isRunning: boolean, messageCount: number): string | null {
  const [found, setFound] = useState<{ folder: string; branch: string | null } | null>(null);
  const folder = `${hostId}:${cwd}`;
  useEffect(() => {
    if (!cwd || isRunning) return;
    let stale = false;
    const ask = async () => {
      const res = await hostApiFetch(hostId, `/git/branch?cwd=${encodeURIComponent(cwd)}`).catch(() => null);
      const data = res?.ok ? ((await res.json()) as { branch: string | null }) : null;
      if (!stale) setFound({ folder, branch: data?.branch ?? null });
    };
    void ask();
    window.addEventListener('focus', ask);
    return () => {
      stale = true;
      window.removeEventListener('focus', ask);
    };
    // A short answer is over before anybody saw it running: hence the count.
  }, [hostId, cwd, folder, isRunning, messageCount]);
  // Never the branch of the folder before.
  const branch = found?.folder === folder ? found.branch : null;
  return branch === 'main' || branch === 'master' ? null : branch;
}
