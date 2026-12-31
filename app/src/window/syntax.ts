/**
 * The colours of a language, by its words and signs and not by its grammar: enough to read code in an answer, at once and for any
 * piece of it, also while it is still being written.
 */
export type Kind = 'comment' | 'string' | 'number' | 'keyword' | 'name' | 'tag';
export interface Token {
  text: string;
  kind?: Kind;
}

/** Beyond that, the colours are not worth the time. */
const MOST = 60_000;

const words = (all: string) => new Set(all.split(' '));
const C = 'break case catch class const continue default do else enum extends false finally for if import in new null return static super switch this throw true try typeof var void while';
const KEYWORDS: Record<string, Set<string>> = {
  js: words(`${C} abstract any as async await boolean debugger declare delete export from function get implements infer instanceof interface is keyof let namespace never number object of private protected public readonly satisfies set string symbol type undefined unknown yield`),
  c: words(`${C} abstract async auto await base bool boolean byte char concept constexpr decimal delegate double event explicit extern final float foreach goto implements inline int interface internal let long namespace native nullptr operator out override package partial private protected public readonly ref register sbyte sealed short signed sizeof string struct template throws transient typedef typename uint ulong union unsigned using val virtual volatile when where yield`),
  rust: words('as async await bool break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while i8 i16 i32 i64 u8 u16 u32 u64 usize isize f32 f64 str char'),
  go: words('any bool break byte case chan const continue default defer else error fallthrough false float32 float64 for func go goto if import int int32 int64 interface map nil package range return rune select string struct switch true type uint var'),
  swift: words('actor any as associatedtype async await break case catch class companion continue data default defer do else enum extension fallthrough false fileprivate final for fun func guard if import in init inout interface internal is lateinit lazy let mutating nil null object open operator override package private protocol public repeat return sealed self Self static struct subscript super suspend switch throw throws true try typealias val var weak when where while'),
  python: words('and as assert async await break case class continue def del elif else except False finally for from global if import in is lambda match None nonlocal not or pass raise return self True try while with yield'),
  ruby: words('alias and begin break case class def do else elsif end ensure false for if in module next nil not or redo require rescue retry return self super then true undef unless until when while yield attr_reader attr_accessor'),
  php: words(`${C} abstract and array as bool callable declare echo elseif endforeach endif endwhile float fn foreach function global implements include instanceof int interface match mixed namespace or private protected public readonly require string trait use yield`),
  shell: words('case do done elif else esac export fi for function if in local readonly return select set source then unset until while alias cd echo exit sudo'),
  sql: words('add all alter and as asc begin between by case check commit constraint create cross default delete desc distinct drop else end exists foreign from full group having if in index inner insert into is join key left like limit not null offset on or order outer primary references returning right rollback select set table then union unique update using values view when where with bigint boolean date integer int jsonb numeric serial text timestamp uuid varchar true false'),
  data: words('true false null yes no on off nan inf'),
};

const SLASHES = String.raw`\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`;
const HASHES = String.raw`(?<=^|\s)#[^\n]*`;
const QUOTED = String.raw`"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?`;
const TICKED = String.raw`\x60(?:\\[\s\S]|[^\x60\\])*\x60?`;
const NUMBER = String.raw`(?<![\w$.])(?:0[xob][\da-f_]+|\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?)[a-z%]*`;
const WORD = String.raw`[\p{L}_$][\p{L}\p{N}_$]*`;

interface Language {
  pattern: RegExp;
  keywords?: Set<string>;
  /** Keywords in any case, as in SQL. */
  anyCase?: true;
  /** A word before a colon is a name. */
  keys?: true;
}
const language = (comment: string | null, string: string, keywords?: Set<string>, more: Partial<Language> = {}): Language => ({
  pattern: new RegExp([comment && `(?<comment>${comment})`, `(?<string>${string})`, `(?<number>${NUMBER})`, `(?<word>${WORD})`].filter(Boolean).join('|'), 'giu'),
  keywords,
  ...more,
});

const K = KEYWORDS;
const LANGUAGES: Record<string, Language> = {
  js: language(SLASHES, `${QUOTED}|${TICKED}`, K.js),
  c: language(SLASHES, QUOTED, K.c),
  // A single quote may begin the name of a lifetime.
  rust: language(SLASHES, String.raw`"(?:\\[\s\S]|[^"\\])*"?|'(?:\\.[^']*|[^'\\\n])'`, K.rust),
  go: language(SLASHES, `${QUOTED}|${TICKED}`, K.go),
  swift: language(SLASHES, `"""[\\s\\S]*?(?:"""|$)|${QUOTED}`, K.swift),
  python: language(HASHES, `"""[\\s\\S]*?(?:"""|$)|'''[\\s\\S]*?(?:'''|$)|${QUOTED}`, K.python),
  ruby: language(HASHES, QUOTED, K.ruby),
  php: language(`${SLASHES}|${HASHES}`, QUOTED, K.php),
  shell: language(HASHES, String.raw`"(?:\\[\s\S]|[^"\\])*"?|'[^']*'?`, K.shell),
  sql: language(String.raw`--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)`, QUOTED, K.sql, { anyCase: true }),
  json: language(SLASHES, QUOTED, K.data, { keys: true }),
  yaml: language(HASHES, QUOTED, K.data, { keys: true }),
  css: language(String.raw`\/\*[\s\S]*?(?:\*\/|$)`, QUOTED, undefined, { keys: true }),
  html: { pattern: /(?<comment><!--[\s\S]*?(?:-->|$))|(?<tag><\/?[\w:-]+|\/?>)|(?<string>"[^"]*"|'[^']*')|(?<![\w:@-])(?<word>[\w:@-]+(?==))/g },
};
const NAMES: Record<string, string[]> = {
  js: ['javascript', 'jsx', 'mjs', 'cjs', 'ts', 'typescript', 'tsx', 'mts', 'cts'],
  c: ['h', 'cpp', 'c++', 'cc', 'hpp', 'cs', 'csharp', 'java', 'objc', 'm', 'mm', 'dart', 'scala', 'proto', 'glsl', 'wgsl', 'zig'],
  rust: ['rs'],
  go: ['golang'],
  swift: ['kotlin', 'kt', 'kts'],
  python: ['py'],
  ruby: ['rb'],
  php: [],
  shell: ['sh', 'bash', 'zsh', 'fish', 'console', 'shell-session', 'dockerfile', 'docker', 'makefile', 'make', 'powershell', 'ps1'],
  sql: ['postgres', 'postgresql', 'mysql', 'sqlite'],
  json: ['jsonc', 'json5', 'jsonl'],
  yaml: ['yml', 'toml', 'ini', 'env', 'dotenv', 'conf', 'properties'],
  css: ['scss', 'less'],
  html: ['xml', 'svg', 'vue', 'svelte', 'astro', 'htm', 'plist'],
};
const BY_NAME = new Map(Object.entries(NAMES).flatMap(([id, names]) => [id, ...names].map((name) => [name, id] as const)));

/** What a language is called here, or null when there are no colours for it. */
export const languageOf = (name: string): string | null => BY_NAME.get(name.toLowerCase()) ?? null;
/** By the end of its name. */
export const languageOfFile = (file: string): string | null => languageOf(file.split(/[\\/]/).at(-1)!.split('.').at(-1)!);
/** Commands that somebody could run. */
export const isShell = (name: string): boolean => ['sh', 'bash', 'zsh', 'shell', 'fish', 'console', 'shell-session'].includes(name.toLowerCase());

export function tokensOf(text: string, name: string): Token[] {
  const known = LANGUAGES[languageOf(name) ?? ''];
  if (!known || text.length > MOST) return [{ text }];
  const tokens: Token[] = [];
  const add = (said: string, kind?: Kind) => {
    const last = tokens.at(-1);
    if (last && last.kind === kind) last.text += said;
    else if (said) tokens.push({ text: said, ...(kind && { kind }) });
  };
  let at = 0;
  for (const found of text.matchAll(known.pattern)) {
    const [said] = found;
    const { comment, string, number, tag } = found.groups!;
    add(text.slice(at, found.index));
    at = found.index + said.length;
    const isKey = known.keys === true && /^\s*[:=]/.test(text.slice(at, at + 20));
    if (comment !== undefined) add(said, 'comment');
    else if (string !== undefined) add(said, isKey ? 'name' : 'string');
    else if (tag !== undefined) add(said, 'tag');
    else if (number !== undefined) add(said, 'number');
    else if (known.keywords?.has(known.anyCase ? said.toLowerCase() : said)) add(said, 'keyword');
    else add(said, isKey || text[at] === '(' || known === LANGUAGES.html ? 'name' : undefined);
  }
  add(text.slice(at));
  return tokens;
}

/** The same, line by line: a comment may go over several. */
export function linesOf(text: string, name: string): Token[][] {
  const lines: Token[][] = [[]];
  for (const { text: said, kind } of tokensOf(text, name)) {
    said.split('\n').forEach((piece, i) => {
      if (i > 0) lines.push([]);
      if (piece) lines.at(-1)!.push({ text: piece, ...(kind && { kind }) });
    });
  }
  return lines;
}
