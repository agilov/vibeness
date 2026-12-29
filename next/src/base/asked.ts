import type { Ask, Diff } from './chat.ts';

export interface Line {
  /** `place`: what is left out here. */
  kind?: 'add' | 'remove' | 'place';
  text: string;
}
/** What the agent asks for, in the order in which it is to be read. Nothing of it is ever left out. */
export type Asked = { type: 'change'; path: string; lines: Line[] } | { type: 'command' | 'about' | 'plan' | 'rest'; text: string };

/** So many lines of the file stay around a change. */
const AROUND = 3;
/** With more, comparing every line with every other takes too long. */
const MOST_COMPARED = 1_000_000;
/** `cut` in acp.ts leaves so much, and a sign after it. */
const CUT = 20_001;

function compared(before: string[], after: string[]): Line[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  const [a, b] = [before.slice(start, before.length - end), after.slice(start, after.length - end)];
  const same = (lines: string[]): Line[] => lines.map((text) => ({ text }));
  const middle: Line[] = [];
  let [i, j] = [0, 0];
  if (a.length * b.length <= MOST_COMPARED) {
    // How many lines the two have in common from here on.
    const width = b.length + 1;
    const common = new Uint32Array((a.length + 1) * width);
    for (let x = a.length - 1; x >= 0; x--)
      for (let y = b.length - 1; y >= 0; y--) common[x * width + y] = a[x] === b[y] ? common[(x + 1) * width + y + 1]! + 1 : Math.max(common[(x + 1) * width + y]!, common[x * width + y + 1]!);
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) middle.push({ text: a[(j++, i++)]! });
      else if (common[(i + 1) * width + j]! >= common[i * width + j + 1]!) middle.push({ kind: 'remove', text: a[i++]! });
      else middle.push({ kind: 'add', text: b[j++]! });
    }
  }
  for (; i < a.length; i++) middle.push({ kind: 'remove', text: a[i]! });
  for (; j < b.length; j++) middle.push({ kind: 'add', text: b[j]! });
  return [...same(before.slice(0, start)), ...middle, ...same(before.slice(before.length - end))];
}

/** Without what stays as it is, far from every change. */
function shortened(lines: Line[]): Line[] {
  const near = new Uint8Array(lines.length);
  lines.forEach(({ kind }, i) => kind && near.fill(1, Math.max(0, i - AROUND), i + AROUND + 1));
  const found: Line[] = [];
  for (let i = 0; i < lines.length; ) {
    let end = i;
    while (end < lines.length && !near[end]) end++;
    if (end - i > 1) found.push({ kind: 'place', text: `${end - i} lines stay as they are` });
    else if (end > i) found.push(lines[i]!);
    if (end < lines.length) found.push(lines[end]!);
    i = end + 1;
  }
  return found;
}

const linesOf = (text: string | undefined) => (text ? text.replace(/\n$/, '').split('\n') : []);

export function changeOf({ before, after }: Pick<Diff, 'before' | 'after'>): Line[] {
  const lines = shortened(compared(linesOf(before), linesOf(after)));
  if (before && after && before !== after && lines.every((l) => l.kind !== 'add' && l.kind !== 'remove')) lines.push({ kind: 'place', text: 'Only the line break at the end changes' });
  if ([before, after].some((text) => text?.length === CUT)) lines.push({ kind: 'place', text: 'The text is too long: what comes after this is not shown' });
  return lines;
}

const PATHS = ['file_path', 'filePath', 'path', 'TargetFile'];
const BEFORE = ['old_string', 'oldString', 'TargetContent'];
const AFTER = ['new_string', 'newString', 'content', 'CodeContent', 'ReplacementContent'];
const COMMANDS = ['command', 'CommandLine'];

const said = (value: unknown) => (typeof value === 'string' ? value : JSON.stringify(value, null, 2));
/** Some agents give the words of a command one by one. */
const commandOf = (value: unknown) =>
  typeof value === 'string' ? value : Array.isArray(value) && value.length > 0 && value.every((word) => typeof word === 'string') ? value.map((word) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`)).join(' ') : undefined;

/** An agent asks in the way of its own tools. What is known is drawn as what it is, and everything else is said by its name. */
export function askedOf({ input, diffs = [] }: Pick<Ask, 'input' | 'diffs'>, folder: string): Asked[] {
  const inFolder = (file: string) => (folder && (file.startsWith(`${folder}/`) || file.startsWith(`${folder}\\`)) ? file.slice(folder.length + 1) : file);
  const change = (path: string, diff: Pick<Diff, 'before' | 'after'>): Asked => ({ type: 'change', path: inFolder(path), lines: changeOf(diff) });
  const changes = () => diffs.map((d) => change(d.path, d));
  if (input === undefined || input === null) return changes();
  if (typeof input !== 'object' || Array.isArray(input)) return [...changes(), { type: 'rest', text: said(input) }];

  const rest = { ...(input as Record<string, unknown>) };
  const take = (names: string[]): string | undefined => {
    const name = names.find((n) => typeof rest[n] === 'string');
    if (name === undefined) return undefined;
    const value = rest[name] as string;
    delete rest[name];
    return value;
  };
  const found: Asked[] = [];
  const commandName = COMMANDS.find((n) => commandOf(rest[n]) !== undefined);
  if (commandName) {
    found.push({ type: 'command', text: commandOf(rest[commandName])! });
    delete rest[commandName];
    const about = take(['description']);
    if (about) found.unshift({ type: 'about', text: about });
  }
  const plan = take(['plan']);
  if (plan !== undefined) found.push({ type: 'plan', text: plan });

  const path = PATHS.map((n) => rest[n]).find((value) => typeof value === 'string') as string | undefined;
  const isEdit = path !== undefined && AFTER.some((n) => typeof rest[n] === 'string');
  if (isEdit) {
    take(PATHS);
    const [before, after] = [take(BEFORE), take(AFTER)];
    // The agent may know what was in the file until now, which its question does not say.
    const known = before === undefined ? diffs.find((d) => d.path === path && d.after === after) : undefined;
    found.push(change(path, known ?? { before, after }), ...diffs.filter((d) => d.path !== path).map((d) => change(d.path, d)));
  } else {
    found.push(...changes());
    // It stands above its changes already.
    if (path !== undefined && diffs.length > 0 && diffs.every((d) => d.path === path)) take(PATHS);
  }
  const names = Object.keys(rest).filter((name) => rest[name] !== undefined);
  if (names.length > 0) found.push({ type: 'rest', text: names.map((name) => `${name}: ${said(rest[name])}`).join('\n') });
  return found;
}
