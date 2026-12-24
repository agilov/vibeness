import { afterEach, expect, test } from 'bun:test';
import { AgentConnection, type AgentExit, type Row } from './connection.ts';

const open: AgentConnection[] = [];
afterEach(() => open.splice(0).forEach((agent) => agent.close()));

/** An agent written in one line of JavaScript, with `say` to send a message and `lines` to read them. */
function run(script: string, opts: { command?: string; killAfterMs?: number } = {}) {
  const updates: Row[] = [];
  let exited!: (exit: AgentExit) => void;
  const exit = new Promise<AgentExit>((resolve) => (exited = resolve));
  const prelude = `
    const say = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
    const lines = (f) => require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => f(JSON.parse(l)));`;
  const agent = new AgentConnection(
    { name: 'fake', command: opts.command ?? process.execPath, args: ['-e', prelude + script], cwd: process.cwd(), env: process.env },
    {
      onUpdate: (u) => updates.push(u),
      onPermission: (id, params) => agent.respond(id, { got: params }),
      onExit: exited,
    },
    opts.killAfterMs,
  );
  open.push(agent);
  return { agent, updates, exit };
}

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('reads messages split anywhere and skips what is not JSON', async () => {
  const { agent, updates } = run(`lines(async (m) => {
    process.stdout.write('starting…\\nnull\\n{"method":"session/upd');
    await new Promise((r) => setTimeout(r, 30));
    process.stdout.write('ate","params":{"update":{"n":1}}}\\n');
    say({ method: 'session/update', params: { update: { n: 2 } } });
    say({ id: m.id, result: { echo: m.params } });
  })`);
  expect(await agent.request('x', { a: 'é' })).toEqual({ echo: { a: 'é' } });
  expect(updates).toEqual([{ n: 1 }, { n: 2 }]);
});

test('an error of the agent keeps its details', async () => {
  const { agent } = run(`lines((m) => say({ id: m.id, error: { code: 429, message: 'Slow down', data: 'until 12:30' } }))`);
  await expect(agent.request('x', {})).rejects.toThrow('429 Slow down — until 12:30');
});

test('answers a permission request', async () => {
  const { agent } = run(`let asked; lines((m) => {
    if (m.method) { asked = m.id; say({ id: 'p1', method: 'session/request_permission', params: { tool: 'rm' } }); }
    else say({ id: asked, result: m });
  })`);
  expect(await agent.request('x', {})).toMatchObject({ id: 'p1', result: { got: { tool: 'rm' } } });
});

test('a crash rejects what was asked, with the last words of the agent', async () => {
  const { agent, exit } = run(`lines(() => { console.error('Out of memory'); process.exit(3); })`);
  await expect(agent.request('x', {})).rejects.toThrow('fake exited (3): Out of memory');
  expect(await exit).toEqual({ failed: true, reason: 'fake exited (3): Out of memory' });
  expect(agent.alive).toBe(false);
  await expect(agent.request('x', {})).rejects.toThrow('fake is not running');
});

test('a command that does not exist', async () => {
  const { agent, exit } = run('', { command: '/nowhere/agent' });
  await expect(agent.request('x', {})).rejects.toThrow('Failed to start /nowhere/agent');
  expect((await exit).failed).toBe(true);
});

test('close ends an agent that ignores SIGTERM, and tells nobody', async () => {
  const { agent, exit } = run(
    `process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); lines((m) => m.method === 'pid' && say({ id: m.id, result: { pid: process.pid } }))`,
    { killAfterMs: 200 },
  );
  const { pid } = (await agent.request('pid', {})) as { pid: number };
  const waiting = agent.request('never', {});
  agent.close();
  await expect(waiting).rejects.toThrow('Session terminated');
  expect(isRunning(pid)).toBe(true);
  const end = Date.now() + 3_000;
  while (isRunning(pid) && Date.now() < end) await Bun.sleep(20);
  expect(isRunning(pid)).toBe(false);
  expect(await Promise.race([exit, Bun.sleep(50)])).toBeUndefined();
});
