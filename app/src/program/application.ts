/**
 * The application around a release: the window and the program in it. It is one folder, `Vibeness.app`, and replaces itself as a whole.
 * The new one waits in the home until the program ends. Then the two change places in one step, so that there is an application at any moment.
 */
import { dlopen, FFIType, ptr } from 'bun:ffi';
import { createHash, randomUUID } from 'node:crypto';
import { accessSync, constants, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isNewer } from '../platform/versions.ts';
import type { Manifest } from './releases.ts';

/** The one that this program is in. */
export interface Application {
  /** What it was made of (`scripts/app.ts`). Two with the same do the same, whatever release they bring. */
  id: string;
  folder: string;
}

/** What waits. `needed`: its release does not run without it. */
interface Waiting {
  id: string;
  version: string;
  needed: boolean;
  /** Why it could not take the place. */
  error?: string;
}

/** Of a file for this kind of computer. */
export const HERE = `${process.platform}-${process.arch}`;

/** The application that a compiled program is in, if it may be replaced there. */
export function applicationAround(program: string, id: string | undefined): Application | undefined {
  const folder = path.resolve(program, '../../..');
  return id && process.platform === 'darwin' && folder.endsWith('.app') && path.basename(path.dirname(program)) === 'MacOS' ? { id, folder } : undefined;
}

/** Not for one that another user has put there, or that the system runs from a place of its own because a browser has brought it. */
function mayReplace({ folder }: Application): boolean {
  try {
    accessSync(folder, constants.W_OK);
    accessSync(path.dirname(folder), constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** The one of this release, if it is another than the one here and can take its place. */
export function newOne({ application }: Manifest, own: Application | undefined): { id: string; file: string; size: number; hash: string } | null {
  const file = application?.files[HERE];
  return own && application && file && application.id !== own.id && mayReplace(own) ? { id: application.id, ...file } : null;
}

/** Not waited for by standing still: the program looks after agents meanwhile. */
async function run(...command: string[]): Promise<{ code: number; out: string; err: string }> {
  const child = Bun.spawn(command, { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', timeout: 60_000 });
  const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { code, out: out.trim(), err: err.trim() };
}
const homeOf = (home: string) => path.join(home, 'application');
const nextIn = (home: string) => path.join(homeOf(home), 'next');
const noteIn = (home: string) => path.join(nextIn(home), 'ready.json');
const appIn = (folder: string) => path.join(folder, 'Vibeness.app');

export function waiting(home: string): Waiting | null {
  try {
    return JSON.parse(readFileSync(noteIn(home), 'utf8')) as Waiting;
  } catch {
    return null;
  }
}

/** Whole or not at all. `archive` is what `manifest`, which may be believed, says about it. */
export async function prepare(archive: Buffer, manifest: Manifest, own: Application | undefined, home: string, needed: boolean): Promise<void> {
  const offer = newOne(manifest, own);
  if (!offer) throw new Error('There is no other application for this computer');
  if (archive.length !== offer.size || createHash('sha256').update(archive).digest('hex') !== offer.hash) throw new Error('The application in the download is damaged');
  const system = manifest.application?.system;
  const here = system && (await run('sw_vers', '-productVersion')).out;
  if (system && here && isNewer(system, here)) throw new Error(`Version ${manifest.version} needs macOS ${system} or later. This is ${here}`);
  const next = path.join(homeOf(home), `.new-${randomUUID()}`);
  try {
    mkdirSync(next, { recursive: true });
    const file = path.join(next, 'archive');
    writeFileSync(file, archive);
    if ((await run('tar', '-xzf', file, '-C', next)).code !== 0) throw new Error('The application cannot be unpacked');
    rmSync(file);
    const app = appIn(next);
    if (readdirSync(next).join() !== path.basename(app) || (await run('codesign', '--verify', '--deep', '--strict', app)).code !== 0) throw new Error('The application in the download is damaged');
    // Nobody could go back once it has the place and does not start.
    const tried = await run(path.join(app, 'Contents/MacOS/vibeness'), '--application');
    if (tried.out !== offer.id) throw new Error(`The new application does not start on this computer: ${tried.err || tried.code}`);
    writeFileSync(path.join(next, 'ready.json'), JSON.stringify({ id: offer.id, version: manifest.version, needed } satisfies Waiting));
    rmSync(nextIn(home), { recursive: true, force: true });
    renameSync(next, nextIn(home));
  } finally {
    rmSync(next, { recursive: true, force: true });
  }
}

const RENAME_SWAP = 2;

/** Both have to be on the same disk. */
function swap(one: string, other: string): void {
  const { symbols, close } = dlopen('/usr/lib/libSystem.B.dylib', { renamex_np: { args: [FFIType.ptr, FFIType.ptr, FFIType.u32], returns: FFIType.i32 } });
  try {
    if (symbols.renamex_np(ptr(Buffer.from(`${one}\0`)), ptr(Buffer.from(`${other}\0`)), RENAME_SWAP) !== 0) throw new Error(`macOS does not let it take the place of ${other}`);
  } finally {
    close();
  }
}

/** The one that waits takes the place, and the one before lies where it has waited. Only when nothing needs files of it any more. */
export function replace(own: Application, home: string): void {
  const note = waiting(home);
  if (!note) throw new Error('No new application is here');
  const app = appIn(nextIn(home));
  // An application on another disk gets the new one beside it first.
  const beside = path.join(path.dirname(own.folder), `.${path.basename(own.folder)}-${randomUUID()}`);
  try {
    try {
      swap(app, own.folder);
    } catch {
      cpSync(app, beside, { recursive: true, verbatimSymlinks: true });
      swap(beside, own.folder);
    }
    rmSync(noteIn(home), { force: true });
  } catch (error) {
    const { code, message } = error as NodeJS.ErrnoException;
    const why = code === 'EACCES' || code === 'EPERM' ? `nothing may be changed in ${path.dirname(own.folder)}` : code === 'ENOSPC' ? 'the disk is full' : message;
    writeFileSync(noteIn(home), JSON.stringify({ ...note, error: why } satisfies Waiting));
    throw error;
  } finally {
    rmSync(beside, { recursive: true, force: true });
  }
}

/** At the start: the one before goes, and one that nobody needs any more. `version`: of the release in the application that runs. */
export function tidy(own: Application | undefined, home: string, version: string): void {
  if (!own || !existsSync(homeOf(home))) return;
  const note = waiting(home);
  if (!note || note.id === own.id || !isNewer(note.version, version)) return rmSync(homeOf(home), { recursive: true, force: true });
  for (const name of readdirSync(homeOf(home))) if (name !== 'next') rmSync(path.join(homeOf(home), name), { recursive: true, force: true });
}
