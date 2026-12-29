# Vibeness

One app for coding agents. Bun workspaces: `app` (the application, the program behind it and Web DevTools), `packages/ui`
(the design system), `apps/site` (vibeness.app). `apps/npm` is what `npx vibeness` runs. The first Vibeness is gone from here: the tag `old-app` has it.

- Read [app/README.md](app/README.md) first, and [docs/FEATURES.md](docs/FEATURES.md) for the architecture and its rules.
- Check a change: `bun run typecheck`, `bun run test`. In `app/`, `bun run test <suite>…` runs some of the suites.
- The user works on Vibeness in `bun run dev`, through Web DevTools in its page. If you are asked from there: call `page_wait_for_update` after your
  edits, then look at the page. The code reaches it by itself.
- To try the app without touching the user's data, use `bun run shot` (pictures of every screen, in a home of its own), or start it
  with another `VIBENESS_HOME`. The user's own data is in `~/.vibeness`.
- The user may work in the running app or in `bun run dev`: never stop either, and never start a second one on its port.
- Do not add test branches to the product. Fake the surroundings instead: `app/test/help.ts` and `app/test/fake-agent.mjs`.
  See [docs/TESTING.md](docs/TESTING.md).
- Styles: read [docs/THEMES.md](docs/THEMES.md) before changing CSS. Colours, sizes and radii come from
  tokens; a theme never moves anything.
- What features may use is public for ever, see [docs/FEATURES.md](docs/FEATURES.md) and [docs/HUB.md](docs/HUB.md). Run
  `bun run --cwd app api` after a change of `app/src/sdk`, and never change `app/test/museum` once it is sealed.
