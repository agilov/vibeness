import { appendFileSync, chmodSync, existsSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { askProgram } from '@vibeness/sdk/internal';

/** `.env`, `.env.local`, `prod.env`, `.dev.vars`. No `.envrc`, which a shell runs. */
const NAMES = /^(\.env(\.[\w-]+)*|[\w-][\w.-]*\.env|\.dev\.vars(\.[\w-]+)*)$/;
const EXAMPLES = /\.(example|sample|template|dist)$/i;
const MOST_BYTES = 1_000_000;

export interface EnvFile {
  /** Where it really is. */
  at: string;
  /** In the folder of the chat. */
  file: string;
  isNew: boolean;
  /** Git would take it into the next commit. */
  isOpen: boolean;
}

/** Finds the file, or says why nothing is written there. Looked at again before writing: a link or a commit may have come in between. */
export async function look(folder: string, asked: string): Promise<EnvFile> {
  const root = realpathSync.native(folder);
  const wanted = path.resolve(root, asked);
  const parent = path.dirname(wanted);
  if (!statSync(parent, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`There is no folder ${parent}`);
  let at = path.join(realpathSync.native(parent), path.basename(wanted));
  const isThere = lstatSync(at, { throwIfNoEntry: false }) !== undefined;
  if (isThere) {
    if (!existsSync(at)) throw new Error(`${asked} is a link that leads nowhere`);
    // Also in the letters that the disk has: `Prod.env` may be the `prod.env` that git tracks.
    at = realpathSync.native(at);
    const stat = statSync(at);
    if (!stat.isFile() || stat.size > MOST_BYTES) throw new Error(`${asked} is not a file for variables`);
  }
  const file = path.relative(root, at);
  if (file.startsWith('..') || path.isAbsolute(file)) throw new Error(`${asked} is outside of the folder of this chat`);
  const base = path.basename(at);
  if (file.split(path.sep).includes('.git') || !NAMES.test(base) || EXAMPLES.test(base)) throw new Error('Secrets are only written into files such as .env, .env.local, prod.env or .dev.vars');
  return { at, file, isNew: !isThere, isOpen: await isOpenIn(at) };
}

async function isOpenIn(at: string): Promise<boolean> {
  // Nothing that the project has set for git runs.
  const git = (...args: string[]) => askProgram('git', ['-c', 'core.fsmonitor=false', ...args], { cwd: path.dirname(at), env: { LC_ALL: 'C', GIT_OPTIONAL_LOCKS: '0', GIT_DIR: null, GIT_WORK_TREE: null } });
  const inside = await git('rev-parse', '--is-inside-work-tree', '--show-prefix');
  if (inside.code !== 0) {
    if (/not a git repository/i.test(inside.errors) || !hasRepository(path.dirname(at))) return false;
    throw new Error(`Git does not say whether it tracks this file: ${inside.errors.trim().slice(0, 300) || 'no answer'}`);
  }
  const base = path.basename(at);
  const prefix = inside.out.split('\n')[1] ?? '';
  const tracked = await git('ls-files', '--error-unmatch', '--', `:(top,literal,icase)${prefix}${base}`);
  if (tracked.code === 0) throw new Error(`Git tracks ${base}, so a secret in it would be in the next commit. Take it out of git first (git rm --cached), or name another file`);
  const ignored = await git('check-ignore', '-q', '--', base);
  if (tracked.code !== 1 || (ignored.code !== 0 && ignored.code !== 1)) throw new Error('Git does not say whether it tracks this file');
  return ignored.code === 1;
}
const hasRepository = (folder: string): boolean => existsSync(path.join(folder, '.git')) || (path.dirname(folder) !== folder && hasRepository(path.dirname(folder)));

/** In quotes that the value does not have, so nothing in it means anything. */
function quoted(value: string): string {
  if (/^[\w./:@%+,=-]+$/.test(value)) return value;
  const mark = ["'", '"', '`'].find((q) => !value.includes(q) && (q !== '"' || !/[\\$]/.test(value)));
  if (!mark) throw new Error('This value has quotation marks of several kinds and cannot be written into such a file');
  return `${mark}${value}${mark}`;
}

const HEAD = /[ \t]*(?:export[ \t]+)?([A-Za-z_][\w.-]*)[ \t]*=[ \t]*/y;
/** After a closing quote. With anything else there, it did not close the value. */
const REST = /^[ \t]*(#.*)?$/;

/** Where the quote at `from` is closed, or -1. In double ones, a backslash takes the next character along. */
function closing(text: string, from: number): number {
  const mark = text[from]!;
  if (mark !== '"') return text.indexOf(mark, from + 1);
  for (let at = from + 1; at < text.length; at++) {
    if (text[at] === '\\') at++;
    else if (text[at] === '"') return at;
  }
  return -1;
}

/**
 * The last value of this name, which is the one that counts. Whole assignments are read, so that a line within a longer value is not
 * taken for one. It is one pass without a pattern that tries again: the file may have been written by anybody.
 */
function find(text: string, name: string): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null;
  const endOf = (at: number) => {
    const end = text.indexOf('\n', at);
    if (end === -1) return text.length;
    return end > at && text[end - 1] === '\r' ? end - 1 : end;
  };
  for (let at = text.startsWith('\uFEFF') ? 1 : 0; at < text.length; ) {
    HEAD.lastIndex = at;
    const head = HEAD.exec(text);
    let to = endOf(at);
    if (head) {
      let from = HEAD.lastIndex;
      const end = endOf(from);
      const close = `'"\``.includes(text[from] ?? ' ') ? closing(text, from) : -1;
      if (close !== -1 && REST.test(text.slice(close + 1, endOf(close + 1)))) to = close + 1;
      else {
        const line = text.slice(from, end);
        const isEmpty = line.startsWith('#') && text[from - 1] !== '=';
        // The blanks belong to the comment, which would else be a part of the new value.
        if (isEmpty) while (text[from - 1] !== '=') from--;
        const comment = line.search(/[ \t]#/);
        to = isEmpty ? from : from + (comment === -1 ? line : line.slice(0, comment)).trimEnd().length;
      }
      if (head[1] === name) found = { from, to };
    }
    const next = text.indexOf('\n', to);
    at = next === -1 ? text.length : next + 1;
  }
  return found;
}

/** The line of this name is changed. Without one, it comes at the end. */
export function withLine(text: string, name: string, value: string): { text: string; isChanged: boolean } {
  const found = find(text, name);
  const written = quoted(value);
  // A comment right behind a quote would become a part of a value without one.
  if (found) return { text: `${text.slice(0, found.from)}${written}${text[found.to] === '#' ? ' ' : ''}${text.slice(found.to)}`, isChanged: true };
  const end = text.includes('\r\n') ? '\r\n' : '\n';
  return { text: `${text}${text === '' || text.endsWith('\n') ? '' : end}${name}=${written}${end}`, isChanged: false };
}

/** All of it or nothing, and only for the user. */
function replace(at: string, text: string, mode: number): void {
  const beside = path.join(path.dirname(at), `.${path.basename(at)}.${randomBytes(6).toString('hex')}.env`);
  try {
    writeFileSync(beside, text, { flag: 'wx', mode });
    chmodSync(beside, mode);
    renameSync(beside, at);
  } catch (error) {
    rmSync(beside, { force: true });
    throw error;
  }
}

/** Whatever cannot be read as text would come back as something else. */
function read({ at, file, isNew }: EnvFile): string {
  if (isNew) return '';
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(at));
  } catch (error) {
    throw error instanceof TypeError ? new Error(`${file} is not in UTF-8, so nothing is changed in it`) : error;
  }
}
export const hasLine = (file: EnvFile, name: string): boolean => withLine(read(file), name, 'x').isChanged;

export function write(file: EnvFile, name: string, value: string): void {
  const { text } = withLine(read(file), name, value);
  // First: what git takes can also get into the undo of the changes.
  if (file.isOpen) {
    const at = path.join(path.dirname(file.at), '.gitignore');
    if (lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('.gitignore is a link, so it is not changed');
    // Only added to, whatever it is written in.
    const isMidLine = existsSync(at) && ![undefined, 10].includes(readFileSync(at).at(-1));
    appendFileSync(at, `${isMidLine ? '\n' : ''}/${path.basename(file.at)}\n`);
  }
  replace(file.at, text, 0o600);
}
