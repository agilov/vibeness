<p align="center">
  <a href="https://github.com/agilov/vibeness">
    <img src="./assets/vibeness-web-devtools-logo.svg" width="84" height="84" alt="Vibeness Web DevTools logo" />
  </a>
</p>

<h1 align="center">Vibeness Web DevTools</h1>

<p align="center">
  <strong>Vite DevTools for the agentic age.</strong><br />
  Self-crafted tools &amp; in-page AI chat powered by your local CLI harness over ACP.
</p>

<p align="center">
  <a href="#quick-start">Quick Start</a> ·
  <a href="#writing-tools">Writing Tools</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="./SECURITY.md">Security</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.0.1--alpha-a78bfa?style=flat-square" alt="Alpha 0.0.1" />
  <img src="https://img.shields.io/badge/vite-8%2B-41d1ff?style=flat-square&logo=vite&logoColor=white" alt="Vite 8+" />
  <img src="https://img.shields.io/badge/runtime-Node%2020%2B%20%7C%20Bun-f472b6?style=flat-square" alt="Node 20+ | Bun" />
  <img src="https://img.shields.io/badge/protocol-ACP%20%2B%20MCP-8b5cf6?style=flat-square" alt="ACP + MCP" />
  <img src="https://img.shields.io/badge/license-MIT-34d399?style=flat-square" alt="MIT License" />
</p>

---

## Why Vibeness Web DevTools?

Every web project accumulates bespoke debugging chores: switching themes, mocking subscription tiers, seeding local test data, testing mobile breakpoints without losing React state, or inspecting live DOM elements.

**Vibeness Web DevTools** turns your Vite dev server into a **programmable control deck** powered by your local AI coding agent:

- **Agent-crafted `.vibeness/devtools/` tools** — Ask in chat (*"make a tool to switch user plans"* or `/vibe`) and the agent writes a typed `.tool.tsx` (+ optional `.server.ts` Node action) that hot-reloads straight into your Tools deck with zero page reload.
- **Local vs. Shared by design** — `.vibeness/devtools/local/` is gitignored for personal hacks; `.vibeness/devtools/shared/` is committed for the whole team. Flip any tool between `local` and `shared` in one click.
- **Built-in Live Page MCP (`vite-page`)** — Your agent sees the exact tab you're looking at, reads DOM/console errors, captures clean screenshots (excluding DevTools overlays), and drives a visible animated cursor across your app — no external headless browser needed.
- **Isolated, Dockable & Crash-Proof** — Runs inside an isolated `iframe` outside your app's `#root`, surviving React crashes and `⌘R` reloads. Dock it left/right (squeezing page content cleanly) or float it; fold into a compact crystal (`⌘.` / `Ctrl+.` / `Esc` / double-click header). Zero React peer dependency — works in React, Vue, Svelte, Solid, and Vanilla projects via the pre-built standalone panel.
- **Full ACP Chat Experience** — Powered by the [Agent Client Protocol](https://agentclientprotocol.com/) with **Claude Code**, **Codex**, and **Antigravity** out of the box (including guided onboarding, model & reasoning effort controls, and smart rate/context-limit recovery), multi-thread conversations persisted across restarts, inline DOM element chips (`⌘+Click` multi-select), one-click **page & area screenshots**, `@file` mentions, `/` slash-command autocomplete, voice notes, queued messages, and live plan checklists.
- **Works With or Without Vite (Node.js & Bun)** — Drop into `vite.config.ts`, or run the standalone CLI proxy (`npx @vibeness/devtools --proxy http://localhost:3000` / `bunx @vibeness/devtools --proxy http://localhost:3000`) in front of Next.js, Webpack, Rails, Go, or any local dev server.

---

## Quick Start

### Vite Plugin (React, Vue, Svelte, Solid, Vanilla — Node.js or Bun)

```bash
bun add -d @vibeness/devtools
# or: npm install -D @vibeness/devtools
```

Add `vibenessWebDevtools()` to your `vite.config.ts`:

```ts
import { defineConfig } from 'vite';
import { vibenessWebDevtools } from '@vibeness/devtools';

export default defineConfig({
  devtools: { apply: 'serve' },
  plugins: [vibenessWebDevtools()],
});
```

Start your dev server (`bun run dev` or `npm run dev`), click the **Vibeness Web DevTools** crystal in Vite DevTools (or press `⌘.` / `Ctrl+.`), and start building tools.

### Standalone CLI Proxy (Next.js, Webpack, Rails, Go, etc.)

```bash
npx @vibeness/devtools --proxy http://localhost:3000
# or with Bun:
bunx @vibeness/devtools --proxy http://localhost:3000 --port 4173
```

Open `http://localhost:4173` — Vibeness Web DevTools injects its isolated shell, live page MCP, and `.vibeness/devtools/` tools deck right on top of any local server.

> **Production safe:** The Vite plugin uses `apply: 'serve'` — zero bytes are shipped in `vite build`.

---

## Writing Tools

Tools live in `.vibeness/devtools/local/` (gitignored) or `.vibeness/devtools/shared/` (committed):

```tsx
// .vibeness/devtools/shared/page-theme.tool.tsx
import { defineTool, useState } from 'virtual:vibeness-web-sdk';

export default defineTool({
  id: 'page-theme',
  title: 'Page Theme',
  description: 'Toggle the host page color scheme live without reloading.',
  category: 'UI',
  render(ctx) {
    const [theme, setTheme] = useState<'auto' | 'dark' | 'light'>('auto');

    const apply = (next: 'auto' | 'dark' | 'light') => {
      setTheme(next);
      const el = ctx.page.document?.documentElement;
      if (el) el.style.colorScheme = next === 'auto' ? '' : next;
      ctx.log('set_theme', { theme: next });
    };

    return (
      <ctx.ui.Row gap={6}>
        {(['auto', 'dark', 'light'] as const).map((m) => (
          <ctx.ui.Button key={m} variant={theme === m ? 'primary' : 'default'} onClick={() => apply(m)}>
            {m}
          </ctx.ui.Button>
        ))}
      </ctx.ui.Row>
    );
  },
});
```

Need Node.js / database / filesystem access? Add a sibling `*.server.ts` file and call it via `ctx.server.call('myAction', payload)` — Vite loads it via `ssrLoadModule` with instant HMR.

---

## Chats From the Vibeness App

A chat with Claude Code or Codex can move between the Vibeness app and Web DevTools on the same computer. In the menu
of the chat in Vibeness choose **Move to Web DevTools** and paste the copied link into the empty message field here.
**+** → **Move to Vibeness** takes it back. A chat is in one place at a time.

## Window Buttons Over the Page

In a desktop shell that draws its title bar over the page (Electron, Tauri, an installed web app), the
window's own buttons sit on top of the page. Docked to that edge, the panel's header keeps clear of them.

Chromium says where they are through `env(titlebar-area-*)`, and the panel reads that by itself. A shell
without it, such as a WebKit one, sets these on the page's root, in CSS pixels from that edge of the page:

```css
:root {
  --window-controls-inset-left: 70px; /* the buttons reach this far from the left edge */
  --window-controls-inset-right: 0px; /* or from the right one, as on Windows */
}
```

Measure them in the shell rather than assume them: they are elsewhere in full screen, or with another
title bar.

---

## Architecture

Vibeness Web DevTools separates the framework-agnostic runtime from the Vite adapter so future adapters (Next.js, Webpack, standalone CLI proxy) share the exact same core:

```
src/
├── core/      # Pure Node.js/Bun: ACP sessions, ThreadRegistry, Live Page MCP, WebToolsManager, HTTP handler, security
├── vite/      # Thin Vite plugin adapter + host floating/dockable shell & DOM picker
├── panel/     # Isolated React 19 Chat + Tools UI (pre-built into dist/panel/) & virtual:vibeness-web-sdk
├── cli.ts     # Standalone CLI proxy (`npx @vibeness/devtools --proxy <url>`)
└── index.ts   # Public library entrypoint
```

---

## Roadmap

- [x] Isolated floating & left/right dockable shell, DOM element chips, page & area screenshots, `@file` mentions, `/` slash autocomplete, voice notes
- [x] Built-in `vite-page` MCP with animated cursor & clean screenshots
- [x] Multi-thread conversations persisted across dev-server restarts (`session/resume` + `session/load`)
- [x] `.vibeness/devtools/{local,shared}` live tool deck with drag-and-drop ordering, reload-free watcher, new-tool notifications & `*.server.ts` RPC
- [x] Per-server ephemeral auth token + Origin/CSRF + path-traversal hardening
- [x] Pre-built standalone panel bundle (zero React requirement for Vue / Svelte / Solid / Vanilla projects)
- [x] Additional ACP providers (`claude-agent-acp`, `codex-acp`, `agy acp`) & universal `config_option` model/effort controls
- [x] Standalone CLI proxy (`npx @vibeness/devtools --proxy http://localhost:3000`) & full Bun runtime support

---

## License

[MIT](./LICENSE) © 2026 Roman Agilov

---

*Vibeness Web DevTools is an independent open-source project and is not affiliated with, endorsed by, or sponsored by Anthropic, OpenAI, or Google.*
