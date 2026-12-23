# Testing and development worlds

Vibeness takes everything it knows from its surroundings: agent CLIs from `PATH`, logins and chats
from `HOME`, code from the workspace. A **world** is a set of such surroundings.

- **Real world**: your machine.
- **Fake world**: a sandbox from `packages/testkit` with its own `HOME`, workspace, git checkout and
  scriptable `claude`, `codex` and `agy`. Installers, folder dialogs and network tools are fake too.

The app has no test mode. It runs the same code in both worlds, so tests cover the real harness
detection, process handling and storage.

## Develop Vibeness with Vibeness Web DevTools

```bash
bun run dev                 # start in the real world
bun run dev:fake            # start in the fake world; real data is never opened
bun run dev:fake busy       # …with a scenario
```

The badge at the top of the window shows the current world and opens Web DevTools (also `⌘.`).
Switch worlds with the **World** tool there, or from a terminal:

```bash
bun run world list
bun run world fake signed-out
bun run world harness codex missing
bun run world delay 1500
bun run world break "License expired"
bun run world real
```

```text
browser ─┬─ Vite :1420 ── Web DevTools ── your real agent, edits this repository
         └─ gateway :1421 ─┬─ real core   ~/.vibeness
                           └─ fake core   sandbox in the temp directory
```

Web DevTools does not go through the gateway. Its agent session stays in the real world and
continues while the app underneath is switched. The app keeps separate `localStorage` per world.

In the fake world, send `[help]` in a chat to see what the fake agent can do: stream slowly, ask for
permission, crash, answer with Markdown and so on.

## Tests

```bash
bun run test                # unit tests
bun run build && bun run test:e2e:chromium
bun run --cwd apps/desktop test:e2e --project=webkit
VIBENESS_E2E_BINARY=1 bun run --cwd apps/desktop test:e2e:chromium   # the compiled server
```

Each desktop E2E test gets its own world and core, so tests run in parallel:

```ts
import { expect, test } from '../fixtures';

test.use({ scenario: 'signed-out' });

test('asks to sign in', async ({ app, world }) => {
  await expect(app.page.getByText('claude auth login').first()).toBeVisible();
  world.setHarness('claude', 'ready');
});
```

- New starting state: add it to `packages/testkit/src/scenarios.ts`. Tests, the World tool and the
  CLI pick it up.
- New agent behaviour: add a marker to `packages/testkit/src/fake-agent.mjs`.
- New selector: add it to `VibenessApp` in `apps/desktop/tests/e2e/fixtures.ts`.

## Websites and the relay

`startRelay()` runs the real relay from `apps/relay` on a free port. `GuestClient` is a website with a
guest link that can also misbehave: claim another origin or send any tunnel message. When you add
something a website may do, add an attempt to misuse it to `tests/e2e/app/websites.spec.ts`.

## Sessions open in Claude Code

`new ClaudeCodeSession(world, title)` is a session a person has open in Claude Code next to Vibeness. It
keeps a transcript, is listed among the open sessions and runs the hooks from its settings, like the real
one. See `tests/e2e/app/live.spec.ts`. The formats it copies are not documented by Claude Code: after a
big update, check them against a real session.
