import { readFileSync, statfsSync } from 'node:fs';
import os from 'node:os';
import { askProgram, findProgram } from '@vibeness/sdk/internal';

/** What an agent can do on a computer depends on these. */
const PROGRAMS = ['docker', 'podman', 'node', 'bun', 'deno', 'python3', 'go', 'cargo', 'gcc', 'clang', 'cmake', 'java', 'swift', 'xcodebuild', 'ffmpeg', 'psql'];

/** In a few words, such as “Ubuntu 24.04 LTS, x64, 8 cores, 16 GB”. */
export function machine(): { system: string; programs: string[] } {
  let name = { darwin: 'macOS', win32: 'Windows' }[process.platform as string] ?? 'Linux';
  if (name === 'Linux') {
    try {
      const said = /^PRETTY_NAME="?([^"\n]+)/m.exec(readFileSync('/etc/os-release', 'utf8'))?.[1];
      name = said ? (/linux/i.test(said) ? said : `Linux (${said})`) : name;
    } catch {
      // Then it is only that.
    }
  }
  return { system: `${name}, ${process.arch}, ${os.cpus().length} cores, ${Math.round(os.totalmem() / 1024 ** 3)} GB`, programs: PROGRAMS.filter((p) => findProgram(p) !== null) };
}

/** What computes beside the processor, such as “NVIDIA GeForce RTX 4090 with 24 GB”. Null if there is nothing that is known how to ask. */
export async function graphics(): Promise<string | null> {
  // The memory of these is that of the computer.
  if (process.platform === 'darwin') return process.arch === 'arm64' ? (os.cpus()[0]?.model ?? null) : null;
  const ask = findProgram('nvidia-smi');
  if (!ask) return null;
  const { code, out } = await askProgram(ask, ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { timeoutMs: 5_000 });
  return code === 0 ? graphicsIn(out) : null;
}
/** One line for each: “NVIDIA GeForce RTX 4090, 24564”. */
export function graphicsIn(said: string): string | null {
  const count = new Map<string, number>();
  for (const line of said.split('\n')) {
    const [, name, mb] = /^(.+?),\s*(\d+)\s*$/.exec(line) ?? [];
    if (!name) continue;
    const one = `${name.trim()} with ${Math.round(Number(mb) / 1024)} GB`;
    count.set(one, (count.get(one) ?? 0) + 1);
  }
  return [...count].map(([one, n]) => (n > 1 ? `${n} × ${one}` : one)).join(', ') || null;
}

/** Where files of the user are. */
export function room(): string | null {
  try {
    const { bavail, bsize } = statfsSync(os.homedir());
    return `${Math.round((bavail * bsize) / 1024 ** 3)} GB`;
  } catch {
    return null;
  }
}
