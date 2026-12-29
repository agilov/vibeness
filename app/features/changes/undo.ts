import { accessSync, chmodSync, constants, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { git } from './git.ts';
import type { Changed, Version } from './types.ts';

type Now = { is: 'file'; bytes: Buffer; mode: number } | { is: 'folder' | 'link' | 'nothing' };

function look(at: string): Now {
  let stat;
  try {
    stat = lstatSync(at);
  } catch {
    return { is: 'nothing' };
  }
  if (stat.isFile()) return { is: 'file', bytes: readFileSync(at), mode: stat.mode & 0o777 };
  return { is: stat.isDirectory() ? 'folder' : 'link' };
}
const isSame = (a: Now, b: Now) => a.is === b.is && (a.is !== 'file' || b.is !== 'file' || (a.mode === b.mode && a.bytes.equals(b.bytes)));

/** Whether something on the way is a link: then a file of that name is somewhere else. */
const leadsAway = (folder: string, file: string) => file.split('/').slice(0, -1).some((_, i, parts) => look(path.join(folder, ...parts.slice(0, i + 1))).is === 'link');

const isRun = (mode: number) => (mode & 0o100) !== 0;
/** Who may read it stays as it is. */
const withRun = (mode: number, run: boolean) => (run ? mode | ((mode & 0o444) >> 2) : mode & ~0o111);

interface Step {
  file: Changed;
  at: string;
  now: Now;
  to: { bytes: Buffer; mode: number } | null;
}

/**
 * Takes files back to how they were before the answer, or on to how they were after it (`isRedo`). What somebody has changed in them
 * since stays. If one of them cannot be done, nothing is touched at all, and the reason is said.
 */
export async function change(folder: string, files: Changed[], isRedo: boolean, bytesOf: (blob: string) => Buffer): Promise<void> {
  const steps: Step[] = [];
  const problems = new Map<string, string[]>();
  const not = (why: string, file: string) => problems.set(why, [...(problems.get(why) ?? []), file]);
  const say = () => {
    if (problems.size > 0) throw new Error(`Nothing was changed. ${[...problems].map(([why, names]) => `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}: ${why}.`).join(' ')}`);
  };

  const temp = mkdtempSync(path.join(tmpdir(), 'vibeness-undo-'));
  try {
    for (const file of files) {
      const at = path.join(folder, file.path);
      const [old, next] = isRedo ? [file.before, file.after] : [file.after, file.before];
      const now = look(at);
      if (file.stays || now.is === 'link' || leadsAway(folder, file.path)) not('it is a link, or too large to be kept', file.path);
      else if (next === null) {
        // What is in a folder of that name is not ours.
        if (now.is !== 'file') continue;
        if (!old || !now.bytes.equals(bytesOf(old.blob))) not('it was changed since', file.path);
        else steps.push({ file, at, now, to: null });
      } else {
        const wanted = await contentFor(temp, now, old, next, bytesOf);
        if (wanted === null) not(now.is === 'nothing' ? 'it was deleted since' : 'it was changed in the same places since', file.path);
        else if (wanted !== 'there') steps.push({ file, at, now, to: wanted === 'mode' ? { bytes: (now as Now & { is: 'file' }).bytes, mode: modeFor(now, old, next, file) } : { bytes: wanted, mode: modeFor(now, old, next, file) } });
      }
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }

  const goes = new Set(steps.filter((s) => s.to === null).map((s) => s.at));
  for (const { at, now, to, file } of steps) {
    if (now.is === 'folder' && !goesAway(at, goes)) not('there is a folder of this name now', file.path);
    if (now.is === 'file' && !isWritable(to === null ? path.dirname(at) : at)) not('it cannot be written', file.path);
  }
  say();

  // From here on nobody else has a turn, until all is done: an editor may have saved while git was asked.
  for (const { at, now, file } of steps) if (!isSame(look(at), now)) not('it was saved in this very moment, try again', file.path);
  say();
  const back: Array<() => void> = [];
  try {
    // What goes makes room for what comes: a file can have become a folder.
    for (const step of [...steps].sort((a, b) => Number(a.to !== null) - Number(b.to !== null))) perform(step, back);
  } catch (error) {
    const left: string[] = [];
    for (const undo of back.reverse()) {
      try {
        undo();
      } catch (e) {
        left.push(e instanceof Error ? e.message : String(e));
      }
    }
    const why = error instanceof Error ? error.message : String(error);
    throw new Error(left.length === 0 ? `Nothing was changed: ${why}` : `It has stopped in the middle: ${why}. And what was done could not be taken back: ${left.join(' ')}`);
  }
}

function perform({ at, now, to }: Step, back: Array<() => void>): void {
  const restore = () => {
    if (now.is !== 'file') return;
    writeFileSync(at, now.bytes);
    chmodSync(at, now.mode);
  };
  if (to === null) {
    rmSync(at);
    back.push(restore);
    return;
  }
  if (now.is === 'folder') {
    for (const folder of foldersIn(at)) {
      rmdirSync(folder);
      back.push(() => void mkdirSync(folder, { recursive: true }));
    }
  }
  if (now.is !== 'file') {
    const made = mkdirSync(path.dirname(at), { recursive: true });
    if (made) back.push(() => rmSync(made, { recursive: true, force: true }));
    back.push(() => rmSync(at, { force: true }));
    // As every new file, or for the user alone.
    writeFileSync(at, to.bytes, { flag: 'wx', mode: to.mode });
    return;
  }
  // Before it is written: it may end in the middle, such as when the disk is full.
  back.push(restore);
  if (!now.bytes.equals(to.bytes)) writeFileSync(at, to.bytes);
  if (now.mode !== to.mode) chmodSync(at, to.mode);
}

/** `there`: it is as it should be. `mode`: only whether it can be run. Null: what was changed since is in the way. */
async function contentFor(temp: string, now: Now, old: Version | null, next: Version, bytesOf: (blob: string) => Buffer): Promise<Buffer | 'there' | 'mode' | null> {
  const wanted = bytesOf(next.blob);
  if (now.is !== 'file') return old === null || now.is === 'folder' ? wanted : null;
  const before = old && bytesOf(old.blob);
  // Changed since by somebody, that is theirs.
  const isOther = old !== null && old.mode !== next.mode && isRun(now.mode) !== (next.mode === '100755');
  if (now.bytes.equals(wanted)) return isOther ? 'mode' : 'there';
  if (!before) return null;
  if (now.bytes.equals(before)) return wanted;
  const names = ['now', 'old', 'next'].map((n) => path.join(temp, n)) as [string, string, string];
  [now.bytes, before, wanted].forEach((bytes, i) => writeFileSync(names[i]!, bytes));
  // Fails with the number of conflicts, and for binary files.
  return git(temp, ['merge-file', '-p', ...names]).catch(() => null);
}

function modeFor(now: Now, old: Version | null, next: Version, file: Changed): number {
  const run = next.mode === '100755';
  if (now.is !== 'file') return withRun(file.private ? 0o600 : 0o666, run);
  return old && old.mode !== next.mode ? withRun(now.mode, run) : now.mode;
}

/** Everything in it is to go. */
const goesAway = (folder: string, goes: Set<string>): boolean => readdirSync(folder, { withFileTypes: true }).every((e) => (e.isDirectory() ? goesAway(path.join(folder, e.name), goes) : goes.has(path.join(folder, e.name))));
/** The innermost first. */
const foldersIn = (folder: string): string[] => [...readdirSync(folder, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? foldersIn(path.join(folder, e.name)) : [])), folder];

function isWritable(at: string): boolean {
  try {
    accessSync(at, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
