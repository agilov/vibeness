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
const MOST_COMPARED = 16_000_000;
/** A longer text is not kept. */
export const MOST = 20_000;
/** What `cut` in acp.ts leaves of it: so much, and a sign. */
const CUT = MOST + 1;

function compared(before: string[], after: string[]): Line[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < before.length - start && end < after.length - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  const [a, b] = [before.slice(start, before.length - end), after.slice(start, after.length - end)];
  const same = (lines: string[]): Line[] => lines.map((text) => ({ text }));
  const middle: Line[] = [];
  let [i, j] = [0, 0];
  if (a.length * b.length <= MOST_COMPARED && Math.min(a.length, b.length) < 65_536) {
    // How many lines the two have in common from here on.
    const width = b.length + 1;
    const common = new Uint16Array((a.length + 1) * width);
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

/** Of a long text, only what is different in it, so that a change deep inside is neither lost nor taken for another one. */
export function compact(path: string, before: string | undefined, after: string | undefined): Diff {
  if ((before?.length ?? 0) <= MOST && (after?.length ?? 0) <= MOST) return { path, before, after };
  const all = shortened(compared(linesOf(before), linesOf(after)));
  let size = 0;
  let count = 0;
  while (count < all.length && (size += all[count]!.text.length + 1) <= MOST) count++;
  const kept = all.slice(0, count);
  // One line may be longer than all there is room for.
  if (count < all.length) kept.push({ kind: 'place', text: `${all.length - count} more lines of the change are too long to be shown` });
  const side = (not: Line['kind']) => kept.filter((l) => l.kind !== not).map((l) => (l.kind === 'place' ? `⋯ ${l.text}` : l.text)).join('\n');
  return { path, before: before && side('add'), after: after && side('remove') };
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
export function askedOf(ask: Pick<Ask, 'kind' | 'input' | 'diffs' | 'files'>, folder: string): Asked[] {
  const found = known(ask, folder);
  if (!['edit', 'delete', 'move'].includes(ask.kind ?? '')) return found;
  // Codex says only where a file goes to, and nothing at all of a change that is too large for it.
  const shown = JSON.stringify([ask.input, ask.diffs?.map((d) => d.path)]);
  const others = (ask.files ?? []).filter((file) => !shown.includes(JSON.stringify(file)));
  if (others.length > 0) found.push({ type: 'rest', text: `The agent names these files, too, and does not say what it would do to them:\n${others.join('\n')}` });
  return found.length > 0 ? found : [{ type: 'rest', text: 'The agent does not say which files it would change.' }];
}

/** What is added and removed, without what stands around it. */
const signOf = (lines: Line[]) => JSON.stringify(lines.filter((l) => l.kind === 'add' || l.kind === 'remove'));

function known({ input, diffs = [] }: Pick<Ask, 'input' | 'diffs'>, folder: string): Asked[] {
  const inFolder = (file: string) => (folder && (file.startsWith(`${folder}/`) || file.startsWith(`${folder}\\`)) ? file.slice(folder.length + 1) : file);
  const change = (path: string, diff: Pick<Diff, 'before' | 'after'>): Extract<Asked, { type: 'change' }> => {
    const lines = changeOf(diff);
    // So it says that a file is moved, or empty.
    return { type: 'change', path: inFolder(path), lines: lines.length > 0 ? lines : [{ kind: 'place', text: 'Nothing is said about what is in it' }] };
  };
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
    if (about) found.push({ type: 'about', text: about });
  }
  const plan = take(['plan']);
  if (plan !== undefined) found.push({ type: 'plan', text: plan });

  const path = PATHS.map((n) => rest[n]).find((value) => typeof value === 'string') as string | undefined;
  const isEdit = path !== undefined && AFTER.some((n) => typeof rest[n] === 'string');
  if (isEdit) {
    take(PATHS);
    const [before, after] = [take(BEFORE), take(AFTER)];
    const own = change(path, { before, after });
    // The call may know more than the question: what was in the file until now, or all of a long text. A diff that says something else
    // is shown beside it.
    const isSame = (d: Diff) => d.path === path && ((before === undefined && d.after === (after || undefined)) || [before, after].some((text) => text?.length === CUT) || signOf(changeOf(d)) === signOf(own.lines));
    if (!diffs.some(isSame)) found.push(own);
    found.push(...changes());
  } else {
    found.push(...changes());
    // It stands above its changes already.
    if (path !== undefined && diffs.length > 0 && diffs.every((d) => d.path === path)) take(PATHS);
  }
  const names = Object.keys(rest).filter((name) => rest[name] !== undefined);
  if (names.length > 0) found.push({ type: 'rest', text: names.map((name) => `${name}: ${said(rest[name])}`).join('\n') });
  return found;
}
