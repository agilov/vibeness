# Vibeness

Bun workspaces monorepo: `apps/desktop` (Tauri + Bun core + React UI), `apps/relay`,
`packages/{protocol,ui,devtools,cli,testkit}`.

- Check a change: `bun run typecheck`, `bun run test`, `bun run build && bun run test:e2e:chromium`.
- To try the app without touching the user's data, switch it to the fake world: `bun run world fake`
  (needs a running `bun run dev`). Go back with `bun run world real`. Scenarios: `bun run world list`.
- Do not add test branches to the product. Fake the surroundings in `packages/testkit` instead.
  See [docs/TESTING.md](docs/TESTING.md).
- Styles: read [docs/THEMES.md](docs/THEMES.md) before changing CSS. Colours, sizes and radii come from
  tokens; a theme never moves anything.
