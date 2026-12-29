# Vibeness

One app for coding agents. Bun workspaces: `next` (the application, the program behind it and Web DevTools), `packages/ui`
(the design system), `apps/site` (vibeness.app). The first Vibeness is gone from here: the tag `old-app` has it.

- Read [next/README.md](next/README.md) first, and [docs/FEATURES.md](docs/FEATURES.md) for the architecture and its rules.
- Check a change: `bun run typecheck`, `bun run test`. In `next/`, `bun run test <suite>…` runs some of the suites.
- To try the app without touching the user's data, use `bun run shot` (pictures of every screen, in a home of its own), or start it
  with another `VIBENESS_NEXT_HOME`. The user's own data is in `~/.vibeness-next`.
- The user may work in the running app or in `bun run dev`: never stop either, and never start a second one on its port.
- Do not add test branches to the product. Fake the surroundings instead: `next/test/help.ts` and `next/test/fake-agent.mjs`.
  See [docs/TESTING.md](docs/TESTING.md).
- Styles: read [docs/THEMES.md](docs/THEMES.md) before changing CSS. Colours, sizes and radii come from
  tokens; a theme never moves anything.
- What features may use is public for ever, see [docs/FEATURES.md](docs/FEATURES.md) and [docs/HUB.md](docs/HUB.md). Run
  `bun run --cwd next api` after a change of `next/src/sdk`, and never change `next/test/museum` once it is sealed.
