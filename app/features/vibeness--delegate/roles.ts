import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** Somebody the user has described for their agents: who that is, and when to ask them. */
export interface Role {
  name: string;
  about: string;
  /** What it is told before its work. */
  prompt: string;
}

const MOST = 200;
const MOST_LETTERS = 40_000;
const line = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
const unquoted = (value: string) => value.trim().replace(/^(["'])([\s\S]*)\1$/, '$2');

/** As Claude Code has them: Markdown with a head. Of the head, only what is on one line is read, or indented below it. */
function ofMarkdown(text: string, file: string): Role | null {
  const [, head = '', prompt = ''] = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text) ?? [];
  const field = (name: string) => line(unquoted(new RegExp(`^${name}:[ \\t]*[>|]?[+-]?[ \\t]*(.*(?:\\r?\\n[ \\t]+.*)*)`, 'm').exec(head)?.[1] ?? ''));
  return prompt.trim() ? { name: field('name') || file.replace(/\.md$/, ''), about: field('description'), prompt: prompt.trim() } : null;
}
/** As Codex has them. */
function ofToml(text: string, file: string): Role | null {
  const all = (globalThis as { Bun?: { TOML: { parse(text: string): Record<string, unknown> } } }).Bun?.TOML.parse(text) ?? {};
  const prompt = [all.developer_instructions, all.instructions, all.prompt].find((p): p is string => typeof p === 'string' && p.trim() !== '');
  return prompt ? { name: line(all.name) || file.replace(/\.toml$/, ''), about: line(all.description), prompt: prompt.trim() } : null;
}

/** Those in these folders. The first one of a name counts, so the project comes before the user. */
export function rolesIn(folders: string[]): Role[] {
  const found = new Map<string, Role>();
  for (const folder of folders) {
    let files: string[] = [];
    try {
      files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((f) => /\.(?:md|toml)$/.test(f)).sort();
    } catch {
      // There are none.
    }
    for (const file of files) {
      if (found.size >= MOST) break;
      try {
        const at = path.join(folder, file);
        if (statSync(at).size > MOST_LETTERS) continue;
        const text = readFileSync(at, 'utf8');
        const role = (file.endsWith('.toml') ? ofToml : ofMarkdown)(text, path.basename(file));
        if (role && !found.has(role.name.toLowerCase())) found.set(role.name.toLowerCase(), role);
      } catch {
        // Not one that can be read.
      }
    }
  }
  return [...found.values()];
}
