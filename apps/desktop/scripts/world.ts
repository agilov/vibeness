/** Controls the worlds of a running `bun run dev`, for people and for agents. */
import { SCENARIOS } from '@vibeness/testkit';
import type { WorldState } from '../dev/world-gateway.ts';

const GATEWAY = `http://127.0.0.1:${process.env.VIBENESS_PORT || 1421}`;
const HELP = `Usage: bun run world <command>

  status                             show the active world
  list                               list scenarios
  real                               switch the app to the real world
  fake [scenario]                    switch the app to the fake world
  restart                            move the core to the newest code now, even if an agent is working
  restart ui                         start Vite and Web DevTools again; ends the turn of its agent
  reset                              rebuild the fake world from its scenario
  harness <claude|codex|agy> <ready|signed-out|missing>
  delay <ms>                         slow the fake agent down
  break <message> | break off        make the fake agent fail on startup
`;

async function call(action: string, body?: unknown): Promise<WorldState> {
  const res = await fetch(`${GATEWAY}/__world/${action}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new Error(`No dev server on ${GATEWAY}. Start it with \`bun run dev\`.`);
  });
  const data = (await res.json()) as WorldState & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Request failed: ${res.status}`);
  return data;
}

const [command, ...args] = process.argv.slice(2);
const run: Record<string, () => Promise<WorldState>> = {
  status: () => call('state'),
  real: () => call('use', { world: 'real' }),
  fake: () => call('use', { world: 'fake', scenario: args[0] }),
  restart: () => call('restart', { part: args[0] === 'ui' ? 'ui' : 'core' }),
  reset: () => call('reset', {}),
  harness: () => call('harness', { id: args[0], state: args[1] }),
  delay: () => call('settings', { agentDelayMs: Number(args[0]) }),
  break: () => call('settings', { agentStartError: args[0] === 'off' ? null : args.join(' ') }),
};

if (command === 'list') {
  for (const [name, s] of Object.entries(SCENARIOS)) console.log(`${name.padEnd(12)} ${s.description}`);
} else if (!command || !run[command]) {
  console.log(HELP);
  process.exit(command ? 1 : 0);
} else {
  try {
    const { active, scenario, core, fake } = await run[command]();
    console.log(JSON.stringify({ active, scenario, core, fake }, null, 2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
