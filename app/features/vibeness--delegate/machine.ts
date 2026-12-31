import { readFileSync } from 'node:fs';
import os from 'node:os';
import { findProgram } from '@vibeness/sdk/internal';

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
