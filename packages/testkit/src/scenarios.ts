import { randomUUID } from 'node:crypto';
import { utimesSync } from 'node:fs';
import path from 'node:path';
import type { World } from './world.ts';

export interface Scenario {
  title: string;
  description: string;
  /** Pair the app with a second fake machine running its own core. */
  remoteHost?: boolean;
  /**
   * Settings of the app that live in the page, not in HOME: they are written to the page's storage
   * when the world is built. `ownStyle` lists the harnesses whose chats use their own theme.
   */
  appearance?: { ownStyle: string[] };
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

type Tool = FakeTurn['tool'];
const bash = (command: string, result: string): Tool => ({ name: 'Bash', args: { command }, result });
const readFile = (file_path: string, result: string): Tool => ({ name: 'Read', args: { file_path }, result });
const edit = (file_path: string, old_string: string, new_string: string): Tool => ({
  name: 'Edit',
  args: { file_path, old_string, new_string },
  result: 'The file has been updated.',
});

/** Five turns per harness that between them use every piece of Markdown the chat can show. */
const SHOWCASE: Array<{ providerId: string; title: string; turns: FakeTurn[] }> = [
  {
    providerId: 'claude',
    title: 'Markdown tour: totals and rounding',
    turns: [
      {
        user: 'Why do customers see totals like `$29.990000000000002`?',
        tool: readFile('src/cart.ts', 'export const total = (items: number[]) => items.reduce((a, b) => a + b, 0);'),
        assistant: [
          '# Floating point, not a bug in the cart',
          '',
          'Prices are added as **binary floats**, and `0.1 + 0.2` is *not* exactly `0.3`. The cart is ~~broken~~ fine; the *display* is wrong.',
          '',
          '## What happens',
          '',
          '1. `total()` sums the prices as numbers',
          '2. The sum carries a tiny error, like `29.990000000000002`',
          '3. The template prints it as is',
          '',
          '> Never keep money in floats. Keep **cents** in integers and format at the edge.',
          '',
          'More on this: [What Every Programmer Should Know About Floating-Point](https://floating-point-gui.de/).',
        ].join('\n'),
      },
      {
        user: 'Show me the fix.',
        tool: edit('src/cart.ts', 'reduce((a, b) => a + b, 0)', 'reduce((a, b) => a + Math.round(b * 100), 0) / 100'),
        assistant: [
          'Here is the change in `src/cart.ts`:',
          '',
          '```diff',
          '-export const total = (items: number[]) => items.reduce((a, b) => a + b, 0);',
          '+export const total = (items: number[]) =>',
          '+  items.reduce((cents, price) => cents + Math.round(price * 100), 0) / 100;',
          '```',
          '',
          'And the formatter, used only where the total is shown:',
          '',
          '```ts',
          "export const formatMoney = (value: number, currency = 'USD') =>",
          "  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value);",
          '```',
        ].join('\n'),
      },
      {
        user: 'Compare the options before we commit.',
        assistant: [
          '### Options',
          '',
          '| Approach | Precision | Effort | Verdict |',
          '| :--- | :---: | ---: | --- |',
          '| Round on display | ✗ | 5 min | hides the bug |',
          '| Integer cents | ✓ | 1 h | **recommended** |',
          '| `decimal.js` | ✓ | 2 h | overkill for a shop |',
          '',
          'Integer cents win: exact, fast and no new dependency.[^1]',
          '',
          '[^1]: Stripe and most payment APIs take amounts in cents too.',
        ].join('\n'),
      },
      {
        user: 'What is left to do?',
        assistant: [
          '#### Checklist',
          '',
          '- [x] Sum in integer cents',
          '- [x] Format with `Intl.NumberFormat`',
          '- [ ] Migrate stored prices',
          '  - [ ] products table',
          '  - [ ] past orders',
          '- [ ] Remove the old `toFixed(2)` calls',
          '',
          '---',
          '',
          'Run the tests with `npm test`.',
        ].join('\n'),
      },
      {
        user: 'Run the tests.',
        tool: bash('npm test', '✔ empty cart totals 0\n✔ sums prices in cents\n✔ formats dollars\n\nℹ tests 3\nℹ pass 3\nℹ fail 0'),
        assistant: 'All **3 tests** pass ✅. The fix is ready for review.',
      },
    ],
  },
  {
    providerId: 'codex',
    title: 'Markdown tour: discount codes',
    turns: [
      {
        user: 'Add a discount code field to the checkout.',
        tool: readFile('src/checkout.ts', "import { total } from './cart';\n\nexport const checkout = (items: number[]) => ({ total: total(items) });"),
        assistant: [
          '## Plan',
          '',
          '- Accept an optional `code` in `checkout()`',
          '- Look it up in a small table of codes',
          '  - unknown code → an error the form can show',
          '  - expired code → the same error, no hints',
          '- Apply the discount **before** taxes',
        ].join('\n'),
      },
      {
        user: 'Write it.',
        tool: edit('src/checkout.ts', 'export const checkout', 'export const checkout = (items: number[], code?: string)'),
        assistant: [
          '```ts',
          "import { total } from './cart';",
          '',
          'const CODES: Record<string, number> = { WELCOME10: 0.1, VIP25: 0.25 };',
          '',
          'export function checkout(items: number[], code?: string) {',
          '  const rate = code ? CODES[code.toUpperCase()] : 0;',
          "  if (rate === undefined) throw new Error('Unknown discount code');",
          '  return { total: total(items) * (1 - rate) };',
          '}',
          '```',
          '',
          'Codes live in `CODES` for now; move them to the database once marketing needs to edit them.',
        ].join('\n'),
      },
      {
        user: 'How does the API look from the outside?',
        assistant: [
          'Request:',
          '',
          '```json',
          '{ "items": [19.99, 10], "code": "WELCOME10" }',
          '```',
          '',
          'Response:',
          '',
          '```json',
          '{ "total": 26.99, "discount": { "code": "WELCOME10", "rate": 0.1 } }',
          '```',
          '',
          '| Status | When |',
          '| --- | --- |',
          '| `200` | valid or no code |',
          '| `422` | unknown or expired code |',
        ].join('\n'),
      },
      {
        user: 'Check the edge cases.',
        tool: bash('node --test', '✔ no code\n✔ lower-case code\n✖ code with spaces\n\nℹ pass 2\nℹ fail 1'),
        assistant: [
          'One case fails: a code typed as ` welcome10 ` with spaces.',
          '',
          '> **Fix:** trim the code before the lookup.',
          '',
          '```diff',
          '-  const rate = code ? CODES[code.toUpperCase()] : 0;',
          '+  const rate = code ? CODES[code.trim().toUpperCase()] : 0;',
          '```',
        ].join('\n'),
      },
      {
        user: 'Summarise for the PR.',
        assistant: [
          '**Discount codes at checkout**',
          '',
          '1. `checkout()` takes an optional code',
          '2. Codes are trimmed and case-insensitive',
          '3. Unknown codes return `422`',
          '',
          '- [x] Tests: 3 of 3 pass',
          '- [ ] Docs: add the codes to the README',
          '',
          '_Reviewed by Codex — no breaking changes._',
        ].join('\n'),
      },
    ],
  },
  {
    providerId: 'agy',
    title: 'Markdown tour: faster search',
    turns: [
      {
        user: 'Search takes two seconds. Find out why.',
        tool: bash('node --cpu-prof scripts/search.js', 'Wrote CPU profile: search.cpuprofile\n  92% Array.prototype.sort\n   5% String.prototype.includes'),
        assistant: [
          '# Search is slow because it sorts on every key press',
          '',
          'The profile is clear: **92 %** of the time goes to `Array.prototype.sort`.',
          '',
          '```text',
          '92%  Array.prototype.sort',
          ' 5%  String.prototype.includes',
          ' 3%  everything else',
          '```',
        ].join('\n'),
      },
      {
        user: 'What would you change?',
        assistant: [
          '## Two changes',
          '',
          '1. **Sort once**, when the catalogue loads',
          '2. **Debounce** the input by 150 ms',
          '',
          '```ts',
          'const sorted = [...products].sort(byName);',
          '',
          'export const search = debounce((query: string) =>',
          '  sorted.filter((p) => p.name.toLowerCase().includes(query.toLowerCase())), 150);',
          '```',
          '',
          '> Debouncing alone would hide the problem on fast machines and keep it on slow ones.',
        ].join('\n'),
      },
      {
        user: 'Measure before and after.',
        tool: bash('node scripts/bench.js', 'before: 1 980 ms\nafter:     41 ms'),
        assistant: [
          '| Catalogue | Before | After | Speed-up |',
          '| :--- | ---: | ---: | ---: |',
          '| 1 000 items | 180 ms | 4 ms | ×45 |',
          '| 10 000 items | 1 980 ms | 41 ms | **×48** |',
          '| 100 000 items | 24 s | 0.5 s | ×48 |',
        ].join('\n'),
      },
      {
        user: 'Is there anything else in the hot path?',
        assistant: [
          'Small things, in order of payoff:',
          '',
          '- Lower-case the names once, not per query',
          '- Use `Intl.Collator` for names with accents (*café*, *Ångström*)',
          '- ~~Web Worker~~ — not needed after the fix',
          '',
          'A shell one-liner to find other sorts in render paths:',
          '',
          '```bash',
          'rg -n "\\.sort\\(" src | grep -v test',
          '```',
          '',
          '```python',
          '# The same benchmark in Python, for the data team',
          'import time',
          'start = time.perf_counter()',
          'sorted_items = sorted(items, key=str.lower)',
          'print(f"{(time.perf_counter() - start) * 1000:.1f} ms")',
          '```',
        ].join('\n'),
      },
      {
        user: 'Ship it.',
        tool: bash('git commit -am "Search: sort once, debounce input" && git push', '[main 3f2a9c1] Search: sort once, debounce input\n 2 files changed, 14 insertions(+), 6 deletions(-)'),
        assistant: [
          'Pushed `3f2a9c1` to `main`. 🚀',
          '',
          '---',
          '',
          '**Result:** search answers in **41 ms** instead of ~2 s. See https://example.com/perf for the dashboard.',
        ].join('\n'),
      },
    ],
  },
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
  mixed: {
    title: 'All harnesses',
    description: 'Chats with Claude Code, Codex and Antigravity side by side, each in its own theme.',
    appearance: { ownStyle: ['claude', 'codex', 'agy'] },
    build(world) {
      seedWorkspace(world);
      allReady(world);
      onboarded(world);
      const read = { name: 'Read', args: { file_path: 'src/checkout.ts' }, result: 'export const checkout = …' };
      const tests = { name: 'Bash', args: { command: 'npm test' }, result: '12 passed' };
      seedThreads(
        world,
        (
          [
            ['claude', 'Round the checkout total', 'Customers see totals like $29.990000000000002. Why?', read, LONG_REPLY],
            ['codex', 'Discount code field', 'Add a discount code field to the checkout.', tests, 'Added the field and its check in `src/checkout.ts`.\n\n- An unknown code shows an error under the field\n- A valid code updates the total at once\n\nAll **12 tests** pass. The rules are described in [the docs](https://example.com).'],
            ['agy', 'Why is search slow?', 'Search takes two seconds. Find out why.', read, 'The list is sorted on every key press. Sort it once in `src/cart.ts`:\n\n```ts\nconst sorted = [...items].sort(byName);\n```\n\n1. Move the sort out of the search\n2. Wait 150 ms after the last key'],
            ['codex', 'Review the payments PR', 'Review the payments branch for bugs.', read, LONG_REPLY],
            ['claude', 'Cart tests', 'Write tests for the cart.', tests, 'Three tests cover an empty cart, one item and rounding.'],
            ['agy', 'Refund emails', 'Send an email after a refund.', tests, 'Refunds now send an email. The template is in `src/mail.ts`.'],
            ['claude', 'Upgrade to Node 24', 'Can we move to Node 24?', undefined, 'Yes. Nothing in the project depends on removed features.'],
            ['codex', 'Rename checkout to placeOrder', 'Rename checkout() to placeOrder().', tests, 'Renamed in two files.'],
            ['agy', 'Dark mode for the shop', 'Add a dark mode.', undefined, 'The colours moved to CSS variables, and the shop now follows the system setting.'],
          ] as const
        ).map(([providerId, title, user, tool, assistant], i) => ({
          providerId,
          title,
          ageMinutes: 4 + i * 170,
          turns: [{ user, tool, assistant }],
        })),
      );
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
  showcase: {
    title: 'Themes showcase',
    description: 'A chat per harness in its own theme, ten messages each with every piece of Markdown.',
    appearance: { ownStyle: ['claude', 'codex', 'agy'] },
    build(world) {
      seedWorkspace(world);
      allReady(world);
      onboarded(world);
      seedThreads(world, SHOWCASE.map((chat, i) => ({ ...chat, ageMinutes: 3 + i * 45 })));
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
