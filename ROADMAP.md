# Vibeness Roadmap

## Post-Feature Polish & Engineering Milestones

### 1. Deep Performance Audit & Stress Testing (Every Corner of the App)
> Scheduled after core features are complete.

- **Chat & Thread Switching Latency**:
  - Profile and benchmark switching across short (5 msgs), medium (50 msgs), and mega-threads (200–1000+ msgs, 500+ tool calls, multi-MB snapshots).
  - Paginated/tail-only SSE snapshots (send only the latest window over SSE initially; fetch older pages on demand instead of streaming 2.5MB+ JSON payloads).
  - Virtualized message list with smooth scroll anchoring & zero jank during high-frequency token streaming.
- **Markdown & Rich Content Stress Testing**:
  - Benchmark complex Markdown: massive code blocks with syntax highlighting, wide GFM tables, deeply nested lists, math/LaTeX, inline diffs, and streaming partial Markdown without re-parsing completed blocks.
  - Memoize completed message ASTs/renders so streaming tokens only touch the active tail block.
- **Server & Disk I/O**:
  - Background worker / async streaming JSONL parsing for CLI & Desktop session discovery (zero event-loop blocking even with 1,000+ local sessions).
  - Profile switching, workspace `fs.watch` lifecycle, and model-probe concurrency.
- **UI Responsiveness & Memory**:
  - Audit re-renders across sidebar, composer, model picker, Tools popover, and terminal drawer (`xterm.js` buffer limits).
  - Automated stress-test suite with synthetic fixtures (tiny / medium / huge / tool-heavy / markdown-heavy threads) + FPS & memory budgets.

### 2. Typography & Visual Polish Pass
- Finalize chat typography, inline code pill contrast across all dark & light themes, and micro-animations.
- Native macOS Tauri window verification (`bun run tauri:dev` & production `.app`/`.dmg` packaging).

### 3. Agent-Driven Harness & Environment Sync Across Hosts
> Philosophy: **Simple software + clear prompt = powerful feature** (avoid building a complex brittle sync/diff engine for dotfiles & harness configs).
- Instead of writing a heavy config analyzer/merger, ship a clean **Sync with Agent** workflow/prompt explaining the host topology (`Profile` + `Host` paths, global `CLAUDE.md`/`AGENTS.md`, skills, MCP configs, host-specific overrides).
- The agent inspects the source/target host configs, diffs them intelligently, preserves machine-specific tweaks (OS, paths, systemd/local services), and adapts skills/instructions automatically.
- Keep `Profile` and `Host` cleanly separated in data models and reuse the E2EE transport so the agent can seamlessly coordinate across hosts.
