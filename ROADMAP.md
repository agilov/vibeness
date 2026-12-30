# Vibeness Roadmap

## Next

What the site was meant to say on Dec 29, 2026, and Vibeness cannot do yet. When one of these is there, the words on vibeness.app change with it.

- **Agents of different makers work together directly.** Today a chat can go on with another agent, which is told the end of what was said. Missing: they
  ask and answer each other while both are at work, and the user sees it.
- **Subagents on other devices and remote hosts, in parallel.** Today chats run on servers, and tasks on this computer only. Missing: tasks and their
  copies of the repository on a host, and their results back here.
- **Clever delegation to subagents of other vendors.** Today an agent proposes a task for another one, and the user starts it. Missing: it knows what each
  is good at and what is left of its limits, and starts it by itself within bounds that the user has set.
- **Run a command right from the chat**, as Claude does. A block with a shell command in an answer gets a *Run* button beside *Copy*. It runs in the
  built-in terminal, in the folder of the chat (on its host, if it has one), where the user can answer a question of the command, such as a one-time
  code. When it ends, the command, its output and its exit code go into the chat as context, and the agent goes on from there. To decide: only the user
  presses *Run*; what was typed in is never sent; long output is cut; and what happens in Web DevTools, where there may be no terminal.
- **The chat as good as those of Claude and Antigravity.** What they have and Vibeness lacks, in order: [docs/CHAT.md](docs/CHAT.md).

Smaller:

- Choosing a folder: in the application with the dialog of the system (Finder), beside the recent folders. The list of our own stays for the browser and for folders
  on a host, where the system cannot look.
- Chat: a button that copies a block of Markdown in an answer, such as a prompt for another agent, as its source and not as it is shown.
- Dictation: choose the language (now that of the system), and record sound where nothing writes it down.
- Web DevTools: tools that import code and packages of the project; a command to install an agent, and not only a link; the proxy under Bun on Linux,
  see "Not solved" in [docs/FEATURES.md](docs/FEATURES.md).
- The application: a certificate of Apple, updates from inside, Intel Macs, Windows and Linux, see [docs/RELEASE.md](docs/RELEASE.md).
- Files of removed chats stay on the disk.

---

> Written for the first Vibeness, which is gone (tag `old-app`). The decisions still hold; names of files are those of then.

## Post-Feature Polish & Engineering Milestones

### 1. Deep Performance Audit & Stress Testing (Every Corner of the App)
> Scheduled after core features are complete.

- **Chat & Thread Switching Latency**:
  - Profile and benchmark switching across short (5 msgs), medium (50 msgs), and mega-threads (200–1000+ msgs, 500+ tool calls, multi-MB snapshots).
  - Done: the window gets the last 40 messages and asks for earlier ones; answers are sent as changes (an answer after 150 tool calls went from 814 MB to 0.6 MB). See `message-stream.ts`.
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
- `.app` and `.dmg` build and run, see [docs/RELEASE.md](docs/RELEASE.md). Left: signing, other systems, updates.

### 3. Agent-Driven Harness & Environment Sync Across Hosts
> Philosophy: **Simple software + clear prompt = powerful feature** (avoid building a complex brittle sync/diff engine for dotfiles & harness configs).
- Instead of writing a heavy config analyzer/merger, ship a clean **Sync with Agent** workflow/prompt explaining the host topology (`Profile` + `Host` paths, global `CLAUDE.md`/`AGENTS.md`, skills, MCP configs, host-specific overrides).
- The agent inspects the source/target host configs, diffs them intelligently, preserves machine-specific tweaks (OS, paths, systemd/local services), and adapts skills/instructions automatically.
- Keep `Profile` and `Host` cleanly separated in data models and reuse the E2EE transport so the agent can seamlessly coordinate across hosts.

### 4. Vibeness MCP: Agents That Know Their Surroundings
> Direction agreed on 2026-12-23, not scheduled. Every harness that runs in Vibeness gets a `vibeness` MCP server, limited to the active profile.

**Decided**
- All logic lives in the core, including connections to hosts. The UI only shows things and takes input.
- Each ability has a switch in the profile. A journal records who asked for what and when.
- Chats of websites (guest access) never get this MCP.
- No one-time links for secrets.

**Chats of other harnesses** — done, in the first Vibeness
- Overview (projects, recent and running chats, one line each) → search (short excerpts with ids) → read a range. Every answer has a size limit and says how to get more. Tool output only on request.
- Text from other chats is data, not instructions.

**What Vibeness knows about harnesses, models and hosts**
- **Done for versions, models, efforts, modes and commands**, see `harness-info.ts`. Left: input types, limits, model facts, hosts.
- The core collects everything a harness offers by itself and keeps it on disk: version, sign-in state, models, efforts, modes, commands, input types, limits. It answers from the cache at once. Every chat refreshes it for free; in the background the core only asks for the version, at start and every two hours, and starts a harness when that has changed or the data is a week old.
- Only official ways: no private APIs with the harness's own sign-in. Unknown stays "unknown".
- Warm processes are separate from the cache: start a harness when it is picked in a new chat, not all of them all the time. Checked on 2026-12-23: starting a harness spends no tokens; Claude Code and Codex leave no session, but Antigravity leaves an empty conversation each time, hence the rare refresh.
- Model facts (input types, context, price) come from a public catalogue such as `https://models.dev/api.json` (7 MB: the core fetches it, agents never do). What a model is good at: a short card with sources, written once per new model by an agent. Cards ship with Vibeness; a local agent only fills the gaps.
- Hosts: measured hardware plus notes from the person ("the GPU box").

**Task tracker**
- Done, on one host: task = order + scope + chat + result, each in its own working copy, merged by the user. See `app/features/tasks`. Use it on Vibeness itself for a week before adding epics, checklists or anything below.
- Epic (optional) → task → checklist (optional, plain items). No other nesting.
- Available to agents of all harnesses on all hosts of the profile. A task may belong to an agent, a harness on a host, or a person.
- Giving a task to an agent opens a visible chat linked to the task; the result and files come back to the task. The person can stop it. Agents may create tasks, but starting other agents has a depth and budget limit.
- An agent claims a task for a limited time, so two never work on the same one and a crashed one does not block it.
- **Where it lives.** One host: the tracker is local. Several hosts: a task stays on its host until it is shared, i.e. given to an agent on another host or put into a shared epic or project. Shared tasks go through the relay of the user, so a server gets its task while the desktop is asleep.
- The relay keeps shared tasks encrypted, like what goes through it: it sees ids, versions and times, not titles or text. Needs a key shared by the hosts of a profile, and removing a host must change that key. The relay stores no content today, so this is a new part.
- Files go to an inbox folder of the task, never to an arbitrary path.

**Secrets**
- One vault per profile, encrypted, with the key in the system keychain. Approval by the system (Touch ID) that an agent cannot give itself. Today's `secrets.json` is plain text and readable by agents.
- **Decided: the agent gets a placeholder, and a local proxy in the core puts the real value into the request**, as Docker Sandboxes and Infisical Agent Vault do.
  - Programs are given another address: `http://127.0.0.1:<port>/<service>` instead of the API, through the setting or variable they have for it. The proxy opens the HTTPS connection itself, so no certificates are needed. Tried with wrangler on 2026-12-23: `CLOUDFLARE_API_BASE_URL` and a placeholder token reached a local proxy, which swapped the token.
  - Vibeness knows the settings of common tools and SDKs and sets them for the agent's processes. For the rest the agent calls the local address with curl, or runs one approved command (below).
  - Not now: intercepting all traffic with `HTTPS_PROXY` and an own certificate. Return to it only if important tools cannot change their address.
  - Every chat has its own placeholders; they stop working when it is closed.
  - Each service has a fixed destination that the agent cannot change. The value goes only into the authorization header, never into the body or the address, or the agent could post the placeholder somewhere and read the key back.
  - Redirects to other domains never carry the value, and it is removed from responses.
  - Each host runs its own proxy. A value sent from another host is kept in memory for as long as the approval lasts and is not written to disk.
  - Work without the person needs approvals given in advance: secret, service, actions, period.
- SSH: a small agent that signs with keys from the vault and asks the person. Use the system or 1Password agent when there is one.
- What a proxy cannot do (database passwords, request signing such as AWS, publishing with one-time codes): run one approved command with the secret in its environment and mask it in the output.
- Files: `.env` holds placeholders or test keys. The real value is written only when the person insists, never into files tracked by git.
- The approval names the secret, the agent and chat, the reason, the exact command or domain, and how long it lasts. It is bound to all of these, so a changed request asks again.
- The proxy hides the key, not the power it gives: reading may be allowed for longer, changes ask each time.
- Without a sandbox the agent runs as the same user. The vault must not trust "a local process"; full protection also needs the agent isolated from the vault.
- Between hosts a secret is encrypted for the receiving host. Prefer keys made for that host over copies.

**Known obstacles**
- Connections to remote hosts live in the UI (`apps/desktop/src/ui/host-transport.ts`), and hosts do not know each other.
- Only context usage is known today, not account limits.

**Suggested order**: harness information in the core (useful at once: new chats switch instantly) → MCP server with a token per chat, and chats → host connections in the core → task tracker (local, then shared) → secrets (vault and approved commands, then the proxy, then SSH).
