/** Which processes belong to what an agent was asked to run. Pure, so that it can be tried without any. */
export interface Process {
  pid: number;
  parent: number;
  seconds: number;
  /** The program and what was given to it, with a space between. */
  args: string;
}

/** `1-02:03:04`, `02:03:04` or `03:04`. */
const secondsOf = (time: string): number => {
  const [clock = '', days = '0'] = time.split('-').reverse();
  return clock.split(':').reduce((sum, part) => sum * 60 + Number(part), 0) + Number(days) * 86_400;
};
/** Of `ps` with pid, ppid, etime and command. */
export const readProcesses = (text: string): Process[] =>
  text.split('\n').flatMap((line) => {
    const [, pid, parent, time, args] = /^\s*(\d+)\s+(\d+)\s+([\d:-]+)\s+(.+)$/.exec(line) ?? [];
    return pid ? [{ pid: Number(pid), parent: Number(parent), seconds: secondsOf(time!), args: args!.trim() }] : [];
  });

const SHELL = /^(?:\S*\/)?(?:ba|z|da|fi)?sh\s/;
const plain = (text: string) => text.replace(/["'\\]/g, '').replace(/\s+/g, ' ').trim();
/** Without the way to the program, which is long and may lead through links. */
const split = (args: string): [string, string] => {
  // The program itself may have spaces in its name, and then it is cut in the wrong place, which only means that it is not recognised.
  const [, program = '', rest = ''] = /^(\S+)\s*(.*)$/s.exec(args) ?? [];
  return [program.replace(/^.*\//, ''), rest];
};

function isOf(process: Process, call: string): boolean {
  const [args, wanted] = [plain(process.args), plain(call)];
  if (!wanted) return false;
  // A shell that was started for it has all of it in its arguments.
  if (args.includes(wanted) && SHELL.test(process.args)) return true;
  const [program, rest] = split(args);
  return rest.length > 2 ? wanted.includes(rest) : ` ${wanted} `.includes(` ${program} `) || ` ${wanted} `.includes(`/${program} `);
}

/**
 * `marked`: those with the chat in their environment. Not every process shows it, so those below them count, too. `calls`: what the agent has
 * run. Whatever else is below an agent, such as its servers of tools, is its own business. One that has left the agent behind is told all the same.
 */
export function runningOf(all: Process[], marked: Set<number>, calls: string[]): Array<Process & { command: string; members: number[] }> {
  const below = new Map<number, Process[]>();
  for (const one of all) below.set(one.parent, [...(below.get(one.parent) ?? []), one]);
  const family = (of: Process): Process[] => [of, ...(below.get(of.pid) ?? []).flatMap(family)];
  const ours = new Map(all.filter((p) => marked.has(p.pid)).flatMap(family).map((p) => [p.pid, p]));
  const found: Array<Process & { command: string; members: number[] }> = [];
  const taken = new Set<number>();
  const visit = (one: Process) => {
    if (taken.has(one.pid)) return;
    const call = calls.findLast((c) => isOf(one, c));
    const isLeft = one.parent === 1;
    if (call === undefined && !isLeft) {
      for (const child of below.get(one.pid) ?? []) visit(child);
      return;
    }
    const members = family(one).map((p) => p.pid);
    for (const pid of members) taken.add(pid);
    const [program, rest] = split(one.args);
    found.push({ ...one, command: call !== undefined && SHELL.test(one.args) ? call : `${program} ${rest}`.trim(), members });
  };
  // From above, so that whoever has started the others comes first.
  for (const one of ours.values()) if (!ours.has(one.parent)) visit(one);
  return found;
}
