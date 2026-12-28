/**
 * A release as one file, and as a folder that was made of such a file. Whoever has the public key can tell that nobody
 * has changed it, wherever it came from: an update server, or the desktop of the owner.
 *
 *   {"format":1,"manifest":"…","signature":"…"}\n   and then all files after each other, in the order of the manifest, gzipped
 *
 * Nothing behind the first line is looked at before its signature is right.
 */
import { createHash, createPrivateKey, createPublicKey, randomUUID, sign, verify } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { PROTOCOL } from './messages.ts';

/** What `release.json` in a release says about it. */
export interface About {
  version: string;
  /** Between program and core. */
  protocol: number;
  /** The oldest Bun it runs with. The program brings it, so an older one has to be replaced as a whole. */
  bun?: string;
}

export interface Manifest extends About {
  /** What is new, in Markdown. */
  notes?: string;
  /** Where the application is to be had, for whoever needs a newer one. */
  link?: string;
  files: Array<{ path: string; size: number; hash: string }>;
}

interface Head {
  format: 1;
  /** As text, because its very bytes are signed. */
  manifest: string;
  /** Empty when nobody has signed it. */
  signature: string;
}

export interface Trust {
  /** The public key, as `publicOf` gives it. Empty: nobody is trusted. */
  key: string;
  /** For development: also what nobody has signed. What a stranger has signed is refused all the same. */
  unsigned?: boolean;
}

/** In a folder: the first line of its file. */
const HEAD = 'signed.json';
/** Before what is signed, so that a signature made for something else is worth nothing here. */
const PURPOSE = 'vibeness release 1\n';
const MOST_BYTES = 500_000_000;

const hashOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

// ── Versions ──

const partsOf = (version: string) => {
  const [, numbers, before] = /^(\d+(?:\.\d+){0,2})(?:-([\w.-]+))?(?:\+.*)?$/.exec(version) ?? [];
  return numbers ? { numbers: [...numbers.split('.'), '0', '0'].slice(0, 3), before: before?.split('.') ?? null } : null;
};

function inOrder(a: string[], b: string[]): number {
  for (const [i, x] of a.entries()) {
    const y = b[i];
    if (y === undefined) return 1;
    const [n, m] = [x, y].map((part) => /^\d+$/.test(part));
    const order = n && m ? Number(x) - Number(y) : n !== m ? (n ? -1 : 1) : x < y ? -1 : x > y ? 1 : 0;
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

/** By the rules of semver. What is no version, such as `dev-3`, is neither newer nor older. */
export function isNewer(version: string, than: string): boolean {
  const [a, b] = [partsOf(version), partsOf(than)];
  if (!a || !b) return false;
  const order = inOrder(a.numbers, b.numbers);
  if (order !== 0) return order > 0;
  if (!a.before || !b.before) return !a.before && b.before !== null;
  return inOrder(a.before, b.before) > 0;
}

/** Why this program cannot run it, or null. */
export function unfit({ version, protocol, bun }: About): string | null {
  if (!(protocol <= PROTOCOL)) return `Version ${version} needs a newer program`;
  if (bun && typeof Bun !== 'undefined' && isNewer(bun, Bun.version)) return `Version ${version} needs a newer program, with Bun ${bun}`;
  return null;
}

// ── Keys ──

/** The public half of a private key (PEM), in the form that a program has built in. */
export const publicOf = (key: string): string => createPublicKey(createPrivateKey(key)).export({ type: 'spki', format: 'der' }).toString('base64');

function isSigned({ manifest, signature }: Head, key: string): boolean {
  if (!key || !signature) return false;
  try {
    return verify(null, Buffer.from(PURPOSE + manifest), createPublicKey({ key: Buffer.from(key, 'base64'), type: 'spki', format: 'der' }), Buffer.from(signature, 'base64'));
  } catch {
    return false;
  }
}

// ── The first line ──

const isPath = (at: unknown): at is string => typeof at === 'string' && /^[\w@.+-]+(\/[\w@.+-]+)*$/.test(at) && at.split('/').every((part) => !/^\.+$/.test(part)) && at !== HEAD;

/** What a release says about itself, if it may be believed. */
export function readHead(text: string, trust: Trust): Manifest {
  let head: Head;
  try {
    head = JSON.parse(text) as Head;
  } catch {
    throw new Error('This is not a release of Vibeness');
  }
  if (typeof head?.manifest !== 'string' || typeof head.signature !== 'string') throw new Error('This is not a release of Vibeness');
  if (!(head.signature === '' && trust.unsigned) && !isSigned(head, trust.key)) throw new Error(head.signature ? 'The release was not signed by Vibeness, or was changed afterwards' : 'The release is not signed');
  if (head.format !== 1) throw new Error('The release needs a newer program');
  const manifest = JSON.parse(head.manifest) as Manifest;
  const { version, files } = manifest;
  if (typeof version !== 'string' || !/^\w[\w.+-]*$/.test(version)) throw new Error('The release has no usable version');
  if (!Array.isArray(files)) throw new Error('The release has no files');
  for (const { path: at, size } of files) {
    if (!isPath(at)) throw new Error(`The release has a file at a place where none may be: ${at}`);
    if (!Number.isSafeInteger(size) || size < 0) throw new Error(`The release does not know the size of ${at}`);
  }
  if (sizeOf(manifest) > MOST_BYTES) throw new Error('The release is too large');
  return manifest;
}

/** Of all files, unpacked. */
export const sizeOf = ({ files }: Manifest): number => files.reduce((sum, { size }) => sum + size, 0);

// ── Folders ──

export const aboutOf = (folder: string): About => JSON.parse(readFileSync(path.join(folder, 'release.json'), 'utf8')) as About;

function filesIn(folder: string, at = ''): string[] {
  return readdirSync(path.join(folder, at)).flatMap((name) => {
    const file = at ? `${at}/${name}` : name;
    // The Finder leaves these behind when somebody looks.
    if (file === HEAD || name === '.DS_Store') return [];
    const found = lstatSync(path.join(folder, file));
    if (found.isDirectory()) return filesIn(folder, file);
    if (!found.isFile()) throw new Error(`${file} is not a file`);
    return [file];
  });
}

/** What was signed about a folder, without a look at its files. Null for one that was only built. */
export function sealedOf(folder: string): Manifest | null {
  try {
    return JSON.parse((JSON.parse(readFileSync(path.join(folder, HEAD), 'utf8')) as Head).manifest) as Manifest;
  } catch {
    return null;
  }
}

/** The first line for a folder that `scripts/release.ts` has built. Without a key, nobody has signed it. */
function describe(folder: string, key: string | null, { notes, link }: Pick<Manifest, 'notes' | 'link'> = {}): string {
  const files = filesIn(folder).sort().map((at) => {
    const bytes = readFileSync(path.join(folder, at));
    if (!isPath(at)) throw new Error(`A release cannot have a file with this name: ${at}`);
    return { path: at, size: bytes.length, hash: hashOf(bytes) };
  });
  const manifest = JSON.stringify({ ...aboutOf(folder), notes, link, files } satisfies Manifest);
  const signature = key === null ? '' : sign(null, Buffer.from(PURPOSE + manifest), createPrivateKey(key)).toString('base64');
  return JSON.stringify({ format: 1, manifest, signature } satisfies Head);
}

/** Makes a folder a release for others. */
export function seal(folder: string, key: string | null, about?: Pick<Manifest, 'notes' | 'link'>): string {
  const head = describe(folder, key, about);
  writeFileSync(path.join(folder, HEAD), head);
  return head;
}

/** To hand on what is in a folder: as it was signed, or, if it never was, without a signature. */
export const headOf = (folder: string): string => (existsSync(path.join(folder, HEAD)) ? readFileSync(path.join(folder, HEAD), 'utf8') : describe(folder, null));
export const sealedFiles = (folder: string, head: string): Buffer => Buffer.concat((JSON.parse((JSON.parse(head) as Head).manifest) as Manifest).files.map((f) => readFileSync(path.join(folder, f.path))));

/** A folder in which every file is as it was signed, and no other. */
export function checkFolder(folder: string, trust: Trust): About {
  if (!existsSync(path.join(folder, HEAD))) {
    if (trust.unsigned) return aboutOf(folder);
    throw new Error('The release is not signed');
  }
  const manifest = readHead(readFileSync(path.join(folder, HEAD), 'utf8'), trust);
  const there = new Set(filesIn(folder));
  for (const { path: at, hash } of manifest.files) if (!there.delete(at) || hashOf(readFileSync(path.join(folder, at))) !== hash) throw new Error(`${at} of the release is damaged`);
  if (there.size > 0) throw new Error(`${[...there][0]} does not belong to the release`);
  return manifest;
}

// ── The file ──

/** Of a sealed folder, also of one that was installed: whoever has a release can hand it on. */
export function pack(folder: string): Buffer {
  const head = readFileSync(path.join(folder, HEAD), 'utf8');
  return Buffer.concat([Buffer.from(`${head}\n`), gzipSync(sealedFiles(folder, head), { level: 9 })]);
}

function unpack(file: Buffer, trust: Trust): { head: string; manifest: Manifest; files: Map<string, Buffer> } {
  const end = file.indexOf('\n');
  if (end === -1) throw new Error('This is not a release of Vibeness');
  const head = file.subarray(0, end).toString('utf8');
  const manifest = readHead(head, trust);
  const size = sizeOf(manifest);
  let all: Buffer;
  try {
    all = gunzipSync(file.subarray(end + 1), { maxOutputLength: size + 1 });
  } catch {
    throw new Error('The release is damaged');
  }
  if (all.length !== size) throw new Error('The release is damaged');
  const files = new Map<string, Buffer>();
  let at = 0;
  for (const f of manifest.files) {
    const bytes = all.subarray(at, (at += f.size));
    if (hashOf(bytes) !== f.hash) throw new Error(`${f.path} of the release is damaged`);
    files.set(f.path, bytes);
  }
  return { head, manifest, files };
}

const releasesIn = (home: string) => path.join(home, 'releases');
export const folderOf = (home: string, version: string): string => path.join(releasesIn(home), version);

/** Puts a release into its place in the home, whole or not at all. It has to be newer than `than` and fit this program. */
export function install(file: Buffer, home: string, trust: Trust, than: string | null): Manifest {
  const { head, manifest, files } = unpack(file, trust);
  const { version } = manifest;
  if (than !== null && !isNewer(version, than)) throw new Error(`Version ${version} is not newer than ${than}`);
  const reason = unfit(manifest);
  if (reason) throw new Error(reason);
  const folder = folderOf(home, version);
  const next = path.join(releasesIn(home), `.new-${randomUUID()}`);
  try {
    for (const [at, bytes] of [...files, [HEAD, head] as const]) {
      mkdirSync(path.dirname(path.join(next, at)), { recursive: true });
      writeFileSync(path.join(next, at), bytes);
    }
    rmSync(folder, { recursive: true, force: true });
    renameSync(next, folder);
  } finally {
    rmSync(next, { recursive: true, force: true });
  }
  return manifest;
}

/** Removes the releases that `keep` does not want, and what an installation has left that was cut off. */
export function clean(home: string, keep: (folder: string) => boolean): void {
  if (!existsSync(releasesIn(home))) return;
  for (const name of readdirSync(releasesIn(home))) {
    const folder = path.join(releasesIn(home), name);
    if (!keep(folder)) rmSync(folder, { recursive: true, force: true });
  }
}
