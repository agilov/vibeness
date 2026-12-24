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

### What Web DevTools does for you

- It opens **where you left it**: side, width, folded or hidden, also after a restart.
- **Pick an element**, and the agent gets the file and line that wrote it, and where the components around
  it are used (React).
- **Under every answer that changed files** there is a list of them with the differences, and **Undo**. It
  works from two snapshots in git, before and after the answer, so it sees everything that changed in the
  project meanwhile, also by somebody else. Later changes in other places of the same files stay; if they
  are in the same place, nothing is touched.
- The **World** tool shows whether the core runs your code, and restarts the window, the core or DevTools.
- The agent has `page_wait_for_update`: it waits until page and core run the new code, and reports errors.

For a look at any screen without touching your window, `bun run shot` takes pictures in a fake world of its
own, built from the code on disk:

```bash
bun run shot                                             # list of screens and scenarios
bun run shot --screen tasks                              # every step of that screen
bun run shot --scenario mixed --click "Discount code field" --light --size 1000x700
```

### Take a chat with you

In the menu of a chat in Vibeness, choose **Copy link** and paste it into the empty message box of Web
DevTools. The same session goes on there, in its own folder, and can be picked up in Vibeness again: whoever
gets the next message first reads what was said elsewhere. Claude Code and Codex only, one place at a time.

### Changing the app while it runs

You can work on Vibeness from inside `bun run dev` or `bun run tauri:dev` all day. What happens after a change:

| Changed | What happens |
| --- | --- |
| `apps/desktop/src/ui`, `packages/ui` | The page updates at once. |
| `apps/desktop/src/server`, `packages/protocol`, `packages/agent-core` | The core restarts as soon as no agent and no terminal command is running in the app. |
| `apps/desktop/src-tauri` | `tauri dev` builds and opens the window again. Chats go on. |
| `vite.config.ts`, `apps/desktop/dev/vite-worlds.ts`, `packages/devtools` (after its build) | Nothing, until `bun run world restart ui`. This ends the turn of the Web DevTools agent. |
| `apps/desktop/scripts`, the rest of `apps/desktop/dev`, `packages/testkit` | Nothing, until you start `bun run dev` again. |

The core runs from a bundle, not from the sources (`apps/desktop/dev/core-runner.ts`). Code that does not
build or start leaves the last good core running, and the badge says that the new code is broken. A core
that crashes is started again. Pages stay open and signed in.

`bun run world status` shows under `core` whether the app runs the code on disk, and if not, why.
`bun run world restart` does not wait for agents. Open shells close with every restart of the core.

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
- Anything an agent can do to a chat, such as crashing or going on after Stop: add it to
  `packages/testkit/src/session-scenarios.ts`. The desktop and Web DevTools both run it.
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
