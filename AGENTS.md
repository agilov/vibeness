# Vibeness

Bun workspaces monorepo: `apps/desktop` (Tauri + Bun core + React UI), `apps/relay`,
`packages/{protocol,agent-core,ui,devtools,cli,testkit}`.

- Check a change: `bun run typecheck`, `bun run test`, `bun run build && bun run test:e2e:chromium`.
- To try the app without touching the user's data, switch it to the fake world: `bun run world fake`
  (needs a running `bun run dev`). Go back with `bun run world real`. Scenarios: `bun run world list`.
- To see a screen, use `bun run shot --screen <name>` or `--scenario <name> --click "<text>"`: it builds the
  code on disk and prints the paths of the pictures. Do not write a temporary test for that.
- The user may work in a running `bun run dev`: never stop it or start a second one on its ports. The core
  takes your server changes by itself when nobody is working in it. Check with `bun run world status`
  (`core.code` must be `current`) before you try them. See [docs/TESTING.md](docs/TESTING.md).
- Do not add test branches to the product. Fake the surroundings in `packages/testkit` instead.
  See [docs/TESTING.md](docs/TESTING.md).
- `packages/agent-core` runs the agent (process, JSON-RPC, handshake, events) for both the desktop and Web DevTools.
  Node APIs only, and nothing about either product. Each has its own chat state in `acp-session.ts`: a fix in one
  usually belongs in the other, so add it to `packages/testkit/src/session-scenarios.ts`, which both run.
- Styles: read [docs/THEMES.md](docs/THEMES.md) before changing CSS. Colours, sizes and radii come from
  tokens; a theme never moves anything.
- `next/`: what features may use is public for ever, see [docs/FEATURES.md](docs/FEATURES.md) and [docs/HUB.md](docs/HUB.md). Run
  `bun run --cwd next api` after a change of `next/src/sdk`, and never change `next/test/museum` once it is sealed.
