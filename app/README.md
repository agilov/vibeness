# Vibeness

The architecture of [docs/FEATURES.md](../docs/FEATURES.md).
It writes only to `dist/` and temporary folders; the app has a home of its own.

```bash
bun run dev          # with Web DevTools in it, on http://127.0.0.1:1520/#dev. `--window` opens the window of the application
bun run app --open   # Vibeness.app in dist/app, with the home ~/.vibeness (or VIBENESS_HOME)
bun run shot         # pictures of every screen, in a home of its own: `bun run shot welcome tasks --light`
bun run pack --version 1.2.0 --dev   # a release as one signed file, with latest.json, in dist/pack
bun run server:pack --version 1.2.0   # what servers download, in dist/server-pack. `bun run app --pack` makes it, too
bun run devtools   # the package of Web DevTools in dist/devtools-package. Nothing is published
bun run typecheck
bun run test
bun run real claude haiku        # with the real agent: uses your login and a little of your limit
bun run real:work claude haiku   # what it does, and what it may not do for pages
bun test/real-fork.ts claude haiku   # forks, a question beside a chat, going back
bun test/real-delegate.ts claude codex   # one agent hands work to another one
bun run real:install             # the installer for servers, in containers: `ubuntu`, `alpine`, `systemd`, `arm64`, `x64`
```

`pack` signs with a key of this checkout (`--dev`), or with one of yours: `bun run pack --new-key ~/keys/vibeness.pem`, then
`--key` or `VIBENESS_RELEASE_KEY`. `app` builds the public half of that key into the program, which takes releases of nobody
else. To try an update, serve `dist/pack` on this computer and enter the address under Settings → Updates.

`curl -fsSL https://vibeness.app/install.sh | bash` puts Vibeness on a server with Linux and starts it as a service; `/vibe` in a chat has an agent do that
over SSH, with the same script. What it does and how it is told of other addresses is at its top (`apps/site/public/install.sh`).

A server without a window, for desktops from outside: `vibeness --serve --release <folder> [--direct https://…]`. In another terminal,
`vibeness relay <link>` tells it the relay of the user, `pair` shows a link that lets one device in (Settings → Remote hosts), and `devices` and
`revoke <device>` do what they say. `bun test/real-server.ts` sets up servers in containers of Docker.

A server that is reached from the internet can be the relay itself: `vibeness relay here http://<its address>:1530` has the service that runs there do that,
too, and shows the link that goes into Vibeness under Settings → Remote hosts. `vibeness relay here off` ends it. The port has to be open in the firewall.
An agent does all of it when the user asks for that; the usual way is Cloudflare, on that page.

`bun run server` builds a program for Linux that needs no
Bun, with a release and a unit for systemd, into `dist/server`, for whoever wants to set it up by hand.

`dev` turns every change in `src`, `features` and `packages/ui` into a release and changes the core under the open window. Its data is in
`~/.vibeness-dev`, so the application can be open beside it, and its agents are the real ones. Web DevTools in it work on this repository: pick
an element, and the agent hears the file and the line. They keep the code they have begun with, so a mistake does not take away the chat in which it
is put right. The tool **Development** in them (`.vibeness/features/dev`) says whether the code on disk runs, takes the new Web DevTools, and opens a
sandbox in the browser. `⌘R` loads the page again. A change of `scripts/dev.ts`, of `src/devtools/{proxy,start}.ts` or of `shell/` needs a new start.

In the sandbox and in tests, a pretended agent does what a message says: `count 300 20`, `ask`, `tools`, `tool notes_add {"text":"hi"}`, `context`, `remember`,
`crash`, `plan`, `show <markdown>`, `edit src/a.ts`, `run make`, `team` (subagents), `look` (with a pasted picture), `blocks` (what the agent was sent).

```text
src/kernel     points, cells, scopes, the loader: no platform, no chats
src/base       chats as journals, agents, clients and rights, features, HTTP
src/program    what holds the port and the agents, and changes cores
src/hosts      other computers: letting devices in, reaching a server, bringing it to a version
src/platform   building features with Bun or with Vite
src/sdk        what features import
src/window     the window without its content
shell/         the application around it (Tauri): starts the program and shows its page
src/devtools   the Vite plugin; page/ is what it puts into the page
features/      everything the user sees
products.json  which features make the desktop, and which the panel
```
