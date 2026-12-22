import { randomUUID } from 'node:crypto';
import { utimesSync } from 'node:fs';
import path from 'node:path';
import type { World } from './world.ts';

export interface Scenario {
  title: string;
  description: string;
  /** Pair the app with a second fake machine running its own core. */
  remoteHost?: boolean;
  build(world: World): void;
}

interface FakeTurn {
  user: string;
  assistant: string;
  tool?: { name: string; args: Record<string, unknown>; result: string };
}

const MINUTE = 60_000;

function seedWorkspace(world: World): void {
  world.writeWorkspaceFile(
    'package.json',
    `${JSON.stringify({ name: 'acme-shop', version: '1.0.0', scripts: { test: 'node --test' } }, null, 2)}\n`,
  );
  world.writeWorkspaceFile('README.md', '# Acme Shop\n\nA small demo project of the fake world.\n');
  world.writeWorkspaceFile('src/cart.ts', 'export const total = (items: number[]) => items.reduce((a, b) => a + b, 0);\n');
  world.writeWorkspaceFile('src/checkout.ts', "import { total } from './cart';\n\nexport const checkout = (items: number[]) => ({ total: total(items) });\n");
  world.git(world.workspace, 'init', '-q', '-b', 'main');
  world.git(world.workspace, 'add', '-A');
  world.git(world.workspace, 'commit', '-q', '-m', 'Initial commit');
}

function allReady(world: World): void {
  world.setHarness('claude', 'ready');
  world.setHarness('codex', 'ready');
  world.setHarness('agy', 'ready');
}

/** MCP servers in the user's own Claude Code settings, one with a secret. */
function mcpServers(world: World): void {
  world.writeHomeFile(
    '.claude.json',
    JSON.stringify({
      mcpServers: {
        editor: { type: 'stdio', command: '/opt/bin/editor-mcp', args: ['--key', 'secret-arg'] },
        mail: { type: 'http', url: 'https://mail.test/mcp', headers: { Authorization: 'secret-header' } },
      },
    }),
  );
}

/** Marks the first-run wizard as finished, as for someone who has used Vibeness before. */
function onboarded(world: World): void {
  world.writeHomeFile('.vibeness/onboarding.json', JSON.stringify({ completedAt: Date.now() }));
}

/** Saves threads the way the app does after a normal shutdown. */
export function seedThreads(
  world: World,
  threads: Array<{ title: string; turns: FakeTurn[]; ageMinutes?: number; providerId?: string }>,
): void {
  const now = Date.now();
  const entries = threads.map((thread, i) => {
    const updatedAt = now - (thread.ageMinutes ?? i * 90 + 5) * MINUTE;
    const start = updatedAt - thread.turns.length * MINUTE;
    return {
      id: `thr_fake_${i}`,
      createdAt: start,
      updatedAt,
      customTitle: thread.title,
      cwd: world.workspace,
      source: 'vibeness',
      session: {
        providerId: thread.providerId ?? 'claude',
        sessionId: `fake_sess_${i}`,
        sessionTitle: thread.title,
        model: null,
        mode: null,
        usage: null,
        messages: thread.turns.flatMap((turn, t) => [
          {
            id: `m_${i}_${t}_u`,
            role: 'user',
            createdAt: start + t * MINUTE,
            parts: [{ type: 'text', text: turn.user }],
            status: 'complete',
          },
          {
            id: `m_${i}_${t}_a`,
            role: 'assistant',
            createdAt: start + t * MINUTE + 1000,
            finishedAt: start + t * MINUTE + 9000,
            parts: [
              ...(turn.tool
                ? [
                    {
                      type: 'tool-call',
                      toolCallId: `tc_${i}_${t}`,
                      toolName: turn.tool.name,
                      title: turn.tool.name,
                      args: turn.tool.args,
                      argsText: JSON.stringify(turn.tool.args),
                      result: turn.tool.result,
                    },
                  ]
                : []),
              { type: 'text', text: turn.assistant },
            ],
            status: 'complete',
          },
        ]),
      },
    };
  });
  world.writeHomeFile(
    '.vibeness/threads/default.json',
    JSON.stringify({
      version: 1,
      lastActiveThreadId: entries[0]?.id ?? null,
      preferredProviderId: 'claude',
      cachedCommands: [],
      threads: entries,
    }),
  );
}

/** Writes a Claude Code transcript, as if the user had worked in the terminal. */
export function seedClaudeCliSession(
  world: World,
  prompt: string,
  reply: string,
  ageMinutes = 31,
): string {
  const sessionId = randomUUID();
  const base = { sessionId, cwd: world.workspace };
  const at = (min: number) => new Date(Date.now() - min * MINUTE).toISOString();
  const lines = [
    { ...base, type: 'user', uuid: randomUUID(), timestamp: at(ageMinutes + 1), message: { role: 'user', content: prompt } },
    {
      ...base,
      type: 'assistant',
      uuid: randomUUID(),
      timestamp: at(ageMinutes),
      message: { role: 'assistant', model: 'claude-sonnet', content: [{ type: 'text', text: reply }] },
    },
  ];
  const file = path.join('.claude/projects', world.workspace.replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`);
  world.writeHomeFile(file, `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`);
  // Vibeness sorts and dates sessions by the file's modification time, as the CLI leaves it.
  const modified = new Date(Date.now() - ageMinutes * MINUTE);
  utimesSync(path.join(world.home, file), modified, modified);
  return sessionId;
}

const LONG_REPLY = [
  '### Findings',
  '',
  '| File | Lines | Status |',
  '| --- | ---: | --- |',
  '| `src/cart.ts` | 1 | ok |',
  '| `src/checkout.ts` | 3 | needs tests |',
  '',
  '```ts',
  "import { total } from './cart';",
  'export const checkout = (items: number[]) => ({ total: total(items) });',
  '```',
  '',
  '1. Add a test for an empty cart',
  '2. Round the total to **two** digits',
].join('\n');

const CLI_PROMPTS = [
  'Add a discount code field',
  'Why is the checkout total wrong?',
  'Write tests for the cart',
  'Round prices to two digits',
  'Rename checkout to placeOrder',
  'Explain how the cart sums items',
  'Add an empty cart message',
  'Set up node --test in CI',
  'Make the README more helpful',
  'Handle negative quantities',
  'Add a currency formatter',
  'Split checkout into smaller functions',
  'Find unused exports',
  'Bump the version to 1.1.0',
];

const defineScenarios = <T extends Record<string, Scenario>>(scenarios: T) => scenarios;

export const SCENARIOS = defineScenarios({
  ready: {
    title: 'Everyday work',
    description: 'All harnesses are signed in; a few chats and one importable terminal session.',
    build(world) {
      seedWorkspace(world);
      allReady(world);
      onboarded(world);
      mcpServers(world);
      seedThreads(world, [
        {
          title: 'Fix checkout total',
          turns: [
            {
              user: 'Why is the checkout total wrong?',
              tool: { name: 'Read', args: { file_path: 'src/checkout.ts' }, result: 'export const checkout = …' },
              assistant: LONG_REPLY,
            },
          ],
        },
        { title: 'Explain the cart', turns: [{ user: 'How does the cart work?', assistant: 'It sums the item prices.' }] },
      ]);
      seedClaudeCliSession(world, 'Add a discount code field', 'Done, the field is in `src/checkout.ts`.');
    },
  },
  'first-run': {
    title: 'First run',
    description: 'A clean machine: no harness is installed and there are no chats.',
    build: seedWorkspace,
  },
  returning: {
    title: 'Coming from the CLI',
    description: 'Claude Code and Codex are signed in, no chats yet; 14 Claude Code sessions to import.',
    build(world) {
      seedWorkspace(world);
      world.setHarness('claude', 'ready');
      world.setHarness('codex', 'ready');
      CLI_PROMPTS.forEach((prompt, i) =>
        seedClaudeCliSession(world, prompt, 'Done.', 20 + i * 7 * 60),
      );
    },
  },
  'signed-out': {
    title: 'Signed out',
    description: 'Claude Code is installed but signed out; the others are missing.',
    build(world) {
      seedWorkspace(world);
      world.setHarness('claude', 'signed-out');
    },
  },
  busy: {
    title: 'Heavy history',
    description: '60 chats, the newest with 300 turns, tool calls, tables and code.',
    build(world) {
      seedWorkspace(world);
      allReady(world);
      onboarded(world);
      seedThreads(world, [
        {
          title: 'Very long refactoring',
          turns: Array.from({ length: 300 }, (_, i) => ({
            user: `Step ${i + 1}: continue the refactoring`,
            tool: { name: 'Bash', args: { command: `npm test -- --step ${i + 1}` }, result: 'ok\n'.repeat(40) },
            assistant: `Step ${i + 1} is done.\n\n${LONG_REPLY}`,
          })),
        },
        ...Array.from({ length: 59 }, (_, i) => ({
          title: `Chat #${i + 2}`,
          turns: [{ user: `Question ${i + 2}`, assistant: `Answer ${i + 2}` }],
        })),
      ]);
    },
  },
  updates: {
    title: 'Updates available',
    description: 'The Vibeness checkout is behind upstream and has local changes.',
    build(world) {
      seedWorkspace(world);
      allReady(world);
      onboarded(world);
      world.publishUpstream(['feat: faster chat switching', 'fix: terminal colors in light mode']);
      world.git(world.source, 'checkout', '-q', '-b', 'custom');
    },
  },
  remote: {
    title: 'Remote host',
    description: 'A second fake machine is paired and reachable directly.',
    remoteHost: true,
    build(world) {
      seedWorkspace(world);
      allReady(world);
      onboarded(world);
    },
  },
});

export type ScenarioName = keyof typeof SCENARIOS;

export function isScenarioName(value: unknown): value is ScenarioName {
  return typeof value === 'string' && Object.hasOwn(SCENARIOS, value);
}
