# Contributing to Vibeness Web DevTools

Thanks for your interest in contributing to **Vibeness Web DevTools**!

## Development Setup

```bash
bun install               # from the monorepo root
bun run dev:web-devtools
```

Open `http://localhost:5173`, click the Vibeness Web DevTools crystal icon in Vite DevTools (or press `⌘.` / `Ctrl+.`), and start hacking.

## Repository Structure

- `src/core/` — Framework-agnostic ACP client, thread registry, live page MCP server, tools manager, and local security guards (zero Vite dependency).
- `src/vite/` — Thin Vite plugin adapter (`vibenessWebDevtools()`) and host-page floating shell / DOM picker.
- `src/panel/` — Isolated React 19 chat + Tools panel UI and `virtual:vibeness-web-sdk`.
- `playground/` — Local demo React app.
- `.vibeness/web-devtools/shared/` — Example shared project tools.
- `tests/e2e/` — Playwright specs and shared helpers. The scriptable fake agent comes from `packages/testkit`.

## Verification

Before opening a pull request, make sure typecheck, build and E2E tests pass (the standalone-proxy spec uses the built panel, so build first):

```bash
bun run typecheck
bun run build:web-devtools
bun run test:e2e
```
