import path from 'node:path';
import type { Part } from '@vibeness/sdk';

type Call = Extract<Part, { type: 'tool' }>;

const EDITS = ['edit', 'delete', 'move'];
/** They change nothing. */
const LOOKS = ['read', 'search', 'think', 'fetch', 'switch_mode'];
const EDIT_NAMES = /^(edit|multiedit|write|notebookedit|apply_patch|str_replace\w*|create_file|write_file|delete_file|replace)$/i;
/** Agents differ in what they call it. */
const PATHS = /^((abs(olute)?|file|target|old|new|source|destination|notebook)?_?(file_?)?(path|file|uri|name)|paths|files|source|destination|from|to)$/i;
const IN_PATCH = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm;

const isEdit = (call: Call) => EDITS.includes(call.kind ?? '') || (call.diffs?.length ?? 0) > 0 || EDIT_NAMES.test(call.name ?? '');

function pathsIn(value: unknown, key = ''): string[] {
  if (typeof value === 'string') return [...[...value.matchAll(IN_PATCH)].map((m) => m[1]!.trim()), ...(PATHS.test(key) ? [value] : [])];
  if (Array.isArray(value)) return value.flatMap((v) => pathsIn(v, key));
  if (typeof value !== 'object' || value === null) return [];
  // Codex has the files as names in `changes`.
  return Object.entries(value).flatMap(([name, inner]) => [...(key === 'changes' ? [name] : []), ...pathsIn(inner, name)]);
}

/** Which files the edits of the agent name, as seen from its folder, and whether it has done anything that names none, such as a command. */
export function namedBy(parts: Part[], folders: string[]): { files: Set<string>; ran: boolean } {
  const calls = parts.filter((p): p is Call => p.type === 'tool');
  const files = new Set<string>();
  for (const call of calls.filter(isEdit)) {
    const said = [...(call.diffs ?? []).map((d) => d.path), ...pathsIn(call.input), ...call.title.split(/[\s`'"]+/)];
    for (const name of said) {
      const at = path.resolve(folders[0]!, name.replace(/^file:\/\//, ''));
      const folder = folders.find((f) => at.startsWith(f + path.sep));
      if (folder) files.add(path.relative(folder, at).split(path.sep).join('/'));
    }
  }
  return { files, ran: calls.some((c) => !isEdit(c) && !LOOKS.includes(c.kind ?? '')) };
}
