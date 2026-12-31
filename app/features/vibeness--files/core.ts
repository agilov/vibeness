import { execFile } from 'node:child_process';
import { isUtf8 } from 'node:buffer';
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { feature, type Client } from '@vibeness/sdk';
import { CHANGED, type Known, type Shown } from './types.ts';

/** Nobody reads more than that in a window. */
const MOST_TEXT = 1024 * 1024;
const MOST_PICTURE = 15 * 1024 * 1024;
const MOST_PDF = 40 * 1024 * 1024;
const MOST_ASKED = 200;
const PICTURES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', ico: 'image/x-icon' };

/** Each knows an address that opens a file at a line. `app`: how it is called among the applications of a Mac. */
const EDITORS = [
  { id: 'vscode', app: 'Visual Studio Code', command: 'code', address: 'vscode://file' },
  { id: 'cursor', app: 'Cursor', command: 'cursor', address: 'cursor://file' },
  { id: 'zed', app: 'Zed', command: 'zed', address: 'zed://file' },
];
const isMac = process.platform === 'darwin';
const isInstalled = ({ app, command }: (typeof EDITORS)[number]) =>
  isMac ? ['/Applications', path.join(os.homedir(), 'Applications')].some((at) => existsSync(path.join(at, `${app}.app`))) : (process.env.PATH ?? '').split(path.delimiter).some((at) => at !== '' && existsSync(path.join(at, command)));

const run = (command: string, args: string[]) =>
  new Promise<void>((resolve, reject) => execFile(command, args, { timeout: 10_000 }, (error) => (error ? reject(new Error('The system could not open it')) : resolve())));
const git = (folder: string) =>
  new Promise<string[]>((resolve) => {
    // A repository may name a program to be run as its monitor.
    execFile('git', ['-C', folder, '-c', 'core.fsmonitor=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { timeout: 3_000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }, (error, out) => resolve(error ? [] : out.split('\0').filter(Boolean)));
  });

export default feature((v) => {
  /** Whoever else is connected sees a folder and not the disk. */
  const owner = (client: Client) => {
    if (client.kind !== 'owner') throw new Error('Only in the window of the owner');
  };
  const wholeOf = (folder: string, file: string): string => {
    if (!path.isAbsolute(folder)) throw new Error('The folder of the chat has to be a whole path');
    return path.resolve(folder, file.replace(/^~(?=[\\/])/, os.homedir()));
  };
  const listed = new Map<string, { at: number; files: Promise<string[]> }>();
  const filesIn = (folder: string): Promise<string[]> => {
    const kept = listed.get(folder);
    if (kept && Date.now() - kept.at < 10_000) return kept.files;
    const files = git(folder);
    listed.clear();
    listed.set(folder, { at: Date.now(), files });
    return files;
  };

  /** Which of these words are files. An agent often names one without the way to it: that counts if there is only one of this name. */
  v.action('known', async ({ folder, names }: { folder: string; names: string[] }, client): Promise<Known> => {
    owner(client);
    const found: Known = {};
    for (const name of names.slice(0, MOST_ASKED)) {
      const [, file = '', line] = /^(.*?)(?::(\d+)(?:[:-]\d+)?)?$/s.exec(String(name).slice(0, 1_000)) ?? [];
      const at = line === undefined ? {} : { line: Number(line) };
      found[name] = null;
      if (!file.trim()) continue;
      const whole = wholeOf(folder, file);
      if (existsSync(whole)) {
        const own = path.relative(folder, whole);
        // The folder of the chat itself says nothing new.
        if (own !== '') found[name] = { path: own.startsWith('..') || path.isAbsolute(own) ? whole : own, ...at };
        continue;
      }
      if (path.isAbsolute(file) || !/\.\w+$/.test(file)) continue;
      const end = `/${file.replace(/^\.\//, '')}`;
      const same = (await filesIn(folder)).filter((f) => `/${f}`.endsWith(end));
      if (same.length === 1 && existsSync(wholeOf(folder, same[0]!))) found[name] = { path: same[0]!, ...at };
    }
    return found;
  });

  /** Null when it is as it was `at` that time. */
  v.action('read', ({ folder, file, at }: { folder: string; file: string; at?: number }, client): Shown | null => {
    owner(client);
    const whole = wholeOf(folder, file);
    const stat = statSync(whole, { throwIfNoEntry: false });
    if (!stat) throw new Error('This file is not there any more');
    if (at === stat.mtimeMs) return null;
    const known = { size: stat.size, at: stat.mtimeMs };
    if (stat.isDirectory()) return { ...known, kind: 'folder', names: readdirSync(whole, { withFileTypes: true }).map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).sort((a, b) => Number(b.endsWith('/')) - Number(a.endsWith('/')) || a.localeCompare(b)).slice(0, 1_000) };
    // Reading a device or a pipe may never end.
    if (!stat.isFile()) return { ...known, kind: 'other' };
    const type = PICTURES[path.extname(whole).slice(1).toLowerCase()];
    if (type) return stat.size > MOST_PICTURE ? { ...known, kind: 'other' } : { ...known, kind: 'picture', data: `data:${type};base64,${readFileSync(whole).toString('base64')}` };
    if (/\.pdf$/i.test(whole)) return stat.size > MOST_PDF ? { ...known, kind: 'other' } : { ...known, kind: 'pdf', data: readFileSync(whole).toString('base64') };
    const bytes = Buffer.alloc(Math.min(stat.size, MOST_TEXT));
    const handle = openSync(whole, 'r');
    let length = 0;
    try {
      for (let read = -1; length < bytes.length && read !== 0; length += read) read = readSync(handle, bytes, length, bytes.length - length, length);
    } finally {
      closeSync(handle);
    }
    const isCut = stat.size > length;
    let said = bytes.subarray(0, length);
    // The cut may go through a letter.
    if (isCut) said = said.subarray(0, said.lastIndexOf(10) + 1 || length);
    if (said.includes(0) || !isUtf8(said)) return { ...known, kind: 'other' };
    return { ...known, kind: 'text', text: said.toString('utf8'), isCut };
  });

  /** What the user has written in the window. `at`: the file as they have read it; null if it may have changed since. Says when it was written. */
  v.action('write', ({ folder, file, text, at }: { folder: string; file: string; text: string; at: number | null }, client): number => {
    owner(client);
    const whole = wholeOf(folder, file);
    const stat = statSync(whole, { throwIfNoEntry: false });
    if (!stat?.isFile()) throw new Error('This file is not there any more');
    if (stat.size > MOST_TEXT) throw new Error('This file is too large to be changed here');
    if (at !== null && at !== stat.mtimeMs) throw new Error(CHANGED);
    // The field of a page knows only one way to end a line.
    const isWindows = /\r\n/.test(readFileSync(whole, 'utf8'));
    writeFileSync(whole, isWindows ? String(text).replace(/\r?\n/g, '\r\n') : String(text));
    return statSync(whole).mtimeMs;
  });

  const present = (folder: string, file: string): string => {
    const whole = wholeOf(folder, file);
    if (!existsSync(whole)) throw new Error('This file is not there any more');
    return whole;
  };
  /** Only as a text: what an agent names may be a program, and must not be run by a click. */
  v.action('edit', async ({ folder, file, line }: { folder: string; file: string; line?: number }, client) => {
    owner(client);
    const whole = present(folder, file);
    const wanted = v.settings().get().editor ?? 'auto';
    const editor = EDITORS.find((e) => (wanted === 'auto' || wanted === e.id) && isInstalled(e));
    if (!editor && wanted !== 'auto' && wanted !== 'system') throw new Error('This editor is not installed. Choose another one under Settings, Features, Files');
    if (editor) return run(isMac ? 'open' : 'xdg-open', [`${editor.address}${encodeURI(whole.startsWith('/') ? whole : `/${whole}`).replace(/[?#]/g, encodeURIComponent)}${line ? `:${Number(line)}` : ''}`]);
    if (isMac) return run('open', statSync(whole).isDirectory() ? ['-R', whole] : ['-t', whole]);
    throw new Error('No editor was found. Choose one under Settings, Features, Files');
  });
  v.action('reveal', ({ folder, file }: { folder: string; file: string }, client) => {
    owner(client);
    const whole = present(folder, file);
    return isMac ? run('open', ['-R', whole]) : run('xdg-open', [path.dirname(whole)]);
  });
  v.action('whole', ({ folder, file }: { folder: string; file: string }, client) => {
    owner(client);
    return wholeOf(folder, file);
  });
});
