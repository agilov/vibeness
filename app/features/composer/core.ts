import { feature, type Client } from '@vibeness/sdk';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Nobody mentions what is in these. */
const SKIPPED = new Set(['node_modules', 'dist', 'build', 'out', 'target', 'coverage', 'vendor', '__pycache__', 'venv']);
const MOST_FILES = 5_000;

const git = (folder: string, ...args: string[]) =>
  new Promise<string | null>((resolve) => {
    // A repository may name a program to be run as its monitor.
    execFile('git', ['-C', folder, '-c', 'core.fsmonitor=false', ...args], { timeout: 3_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }, (error, out) => resolve(error ? null : out));
  });

function walk(root: string): string[] {
  const found: string[] = [];
  const look = (at: string) => {
    for (const entry of readdirSync(path.join(root, at), { withFileTypes: true })) {
      if (found.length >= MOST_FILES) return;
      if (entry.name.startsWith('.') || SKIPPED.has(entry.name)) continue;
      const name = at ? `${at}/${entry.name}` : entry.name;
      if (entry.isFile()) found.push(name);
      else if (entry.isDirectory()) {
        try {
          look(name);
        } catch {
          // Not for us.
        }
      }
    }
  };
  look('');
  return found;
}

export default feature((v) => {
  /** The panel on a page asks for its project, whatever it says. */
  const folderFor = (client: Client, asked: string): string => {
    const folder = client.kind === 'project' ? client.folder : asked;
    if (!path.isAbsolute(folder) || !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`There is no folder ${folder}`);
    return folder;
  };

  const known = new Map<string, { at: number; files: Promise<string[]> }>();
  /** What git knows of, and what it does not ignore; without git, what is there. Asked for with every letter, so it is kept for a moment. */
  const filesIn = (folder: string): Promise<string[]> => {
    const kept = known.get(folder);
    if (kept && Date.now() - kept.at < 5_000) return kept.files;
    const files = git(folder, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').then((out) => (out === null ? walk(folder) : [...new Set(out.split('\0').filter(Boolean))]));
    known.clear();
    known.set(folder, { at: Date.now(), files });
    return files;
  };

  v.action('files', async ({ folder, query }: { folder: string; query: string }, client) => {
    const wanted = query.toLowerCase();
    const all = await filesIn(folderFor(client, folder));
    const name = (file: string) => file.slice(file.lastIndexOf('/') + 1).toLowerCase();
    // The beginning of a name counts most, then any part of it, then the way there.
    const rank = (file: string) => (name(file).startsWith(wanted) ? 0 : name(file).includes(wanted) ? 1 : file.toLowerCase().includes(wanted) ? 2 : 3);
    return all.map((file) => ({ file, rank: rank(file) })).filter((f) => f.rank < 3).sort((a, b) => a.rank - b.rank || a.file.length - b.file.length).slice(0, 25).map((f) => f.file);
  });

  /** The branch, unless it is the usual one. The folder of a chat may be gone, such as the copy of a task that is closed. */
  v.action('branch', async ({ folder }: { folder: string }, client) => {
    if (client.kind === 'owner' && !existsSync(folder)) return { gone: true };
    const branch = (await git(folderFor(client, folder), 'symbolic-ref', '--short', '-q', 'HEAD'))?.trim();
    return branch && branch !== 'main' && branch !== 'master' ? branch : null;
  });

  v.action('there', ({ folder }: { folder: string }, client) => client.kind !== 'owner' || existsSync(folder));

  /** To choose where a chat works. Only the owner looks around on the disk. */
  v.action('folders', ({ at }: { at: string }, client) => {
    if (client.kind !== 'owner') throw new Error('Only in the window of the owner');
    const folder = folderFor(client, path.resolve(at.trim().replace(/^~(?=$|[\\/])/, os.homedir()) || os.homedir()));
    const parent = path.dirname(folder);
    return {
      folder,
      parent: parent === folder ? null : parent,
      folders: readdirSync(folder, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && !SKIPPED.has(e.name)).map((e) => e.name).sort((a, b) => a.localeCompare(b)).slice(0, 200),
    };
  });
});
