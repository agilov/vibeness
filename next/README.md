# Prototype of the next Vibeness

The architecture of [docs/FEATURES.md](../docs/FEATURES.md) in about as little code as it takes. Not a workspace: the
products do not depend on it, and it writes only to `dist/` and temporary folders.

```bash
bun run dev          # with a fake agent, on http://127.0.0.1:1520/#dev
bun run typecheck
bun run test
```

`dev` turns every change in `src` and `features` into a release and changes the core under the open window.

The fake agent does what a message says: `count 300 20`, `ask`, `tools`, `tool notes_add {"text":"hi"}`, `context`, `remember`, `crash`.
Another agent that speaks ACP: `bun run dev --agent "<command>"`. It then works with your real login, in `/tmp`.

```text
src/kernel     points, cells, scopes, the loader: no platform, no chats
src/base       chats as journals, agents, clients and rights, features, HTTP
src/program    what holds the agents and changes cores
src/platform   building features with Bun or with Vite
src/sdk        what features import
src/window     the window without its content
src/devtools   the Vite plugin and the script in the page
features/      everything the user sees
products.json  which features make the desktop, and which the panel
```
