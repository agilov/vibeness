import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { askProgram, feature, findProgram, idThere, type Chat, type Client } from '@vibeness/sdk/internal';
import { readProcesses, runningOf } from './processes.ts';
import type { Running } from './types.ts';

/** What is over in a moment is nothing to look at. */
const LONG_S = 2;
const MOST_OUTPUT = 64 * 1024;
const isMac = process.platform === 'darwin';

/** The commands that an agent has run: every one calls it differently. */
const callsOf = (chat: Chat): string[] =>
  [chat, ...chat.subagents].flatMap(({ messages }) => messages.flatMap((m) => m.parts)).flatMap((part) => {
    if (part.type !== 'tool' || part.kind !== 'execute') return [];
    const input = (part.input ?? {}) as Record<string, unknown>;
    const said = input.command ?? input.CommandLine ?? input.cmd ?? part.title;
    const text = Array.isArray(said) ? said.join(' ') : typeof said === 'string' ? said : '';
    // Codex tells the shell around it.
    return [/^\S*sh -l?c (['"]?)([\s\S]*)\1$/.exec(text)?.[2] ?? text];
  });

async function markedWith(ids: string[], pids: number[]): Promise<Set<number>> {
  const has = (text: string) => ids.some((id) => new RegExp(`(?:^|[\\s\\0])VIBENESS_CHAT=${id}(?=[\\s\\0]|$)`).test(text));
  if (!isMac)
    return new Set(pids.filter((pid) => {
      try {
        return has(readFileSync(`/proc/${pid}/environ`, 'utf8'));
      } catch {
        // Of somebody else, or gone.
        return false;
      }
    }));
  const { out } = await askProgram('ps', ['-E', '-xww', '-o', 'pid=,command=']);
  return new Set(out.split('\n').filter(has).map((line) => Number.parseInt(line, 10)));
}

/** By process. Without a program that knows it, nobody listens. */
async function portsOf(pids: number[]): Promise<Map<number, number[]>> {
  const ports = new Map<number, number[]>();
  const add = (pid: number, port: number) => ports.set(pid, [...new Set([...(ports.get(pid) ?? []), port])]);
  if (findProgram('lsof')) {
    const { out } = await askProgram('lsof', ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-p', pids.join(','), '-F', 'pn']);
    let pid = 0;
    for (const line of out.split('\n')) {
      if (line[0] === 'p') pid = Number(line.slice(1));
      const port = /^n.*:(\d+)$/.exec(line)?.[1];
      if (port) add(pid, Number(port));
    }
  } else if (findProgram('ss')) {
    const { out } = await askProgram('ss', ['-ltnpH']);
    for (const line of out.split('\n')) for (const [, pid] of line.matchAll(/pid=(\d+)/g)) if (pids.includes(Number(pid))) add(Number(pid), Number(/:(\d+)\s/.exec(line)?.[1]));
  }
  return ports;
}

/** The end of a file. */
function endOf(file: string): string {
  const { size } = statSync(file);
  const bytes = Buffer.alloc(Math.min(size, MOST_OUTPUT));
  const handle = openSync(file, 'r');
  try {
    readSync(handle, bytes, 0, bytes.length, size - bytes.length);
  } finally {
    closeSync(handle);
  }
  const text = bytes.toString('utf8');
  return size > bytes.length ? text.slice(text.indexOf('\n') + 1) : text;
}

export default feature((v) => {
  const owner = (client: Client) => {
    if (client.kind !== 'owner') throw new Error('Only in the window of the owner');
  };
  const look = async (id: string) => {
    const chat = idThere(id);
    // Also what an agent has started that this one has given work to.
    const ids = [chat, ...v.chats.asides.get().filter((c) => c.aside === chat && v.chats.has(c.id)).map((c) => c.id)];
    const { out } = await askProgram('ps', [isMac ? '-xww' : '-eww', '-o', `pid=,ppid=,etime=,${isMac ? 'command' : 'args'}=`]);
    const all = readProcesses(out).filter((p) => p.pid !== process.pid);
    const marked = await markedWith(ids, all.map((p) => p.pid));
    if (marked.size === 0) return [];
    const calls = (await Promise.all(ids.map((one) => v.chats.read(one)))).flatMap(callsOf);
    return runningOf(all, marked, calls).filter((p) => p.seconds >= LONG_S);
  };
  const find = async (chat: string, pid: number) => {
    // Its number may belong to another one by now.
    const found = (await look(chat)).find((p) => p.pid === pid);
    if (!found) throw new Error('It does not run any more');
    return found;
  };

  v.action('list', async ({ chat }: { chat: string }, client): Promise<Running[]> => {
    owner(client);
    const all = await look(chat);
    if (all.length === 0) return [];
    const ports = await portsOf(all.flatMap((p) => p.members));
    return all.map(({ pid, command, seconds, members }) => ({ pid, command: command.slice(0, 2_000), seconds, ports: [...new Set(members.flatMap((m) => ports.get(m) ?? []))].sort((a, b) => a - b) }));
  });
  v.action('stop', async ({ chat, pid }: { chat: string; pid: number }, client) => {
    owner(client);
    const { members } = await find(chat, pid);
    const say = (signal: 'SIGTERM' | 'SIGKILL') =>
      members.forEach((one) => {
        try {
          process.kill(one, signal);
        } catch {
          // It is gone already.
        }
      });
    say('SIGTERM');
    const isThere = () => members.some((one) => {
      try {
        return process.kill(one, 0);
      } catch {
        return false;
      }
    });
    for (const end = Date.now() + 2_500; isThere() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50));
    if (isThere()) say('SIGKILL');
  });
  /** The end of what it has said, if it writes that into a file. Null: only its agent hears it. */
  v.action('output', async ({ chat, pid }: { chat: string; pid: number }, client): Promise<string | null> => {
    owner(client);
    const { members } = await find(chat, pid);
    for (const one of members) {
      const file = isMac || !existsSync(`/proc/${one}/fd/1`)
        ? /^n(\/.*)$/m.exec((await askProgram('lsof', ['-nP', '-a', '-p', String(one), '-d', '1', '-F', 'n'])).out)?.[1]
        : `/proc/${one}/fd/1`;
      if (file && statSync(file, { throwIfNoEntry: false })?.isFile()) return endOf(file);
    }
    return null;
  });
});
