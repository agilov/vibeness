/** What the user may allow an agent, or type into a terminal: files of the sandbox, and commands that are known. Everything else is a no. */
import { realpathSync } from 'node:fs';
import path from 'node:path';

const COMMANDS = [
  /^(ls|pwd|wc|head|tail|cat|grep|rg|sort|uniq|echo|mkdir|touch|date|clear|true|which)( |$)/,
  /^find (?!.*-(exec|delete|ok|fprint))/,
  /^sed -n /,
  /^git (--no-pager )?(status|diff|log|show|branch|add|commit|init|rev-parse|ls-files)( |$)/,
  /^(node( --test)?|bun( run| test)?|npm (test|run)|python3)( (--test|--|[\w.][\w./-]*))*$/,
];

function isInside(at: string, roots: string[], from: string): boolean {
  let full = path.resolve(from, at.replace(/^~/, '/nowhere'));
  for (let rest = ''; ; ) {
    try {
      full = path.join(realpathSync(full), rest);
      break;
    } catch {
      rest = path.join(path.basename(full), rest);
      full = path.dirname(full);
    }
  }
  return roots.some((root) => full === root || full.startsWith(root + path.sep));
}

/** Null if it is allowed, or why not. */
export function refusesCommand(command: string, roots: string[], from: string): string | null {
  const words: string[] = [];
  // What is in quotes is one word, unless the shell would still look into it.
  const plain = command
    .replace(/2>&1|2>\/dev\/null/g, '')
    .replace(/'([^']*)'|"((?:[^"$`\\]|\$(?![({\w]))*)"/g, (_, a, b) => `QUOTED${words.push(a ?? b) - 1}QUOTED`);
  const word = (w: string) => w.replace(/QUOTED(\d+)QUOTED/g, (_, n) => words[Number(n)]!);
  if (/[`<>\n$\\"']|(?<!&)&(?!&)/.test(plain)) return 'it does more than one can see at a glance';
  let at = from;
  for (const part of plain.split(/&&|\|\||;|\|/).map((p) => p.trim()).filter(Boolean)) {
    const cd = /^cd (.+)$/.exec(part);
    if (cd) {
      const to = word(cd[1]!);
      if (!isInside(to, roots, at)) return `${to} is outside of the project`;
      at = path.resolve(at, to);
      continue;
    }
    if (!COMMANDS.some((known) => known.test(part))) return `“${part.slice(0, 60)}” is no command you know well`;
    for (const w of part.split(/\s+/).slice(1).map(word)) if (!isInside(w.split(/\s/)[0]!, roots, at)) return `${w} is outside of the project`;
  }
  return null;
}

export interface Asked {
  title: string;
  kind?: string;
  input?: any;
}
export function refusesAsk({ title, kind, input }: Asked, roots: string[], from: string): string | null {
  const command = Array.isArray(input?.command) ? String(input.command.at(-1)) : (input?.command ?? input?.cmd);
  const at = typeof input?.cwd === 'string' ? input.cwd : from;
  if (!isInside(at, roots, from)) return `${at} is outside of the project`;
  if (typeof command === 'string') return refusesCommand(command, roots, at);
  if (!['edit', 'read', 'search', 'delete', 'move'].includes(kind ?? '')) return `“${title.slice(0, 60)}” is nothing you know well`;
  const files = [input?.file_path, input?.path, input?.notebook_path, ...Object.keys(input?.changes ?? {}), ...(input?.fileChanges ? Object.keys(input.fileChanges) : [])].filter((f): f is string => typeof f === 'string');
  if (files.length === 0) return 'it does not say which file';
  const outside = files.find((file) => !isInside(file, roots, from));
  return outside ? `${outside} is outside of the project` : null;
}
