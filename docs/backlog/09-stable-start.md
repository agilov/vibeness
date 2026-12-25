# 9. A start that works, or says what to do

**Wanted:** Vibeness starts reliably. What it can repair, it repairs by itself. What it cannot, it explains: what
is wrong, in one sentence, and one button that does the next step. Most important: setting up a harness, keeping it
at its latest version, and versions that do not fit together.

## What can go wrong today (from the code, Dec 25, 2026)

**The harness and its adapter**
- Claude Code and Codex are driven by an adapter, `npx -y <package>` without a version. npx keeps the first one it
  has downloaded: it is never updated. On the user's Mac `codex-acp` is 2.17.0 while npm has 2.18.0.
- There are three versions that have to fit: the program of the user, the adapter, and what the adapter brings
  (Claude: its own SDK, but with the user's `claude`; Codex: its own `codex`). Nobody compares them.
- The first start downloads the adapter without a word. Offline, behind a proxy, or without Node it fails with the
  output of npm. The Claude adapter needs Node 22 or newer; that is not checked.
- Nothing in the app shows that a harness is out of date, or updates it.
- A request to the agent has no time limit: an adapter that hangs leaves the chat at "starting" for ever.
- The answer to `initialize` is not checked for the version of the protocol.
- The login check gives up after 3 seconds and then says "Sign in required", also on a slow machine.
- When something fails, the chat shows up to 4,000 characters of stderr.

**The app itself**
- If the port is taken, the core ends without a message. If the core cannot be started, or dies later, the shell
  neither says so nor starts it again. The window waits 15 seconds and then opens empty.
- An error while drawing the app leaves an empty window. Only tools and extensions are caught.
- A core on another machine can be older than the window: requests answer 404 and things silently do not work, as
  with dedic.

**To look at while doing it:** broken files in the Vibeness home (is a copy kept?), a full disk, a folder that is gone,
a Mac that wakes up, two copies of the app at once.

## What to build
1. **Our own copy of the adapters** in the Vibeness home, with exact versions. Vibeness knows which one it was tested
   with, installs newer ones next to the old one, tries the handshake, and only then switches. If a new one fails, the
   old one stays. No npx at the start of a chat.
2. **One check per harness** with a clear result: program found → version → Node → adapter → handshake → login. It
   runs before the first chat, after an update and from the settings, and stops at the first problem.
3. **Updates** of the user's own program: "Update available" in the table of harnesses and one button. It uses the
   way the program was installed (its own updater, Homebrew, npm, pnpm), and never `sudo` by itself.
4. **A list of known problems:** how to recognise each, a sentence for the user, and an action (install, update, sign in,
   try again, use another harness). Unknown ones show a short text, with the full output on request and "Copy".
5. **Time limits** for the steps of a start, with a message about what it is waiting for.
6. **The shell watches the core:** a free port, a new start after a crash, but not in a loop, and a page of its own that
   works without the core: "Try again", "Show the log", "Go back to the last version".
7. **A boundary around the whole window** with "Reload".
8. **Versions between window and core:** the core says its version, and an old one gets one clear message.

**Rules:** nothing is installed or updated without a click, except our own adapters. Nothing touches the settings of
a harness. A start with everything in order gets no slower.

**Tests:** the fake world gets: an old or a new version, no Node, no network, an adapter that hangs, one that breaks
after an update, a taken port, a core that dies, broken files.
