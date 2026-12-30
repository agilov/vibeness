import { createHash } from 'node:crypto';
import { accessSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { git, lines, list, text, type GitOptions } from './git.ts';
import type { Changed, Version } from './types.ts';

/** Kept twice for every answer that changes it, so there is an end. */
const MOST_BYTES = 20 << 20;
const MOST_TOGETHER = 100 << 20;
/** An answer that has changed more has installed or built something. */
const MOST_FILES = 5_000;
const NONE = /^0+$/;
/** Files as they are on the disk, whatever the project says. So nothing of it is run, no line ends are changed, and what git-lfs has is no pointer. */
const AS_THEY_ARE = '* -text !eol !crlf !filter !ident !working-tree-encoding\n';

/** What the files of a folder are at a moment. */
export interface Snapshot {
  root: string;
  tree: string;
  /** Not in the tree, because they are large or cannot be read. The text changes with the file. */
  apart: Record<string, string>;
  /** Only the user can read them. */
  private: string[];
  /** Git has begun to ignore them, so they are nobody's business any more: not that they are gone, and not what is in them. */
  ignored?: string[];
}
export interface Place {
  /** Of the repository. */
  root: string;
  /** From there to the folder of the chat, with a slash at the end; or nothing. */
  inside: string;
}

/** Null outside of a repository: there is nothing to take back. */
export async function placeOf(folder: string): Promise<Place | null> {
  try {
    const root = (await text(folder, ['rev-parse', '--show-toplevel'])).trimEnd();
    const inside = path.relative(root, realpathSync(folder)).split(path.sep).join('/');
    return inside.startsWith('..') ? null : { root, inside: inside && `${inside}/` };
  } catch {
    return null;
  }
}

/**
 * Git looks at the files of a repository of the user, and keeps what it finds in one of ours: with an index and objects of its own,
 * and without the settings of theirs, which may have come with a copy of the folder and could run a program. Theirs is only read.
 */
export class Shadow {
  private readonly dir: string;
  private queue: Promise<unknown> = Promise.resolve();
  /** Settings of theirs that hold for us, and where theirs are. They are asked for once. */
  private known: string[] | null = null;
  private exclude = '';

  /** `folder`: where all of them are. `hidden`: what of Vibeness itself may lie in the repository. */
  constructor(folder: string, private readonly root: string, private readonly hidden: string) {
    this.dir = path.join(folder, createHash('sha256').update(root).digest('hex').slice(0, 24));
  }

  /** One at a time: they share an index. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work);
    this.queue = next.catch(() => {});
    return next;
  }

  private ours = (args: string[], options: GitOptions = {}) => git(this.root, args, { ...options, config: [...(this.known ?? []), ...(options.config ?? [])], env: { GIT_DIR: this.dir, GIT_WORK_TREE: this.root } });
  private said = async (args: string[], options?: GitOptions) => (await this.ours(args, options)).toString();

  /** What of their settings says how this disk works, and which files are nobody's business. */
  private async prepare(left: () => number): Promise<void> {
    // Whoever was stopped has left it. We are the only one.
    rmSync(path.join(this.dir, 'index.lock'), { force: true });
    if (this.known && existsSync(path.join(this.dir, 'ready'))) return this.hide();
    const at = (await text(this.root, ['rev-parse', '--git-path', 'index', '--git-path', 'objects', '--git-path', 'info/exclude', '--show-object-format'], { timeout: left() })).trimEnd().split('\n');
    const [index, objects, exclude] = at.slice(0, 3).map((p) => path.resolve(this.root, p)) as [string, string, string];
    const settings = (await text(this.root, ['config', '-z', '--get-regexp', '^core\\.(filemode|ignorecase|precomposeunicode|symlinks|excludesfile)$'], { timeout: left(), codes: [0, 1] })).split('\0').filter(Boolean);
    this.known = settings.map((s) => s.replace('\n', '='));
    const isNew = !existsSync(path.join(this.dir, 'ready'));
    if (isNew) {
      rmSync(this.dir, { recursive: true, force: true });
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      await this.ours(['init', '-q', '--template=', `--object-format=${at[3]}`], { timeout: left() });
      mkdirSync(path.join(this.dir, 'info'), { recursive: true });
      writeFileSync(path.join(this.dir, 'info/attributes'), AS_THEY_ARE);
      writeFileSync(path.join(this.dir, 'root'), this.root);
    }
    mkdirSync(path.join(this.dir, 'objects/info'), { recursive: true });
    writeFileSync(path.join(this.dir, 'objects/info/alternates'), `${objects}\n`);
    this.exclude = exclude;
    this.hide();
    if (!isNew) return;
    await this.begin(index, left);
    writeFileSync(path.join(this.dir, 'ready'), '');
  }

  private hide(): void {
    const mine = path.relative(this.root, this.hidden).split(path.sep).join('/');
    writeFileSync(path.join(this.dir, 'info/exclude'), `${existsSync(this.exclude) ? readFileSync(this.exclude, 'utf8') : ''}\n${mine && !mine.startsWith('..') ? `/${mine}/\n` : ''}`);
  }

  /** With their index, git need not read files that are as they were. What it has in another form than the disk is read all the same. */
  private async begin(index: string, left: () => number): Promise<void> {
    const own = path.join(this.dir, 'index');
    if (!existsSync(index)) return;
    try {
      copyFileSync(index, own);
      const entries = list(await this.said(['ls-files', '-s', '-z'], { timeout: left() })).map((e) => /^(\d+) \w+ (\d)\t([\s\S]*)$/.exec(e)!);
      // Links to other repositories, and what is being merged.
      const drop = new Set(entries.filter(([, mode, stage]) => mode === '160000' || stage !== '0').map(([, , , name]) => name!));
      const autocrlf = /^(true|input|1|yes|on)$/i.test((await text(this.root, ['config', '--get', 'core.autocrlf'], { timeout: left(), codes: [0, 1] })).trim());
      const said = (await text(this.root, ['check-attr', '-z', '--stdin', 'text', 'eol', 'crlf', 'filter', 'ident', 'working-tree-encoding'], { input: lines(entries.map(([, , , name]) => name!)), timeout: left() })).split('\0');
      const isText = new Map<string, boolean>();
      for (let i = 0; i + 2 < said.length; i += 3) {
        const [name, attribute, value] = [said[i]!, said[i + 1]!, said[i + 2]!];
        if (attribute === 'text' && value === 'unset') isText.set(name, false);
        else if (value !== 'unspecified' && value !== 'unset') drop.add(name);
      }
      if (autocrlf) for (const [, , , name] of entries) if (isText.get(name!) !== false) drop.add(name!);
      if (drop.size > 0) await this.ours(['update-index', '--force-remove', '-z', '--stdin'], { input: lines([...drop]), timeout: left() });
    } catch (error) {
      if (left() <= 0) throw error;
      // Of a kind that cannot be read elsewhere. Then all files are read once.
      rmSync(own, { force: true });
    }
  }

  /** Fails when it takes longer than `most` ms, as in a very large repository. */
  look(inside: string, most: number): Promise<Snapshot> {
    return this.inTurn(() => this.lookNow(inside, most).catch((error) => {
      // Git was stopped in the middle of a file.
      const objects = path.join(this.dir, 'objects');
      for (const at of existsSync(objects) ? readdirSync(objects, { recursive: true, encoding: 'utf8' }) : []) if (path.basename(at).startsWith('tmp_obj_')) rmSync(path.join(objects, at), { force: true });
      throw error;
    }));
  }

  private async lookNow(inside: string, most: number): Promise<Snapshot> {
    const end = Date.now() + most;
    const left = () => end - Date.now();
    await this.prepare(left);
    const ignored = await this.leaveIgnored(left);
    const where = inside ? ['--', inside] : [];
    const [touched, found] = await Promise.all([
      this.said(['diff-files', '-z', '--name-only', '--ignore-submodules=all', ...where], { timeout: left() }),
      this.said(['ls-files', '-z', '-o', '--exclude-standard', ...where], { timeout: left() }),
    ]);
    const apart: Record<string, string> = {};
    const file = path.join(this.dir, 'private.json');
    const secret = new Set<string>(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : []);
    const small: string[] = [];
    // One with a slash at its end is another repository.
    for (const name of new Set([...list(touched), ...list(found)].filter((n) => !n.endsWith('/')))) {
      const at = path.join(this.root, name);
      const stat = lstatSync(at, { throwIfNoEntry: false });
      if (stat?.isFile() && (stat.size > MOST_BYTES || !isReadable(at))) {
        apart[name] = `${stat.size} ${stat.mtimeMs} ${stat.ino}`;
        continue;
      }
      if (stat?.isFile() && (stat.mode & 0o077) === 0) secret.add(name);
      else secret.delete(name);
      small.push(name);
    }
    if (small.length > 0) await this.ours(['update-index', '-z', '--add', '--remove', '--replace', '--stdin'], { input: lines(small), timeout: left() });
    writeFileSync(file, JSON.stringify([...secret]));
    const back = new Set(small);
    const away = ignored.filter((name) => !back.has(name));
    if (away.length < ignored.length) this.keepIgnored(away);
    return { root: this.root, tree: (await this.said(['write-tree', '--missing-ok'], { timeout: left() })).trim(), apart, private: [...secret], ignored: away };
  }

  /**
   * A file that we know from before and that is ignored now, such as an `.env` that has just got a secret, would be looked at for
   * ever: what is in an index is never ignored. What the user has in git stays, as git goes on with it, too.
   */
  private async leaveIgnored(left: () => number): Promise<string[]> {
    const kept = path.join(this.dir, 'ignored.json');
    const known: string[] = existsSync(kept) ? JSON.parse(readFileSync(kept, 'utf8')) : [];
    const matched = list(await this.said(['ls-files', '-z', '-c', '-i', '--exclude-standard'], { timeout: left() }));
    if (matched.length === 0) return known;
    const theirs = new Set(list(await text(this.root, ['ls-files', '-z', '-c', '-i', '--exclude-standard'], { timeout: left() })));
    const drop = matched.filter((name) => !theirs.has(name));
    if (drop.length === 0) return known;
    const all = [...new Set([...known, ...drop])];
    // First: a look that is stopped in between must not tell of them as removed.
    this.keepIgnored(all);
    await this.ours(['update-index', '--force-remove', '-z', '--stdin'], { input: lines(drop), timeout: left() });
    return all;
  }
  private keepIgnored(names: string[]): void {
    writeFileSync(path.join(this.dir, 'ignored.json'), JSON.stringify(names));
  }

  /** What is another one in the folder, and the bytes of both, each once. */
  compare(before: Snapshot, after: Snapshot, inside: string, keep: (blob: string, bytes: Buffer) => void): Promise<Changed[]> {
    return this.inTurn(async () => {
      const where = [before.tree, after.tree, ...(inside ? ['--', inside] : [])];
      const [raw, stat] = (await Promise.all([['--raw', '--no-abbrev'], ['--numstat', '--no-ext-diff', '--no-textconv']].map((how) => (before.tree === after.tree ? '' : this.said(['diff-tree', '-r', '-z', ...how, ...where]))))) as [string, string];
      const counts = new Map(list(stat).map((entry) => {
        const [added, removed, ...name] = entry.split('\t');
        return [name.join('\t'), { added: Number(added) || 0, removed: Number(removed) || 0, binary: added === '-' }] as const;
      }));
      const parts = list(raw);
      const secret = new Set(before.private);
      const ignored = new Set([...(before.ignored ?? []), ...(after.ignored ?? [])]);
      const files: Changed[] = [];
      for (let i = 0; i + 1 < parts.length; i += 2) {
        const [, was, is, old, now] = /^:(\d+) (\d+) (\w+) (\w+) /.exec(parts[i]!)!;
        const name = parts[i + 1]!;
        if (ignored.has(name)) continue;
        const isLink = [was, is].some((mode) => mode === '120000' || mode === '160000');
        const version = (mode: string, blob: string): Version | null => (NONE.test(blob) || isLink ? null : { mode: mode === '100755' ? mode : '100644', blob });
        files.push({ path: name, before: version(was!, old!), after: version(is!, now!), ...(counts.get(name) ?? { added: 0, removed: 0, binary: false }), named: false, ...(isLink && { stays: 'link' }), ...(secret.has(name) && { private: true }) });
      }
      // It may have been small before, or be small now. What is known of the other half is of no use then.
      const large = [...new Set([...Object.keys(before.apart), ...Object.keys(after.apart)])].filter((name) => name.startsWith(inside) && !ignored.has(name));
      for (const name of large) {
        const at = files.findIndex((f) => f.path === name);
        if (at === -1 && before.apart[name] === after.apart[name]) continue;
        files.splice(at === -1 ? files.length : at, at === -1 ? 0 : 1, { path: name, before: null, after: null, added: 0, removed: 0, binary: true, named: false, stays: 'large' });
      }
      if (files.length > MOST_FILES) return [];
      await this.export(files, keep);
      return files.map((f) => ({ ...f, path: f.path.slice(inside.length) }));
    });
  }

  private async export(files: Changed[], keep: (blob: string, bytes: Buffer) => void): Promise<void> {
    const blobs = (f: Changed) => [f.before, f.after].flatMap((v) => v?.blob ?? []);
    const all = [...new Set(files.flatMap(blobs))];
    if (all.length === 0) return;
    const sizes = new Map((await this.said(['cat-file', '--batch-check=%(objectname) %(objectsize)'], { input: `${all.join('\n')}\n` })).split('\n').filter(Boolean).map((l) => l.split(' ') as [string, string]));
    const wanted = new Set<string>();
    let sum = 0;
    for (const file of files) {
      const own = blobs(file).filter((blob) => !wanted.has(blob));
      const bytes = own.map((blob) => Number(sizes.get(blob)));
      // Or it is not there: a repository may have been fetched without everything.
      if (bytes.some((n) => !(n <= MOST_BYTES)) || sum + bytes.reduce((a, b) => a + b, 0) > MOST_TOGETHER) {
        Object.assign(file, { before: null, after: null, stays: 'large' });
        continue;
      }
      for (const blob of own) wanted.add(blob);
      sum += bytes.reduce((a, b) => a + b, 0);
    }
    if (wanted.size === 0) return;
    const out = await this.ours(['cat-file', '--batch'], { input: `${[...wanted].join('\n')}\n` });
    for (let at = 0; at < out.length; ) {
      const end = out.indexOf(10, at);
      const [blob, , size] = out.subarray(at, end).toString().split(' ');
      keep(blob!, out.subarray(end + 1, end + 1 + Number(size)));
      at = end + 1 + Number(size) + 1;
    }
  }

  /** Forgets what no answer needs that is still being written. */
  tidy(): Promise<void> {
    return this.inTurn(async () => {
      if (existsSync(path.join(this.dir, 'ready'))) await this.ours(['prune', '--expire=now']);
    });
  }
}

function isReadable(file: string): boolean {
  try {
    accessSync(file, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}
