# Architecture: a small program, a core that can be changed, features

**The architecture of Vibeness** (Dec 27, 2026). It is built in [`app/`](../app/README.md). What is
not there yet is marked *planned*.

A program that hardly ever changes runs a core that can be replaced at any moment. Nearly everything the user sees is a
feature: a folder of TypeScript that can be turned off, copied and changed, without the repository, Bun or Node.

## Layers

| Layer | Responsible for | The user can |
| --- | --- | --- |
| **Program** | the port, agent processes, releases, changing the core, safe mode; *planned:* signatures | – |
| **Kernel** | points, state, lifetimes, the loader | – |
| **Base** | chats, agents, profiles, settings and secrets, connections and their rights | – |
| **Required features** | window, sidebar, chat, composer, the page of features | replace with a copy |
| **Other features** | agents (Claude Code, Codex, Antigravity), profiles (switching and changing them), delegation, search, notes, terminal, import, … | anything |

Each layer knows only those above it in this table. The kernel has never heard of chats, the base of no feature.
The core is kernel and base. It comes with the features as one **release**: one version, tested together.

## Three ideas

### Points

A point is a typed place to add something to: a slot in the window, a command, a tool for agents, a decision. **The rule
for several additions belongs to the point.** Features do not know of each other, so they cannot conflict.

| Kind | Several additions | Example |
| --- | --- | --- |
| `list` | side by side, in the user's order | `AboveComposer`, `SearchSource`, `PromptContext` |
| `map` | by key, `<feature>.<name>` | `AgentKind`, `AgentTool`, `Panel`, `Page`, `Command` |
| `one` | the user picks, or else ours, or else the first | `Root`, `Feed`, `Composer` |
| `decision` | the strictest answer; none in a second is a no | `CanRemoveChat` |

- There is no kind that changes a value and hands it on: only there would the order of features matter. A feature
  *adds* to a message for the agent (`PromptContext`), it cannot rewrite one.
- A point gets its additions sorted, never in the order of loading.
- All points of Vibeness are in the SDK, whoever reads them. A feature of the user may declare its own in its `api.ts`. Search reads `SearchSource`, notes add to
  it. With search off, nobody reads that, and notes need no `if`. So features have no list of requirements.

### State with one owner

Only the owner changes a state; others read it, follow it and call actions. What a feature knows about a chat it keeps
itself, under the id of the chat.

**A chat is a journal of events** (`base/chat.ts`). One function turns it into what is on the screen, another says what
the core does next (`nextStep` in `base/acp.ts`). Both are pure, and the first one also runs in the window. Everything is
written down before it is done. That is how a window catches up after a lost connection and a new core after an old one.

- An event that a core does not know is passed over, so an older core can read the journal of a newer one. What it would
  misunderstand raises the **format** (`v` in the journal), and then it leaves that chat alone.
- A damaged journal is shown up to the damage, with the reason. Nothing is written to it, and the other chats open.
- **Subagents** are part of the chat that has started them, with messages of their own.
- **A chat is called** by the beginning of its first message until its agent has thought of a name. Claude Code and Codex do that by themselves, with a small
  model, and tell (`session_info_update`). A name that somebody has given stays, by hand or with `/rename` (`mayTitle` in `base/chat.ts`).
- **A fork** is a new chat with everything up to an answer (`Chats.fork`). At the end of the conversation the agent goes on in a copy of its session; from anywhere before, or
  if it cannot copy, it is told the end of what was said. A **question on the side** is a fork that belongs to its chat (`aside`): it is in no list, asks before it changes
  anything, and goes with that chat.
- **An agent hands work to another one** (feature `vibeness--delegate`, [DELEGATION.md](DELEGATION.md)). It is done in a chat that belongs to that of the one who asks (`aside` and
  `guest`), always in the mode in which the agent asks, so only one with `careful` can get work. On a host, `aside` is `away-` and the id of the chat at the computer of the user.
  Chats of a page cannot hand on anything.
- **Going back** to a message ends the agent and begins a new session with what is left (`back`, format 3). Until something is said, `forth` undoes it. The
  base leaves files alone. The feature with the changes of answers takes them back first (`FilesGoBack`), from the last answer to the first; if one file cannot be, nothing has happened.
- Pictures are files beside the journal, which only names them. Long texts of tools are cut at 20,000 characters.
- **A chat at rest is not read.** An index has its line for the sidebar; the journal is read when somebody looks, searches or writes, and
  let go after five minutes. Whether the index is still right shows in the size and time of the journal.
- **A message has chips in it** (`CHIP` in the text): files of the project, pictures and texts that were sent along, and notes in which a
  feature describes something, such as an element of the page. They reach the agent where the user has put them.
- What waits behind an answer can be taken back or sent at once.
- After the end of its process, an agent goes on with its session: `session/resume`, else `session/load`, else a new one, which is told the end of what was said.
  What the agent repeats while it loads does not go into the journal a second time. If it has to begin anew, the window
  says so.
- **Model, effort and mode** are what the agent offers, in one list for all agents. The choice of the user is in the journal
  and is told to every new process of the chat. If the agent refuses it, or changes it later by itself, that is shown and stays.

### Lifetimes

**What was typed and not sent belongs to the window** (`v.app.draft`), for every chat and profile: the feature with the field may be
replaced at any moment. Widths and the like a feature keeps with `v.kept`, under a name of its own.

**The chats on screen are one value** (`app/src/window/panes.ts`): one or two places, and which one has the focus. `v.app.chat` is the chat of that one, as it always was, so features of
the user need not know of two. Whoever sets it to the chat beside moves the focus there. What is drawn inside of a chat goes by its `chat` and by `usePane(v)` (its draft, its host, whether it has
the focus) and not by `v.app`; a listener on the window does nothing in a pane without the focus. A window of its own is the same page with `?chat=`; the shell makes one when the page asks with
`window.open` (`app/shell/src/main.rs`), and all of them go with the main window.

**A right click on anything that a feature has put into the window offers to turn it off** (`features/desktop/off.tsx`), with an Undo. `All` marks what it draws with the id of the feature
(`data-of-feature`), and whoever draws additions in another way, such as a list of buttons, does the same. What has a menu of its own keeps it, and so do fields, links and selected text.

All that a feature adds belongs to its scope and goes with it: entries, actions, states, timers, styles. Its data stays.

## A feature

```text
notes/
  feature.json   { "id", "name", "description", "api": 1, "on", "clients", "settings" }
  core.ts        optional: runs in the core
  ui.tsx         optional: runs in the window
  api.ts         optional: points of its own for the features of others, the only file they may import. Ours have none
```

```ts
// core.ts
import { AgentTool, feature, SearchSource } from '@vibeness/sdk';

export default feature((v) => {
  const notes = v.state<string[]>('all', []);
  const add = (text: string) => notes.set([...notes.get(), text]);
  v.action('add', ({ text }) => add(text));
  v.add(AgentTool, { description: 'Write a note for the user', input, run: ({ text }) => add(text) }, { name: 'add' });
  v.add(SearchSource, (query) => notes.get().filter(matches(query)));
});
```

```tsx
// ui.tsx
export default feature((v) => {
  const notes = v.live<string[]>('all');
  v.add(Panel, { title: 'Notes', icon: StickyNote, render: List }, { name: 'panel' });
});
```

(Shortened, see `app/features/notes`.)

**What is public holds for ever** ([HUB.md](HUB.md)). The SDK has a door for each promise, and whatever goes through the last two is marked on the
page of features, unless it is ours:

| Import | File in `app/src/sdk` | |
| --- | --- | --- |
| `@vibeness/sdk`, `@vibeness/sdk/window` | `core.ts`, `window.tsx`, `types.ts` | only added to |
| `@vibeness/sdk/window/preview` | `preview.ts` | places that are being tried |
| `@vibeness/sdk/internal`, `@vibeness/sdk/window/internal` | `internal.ts`, `window-internal.tsx` | what only our own features need |

- `app/api/1.json` is the list of all public names. `bun run --cwd app api` brings it up to date, and a test compares. From version 1.0.0 on (`api --released`, not before), a name that is gone or
  different is an error.
- `app/test/museum` has features as they were published. They have to work in every later version, and are never changed.
- **An id stays for ever**: settings, data and chats remember it. Ours are one word, and those that are added from now on `vibeness--<name>`, because somebody may have one of any
  other name. Those that are shared are `<owner>--<name>`. A feature of the user with the id of one of ours does not run.
- Ids like `chats` or `base` are taken by the base. A place with room for one is ours until the user picks another on the page of features; the panel of Web DevTools has no such
  page, so there it is always ours.
- In the core half, whatever a feature asks for is a promise, and whatever it is asked may be one, so that it can have a process of its own one day. How an agent is started
  may take ten seconds, everything else one. Nothing is started for a message that was taken back in the meantime.

`v` is `CoreApi` in `app/src/sdk/core.ts` and `WindowApi` in `app/src/sdk/window.tsx`: add to a point, read one, state,
actions, chats, timers. That is all; new abilities are new points and not new methods. A feature imports the SDK,
`@vibeness/ui` (its controls are in `app/src/devtools/package/ui.d.ts`), the icons, React and its own files; a test checks this. An example that uses
everything is `app/test/museum/1/museum--everything`. The tokens for its styles are in `app/api/1.json`. Styles follow
[THEMES.md](THEMES.md).

If the API is not enough: copy the feature and change the copy, or add a point to the core. Patching the core from a
feature is not possible, because every update would break it.

### Data

What a feature keeps has a **format**: the number of `steps` it declares, plus one. When the shape changes, the feature adds a step
that makes the new one of the old one, and never changes a step that was there.

- Before the steps run, the data is copied. If a step fails, everything is as it was, and the feature does not start.
- **An older version cannot understand newer data.** After going back, it works with the copy from before the update, and the page of
  features says so and where the newer data is. Without a copy it does not start. Nothing is ever overwritten that was not understood.
- After another update, what was done last counts.

### Settings

A feature **declares** in `feature.json` what can be set: a switch, a text, a number, a choice, a folder or a secret (`Setting` in `app/src/base/profiles.ts` has the fields). The base keeps the
values, the page of features draws them in the row of the feature, and the feature reads them with `v.settings`. It needs no window
half for that. With `"per": "profile"`, each profile has a value of its own. A folder is chosen in the dialog of the system (`folders.pick`, only in the
window of the owner); where there is none, its path can be written.

- They stay when the feature is off, updated or replaced by a copy. A value that is not allowed any more counts as not set.
- A **secret** goes to the core half of its feature and nowhere else. A window learns only whether there is one. Secrets are in a
  file of their own that only the user can read.
- What can be set is approved together with the code. Only the owner sets anything.

## Profiles

Work and private life in one Vibeness. **A profile separates; it does not protect:** agents run as the user and could read the
folder of another profile.

| | For all profiles | For each profile |
| --- | --- | --- |
| Features | which are on, their code, the order of things | – |
| Settings | what is a habit of the person | what belongs to an account |
| Data | `v.state`: notes | chats; `v.stateOf`: the order of the sidebar |
| Agents | which there are, their logins | which logins it has, offered models, what new chats begin with |

Features are the same everywhere, because habits belong to the person, and the person does not change with the profile.

- **The core has no active profile.** Every chat names its own, every window is in one, and every call says which. So agents of two
  profiles work at the same time, and work in the background cannot end up in the wrong one. A feature that starts a chat has
  to say where.
- **A login is a record of its own** (`base/logins.ts`, [ENTITIES](ENTITIES.md)): that of the computer, one in a folder that Vibeness keeps, or one in a
  folder of the user. A profile points at any number of them, and one is the main one. A chat remembers which it was begun with (`loginId`).
- **The base does not know how an agent uses it.** The feature turns the kind and the folder into variables (`AgentKind.env`), as before, so
  features of the user stay as they are. An agent takes part if it has `AgentKind.login` and no setting `login` of its own.
- Null in these variables takes one away, or a key in the environment of the computer would win over the login of the profile.
  The program does that, so it is part of its protocol.
- **An agent gets the variables of all agents**, because one may start another. If one of them cannot say its own, nothing starts.
  The variables of a feature that is off are missing.
- **What runs is the program that the user has installed**, unchanged. The adapters of Claude Code and Codex bring another copy along, and are told
  not to use it (`CLAUDE_CODE_EXECUTABLE`, `CODEX_PATH`). So a chat and a terminal have the same version. If it is too old, the chat says so.
- **Vibeness never reads a login.** It says which folder an agent is to use and asks the agent who is signed in. The agent signs in by itself, in its own
  way, and keeps what it gets. No token is read, copied, sent to a host or moved with a chat.
- **What is left of the plan** belongs to the feature of the agent, and nothing of it is shared, as every maker counts in its own way. It asks its program
  (`claude`: `get_usage`, `codex app-server`: `account/rateLimits/read`, `agy usage --json`), which costs nothing and leaves no session. It draws the answer itself, in the
  place `AgentUsage`: in full where the user looks at the context, and `isShort` beside it once there is little left. For other agents it says it in a few words (`usage` of `AgentKind`).
- **What an answer draws** (`app/src/window`: `formula.tsx`, `diagram.tsx`, `small-page.tsx`) comes from an agent, which may have read anything. So nothing of it is fetched: no picture from
  an address, no diagram with one, and a small page has a policy without any network. `frame-src` of the window keeps such a page from going elsewhere by itself. The libraries for it are
  files of their own (`more-*.js`), loaded with the first of its kind.
- **Other folders** of a chat (`folders`) go to the agent as `additionalDirectories` of ACP, when its session is opened; so after a change its process begins again. The message
  field tells the agent, too, that the user means them. `bun test/real-folders.ts <agent>` tries it.
- **What fills the context** only the agent knows. Claude Code is asked for it (`get_context_usage`, in a process of its own that loads the session and says nothing to a model) and
  draws it in the place `AgentContext`. For the others the message field tells what it can count in the chat, and says that this is an estimate.
- **What an agent leaves running** is found by the processes themselves and not by what the agent says, as each says it differently and some leave their servers behind.
  Every process of a chat has `VIBENESS_CHAT` in its environment. A process counts if the chat has a call with its command, or if it has left the agent
  (`features/vibeness--running/processes.ts`). `bun test/real-running.ts <agent>` in `app` tries it with a real one.
- **A plan before the work.** The feed draws it as a document with comments (`PlanReview`, `features/feed/plan.tsx`). Claude Code and Codex ask with the plan in their question, so any
  agent that does the same has it, too: comments are a message that waits, and a no, after which the agent hears it. Antigravity asks nothing. It writes a document that
  waits for feedback and ends its answer, so its own feature finds that, reads the file and says what a yes is: another mode, and a message. `bun test/real-plan.ts <agent>` in
  `app` goes all the way with a real one.
- **Signing in:** the feature of an agent says how (`signIn`) and who is there (`account`). The page of features shows it for the main login of
  the profile, that of profiles for each one, and has the command typed into a shell. It knows no agent by name. Without the terminal, it shows the command.
- What an agent offers (models, commands) is asked for before the first chat: a session is opened, nothing is said, and the process
  ends (`base/probe.ts`).
- An agent without `env` has one login for all profiles, and the window says so. Antigravity is one: it uses the keychain.
- **Another main login is for new chats.** If the login of a chat is removed, the chat goes on with the main one. Its session is unknown there;
  the agent begins anew, and the window says so.
- What new chats begin with (agent, model, effort) is kept in the profile. The mode of the profile
  is only for chats that the owner starts, and not for those of a page.
- **A new profile takes over nothing.** Each of its agents begins with a new login; whoever wants one that is there adds it. `"added"` in the
  declaration of a setting is what it is in profiles other than the first. On a server it is the other way round, see [Logins on a server](#logins-on-a-server).
- A panel sees one profile, and cannot ask for another.

What an agent keeps in its own folder (skills, MCP servers, `CLAUDE.md`) is its own; Vibeness does not write there.

Removing a profile takes its chats, shells and settings, and its logins and its vault stay. A feature may forbid it (`CanRemoveChat`), and the first profile stays.

## Loading

```text
release + user-features + features.json  →  what should run  →  Loader.sync()  →  what runs
```

Being on is data, in `features.json`; no code is generated from it. `sync` compares what should run with what does and
changes the difference. A switch, a changed file, a new release, *Customize* and safe mode are the same to it. The core
decides, and every window follows its list with its own `sync`.

- What runs is known by a hash of what went into the build and what came out. Updates run one at a time, and the last
  settings win.
- `api` is one number, and every version there ever was still runs. An addition keeps it, and `needs` says from which version of Vibeness on it is there.
- Features of a release come built, with their sources beside them. Those of the user are built on the computer.
- One that does not build, does not start, or fails later shows its error at its own place and on the page of features. That
  holds for errors that nobody has caught, too: the core knows a feature by the folder of its code.
- **Safe mode** shows features of the user and does not run them. They can be turned off there, and one button leaves it.
- React, `@vibeness/ui` and the icons exist once in the window. The SDK is built into each feature, so a feature made for an
  older one keeps working. **Hence the SDK must not hold state of its own.**

## On the disk

```text
~/.vibeness/
  release.json            the release in use, and the one before
  releases/<version>/     core/  window/  sdk/  features/ (sources)  built/
  user-features/<id>/     belongs to the user; updates never touch it
  features.json           what is on, what was approved, what the user picked; put aside when it is damaged
  data/chats/*.jsonl      journals; `.removed` behind the name for 30 days after a chat was removed, then it goes with its files
  data/features/<id>/     states of features
  data/chats/files/       what was sent along in chats
  files/<id>/             files of a feature that are not data (`v.folder`), such as what an answer has changed
  data/profiles.json      profiles and settings; put aside when it is damaged
  data/secrets.json       secrets, readable only for the user
  data/logins.json        logins, and which profile has which; put aside when it is damaged
  data/logins/<id>/       what an agent keeps for one of them
  data/relay.json         the address and the key of the relay, and whether others reach this computer through it
  data/relay-here.json    only where the relay itself runs: its key and address
  data/devices.json       who may come in from outside, on a server
  data/vaults.json        secrets of the user by name, and which profile has which vault; readable only for the user
  data/profiles/<id>/     features/ (states of this profile)  private/<feature>/ (the login that came with it)
  cache/<hash>/           features that were built here
<project>/.vibeness/features/<id>/          of the project, committed
<project>/.vibeness/local/features/<id>/    of one person: git does not see `local/`, by a file in it
<home>/devtools/<project>-<hash>/           a home as above, for the dev server of a project
```

## Changing the core

1. The program starts the new core next to the old one. It loads and builds everything. If that fails, it is dropped
   and nothing has happened.
2. The old core finishes the calls of tools that are running, for five seconds at most, and ends. Only now does the new one read journals and settings: **there is never a second writer**.
3. It writes the messages of running agents again, by number; the program ignores those that have arrived. Then it reads
   on behind the last line in the journal.
4. If it does not start, the program goes back to the one before.

A release says which version of the protocol between program and core it needs (`program/messages.ts`). One that needs a
newer program is refused.

**The terminals of the user** are held by the program like agents (`v.terminals`): the shells go on, and what they have said is still
there.

**Nothing is done twice.** When a core goes, the window asks again. Every call has a number: the core remembers the answers for half a
minute and hands them on to the next one, and a message has the number in the journal, for the case that the core has crashed.

**Two never write in one home.** The program and a dev server lock it. A dev server that begins anew because its config has changed waits
for its core before, and takes over the agents.

The agents notice nothing, because the program holds their processes, **and the port**: a connection that arrives while there
is no core waits for the next one. The window reconnects by itself and keeps what is being typed. If the release brings another window, it loads itself again
before it gets the new features, which may count on what only the new one has. A core that crashes is
replaced in the same way. One that hangs is ended and started again without the features of the user.

## Who is connected

| Client | Sees |
| --- | --- |
| **Owner**: the window | everything |
| **Project**: the panel on a page | chats of one profile in its folder, features that name `project` in `clients` |

The mode of an agent decides what it may do without asking, so only the owner sets it. Folders are compared by where they really lead, without `..` and links. The journal goes out without what was sent to the
agent, which holds its key to the tools, and what a feature has told the agent only to those who may use that feature.

### What agents may do for others

Whoever can write to an agent can have it do things. So it matters who has begun a chat (`from` in the journal):

| Chat of | The agent |
| --- | --- |
| the owner | has the mode that the owner has chosen |
| a page | always asks first, and nothing is allowed for ever |

- **How an agent is limited, its feature knows** (`AgentKind`): `careful` is the mode in which it asks. An agent without it cannot be used by pages.
- The base brings the agent into that mode before the first message, and back into it if it leaves. If that does not work, the
  agent is ended. What the user or the project allows by rule does not hold for pages.
- A page reads the chats of the owner in its folder and does not write in them.
- **The key of the panel is for the page it is on.** Nothing is answered to another website, another port of the same computer, the network, or a
  tunnel that says whom it passes on (`x-forwarded-for`). A tunnel that says nothing cannot be told from a browser here.
- **Reading is not asked about.** An agent of a page asks before it changes something or runs a command, but it reads what its mode lets it read, and
  every script of the page can ask it and see the answer. So DevTools are for pages whose scripts one trusts as much as the dependencies of the project.
- At most twelve agents work for a page at a time; the one idle for the longest makes room.
- **Every script on a page can do what the panel can**, also one from elsewhere. So the panel cannot answer the agent. The question is
  in a frame with an address of its own, which the browser keeps those scripts out of. It takes only clicks of a person, on
  something that was visible as a whole for a moment, and was read to its end. Only Chromium can tell that a page has covered the frame or made it
  invisible, so in Safari and Firefox the frame shows the question, and the answer is given in a small window of its own. `trustPage: true` in the Vite config turns this off.
- **Agents may read other chats** of their profile (`search`) only where the user allows it, and only in chats of the owner. What they get is marked as a quote.
- **Tools of features** are asked about like those of the agent. A tool that says it is `free` is allowed without a question, but only in
  a feature as it came with Vibeness, not in a copy or one of the user. The feature with the agent says which tool a question is
  about, by what the agent itself reports and not the model.

The base checks this for every state and action. The state of a feature can have a `view` per client. Agents have an
address of their own per process, which leads to the tools of features and nothing else.

**A window has one connection**, whatever it follows: chats, states and streams of features (`v.stream`, `v.follow`). A browser allows six for
all windows together, so with one for each chat the third window would have waited for ever.

## Web DevTools

A second window with another list of features (`products.json`), and not a second product.

| | Desktop | Web DevTools |
| --- | --- | --- |
| Core runs in | the program, on Bun | the dev server, on Node |
| Features are built by | Bun | the Vite of the project |
| Frame | `desktop` | `panel` |
| Only there | sidebar, search, delegation | `page`: picking elements, pictures, the hands of the agent; `deck`: tools of the project |
| The same | kernel, base, chat, composer, `changes` (what an answer has changed, with undo) | |
| Features of the project | *planned* | yes |

**The feed is that of today's desktop**: plan, thoughts and tools in one line, diffs, Markdown, pictures, subagents. It is an ordinary
feature that both products use. It needed nothing new from the kernel, and one point more: `ToolLook`, for features that show
calls of their tools in their own way. Questions of the agent are an addition of the feed to `AboveComposer`. Markdown is a shared
module (`@vibeness/markdown`), so a copy of the feed needs no packages. It loads no pictures from elsewhere: their address could carry
away what the agent knows.

A tool of today is a feature that adds to `Card` of the panel. If it also adds to `Panel` of the desktop, it shows there,
too: where a frame is missing, nobody reads that addition. Kernel and base use nothing of Bun; what differs is handed in
(`platform/`, `Agents`).

- **Its own core**, as above: for people without Vibeness, and for work on Vibeness itself, where DevTools must not depend on
  the core that is being changed. Agents end with the dev server.
- ***Planned:* connected to a running Vibeness.** The plugin only hands over the page, and the core delivers the panel. A
  restart of Vite then ends no agent, a chat is in both places without being moved, and an agent of the desktop can
  see the page. Only the protocol between plugin and core has to stay stable.

Code of the page can get at the key of the panel. That is why it opens one project and not the whole core.

### The panel and its tools

- **A tool is a feature of the project** with a `Card`. Its files are enough: no build, no question, no reload. The deck shows it, says why it does not work, and
  has it moved, shared, deleted (into `local/removed`, with a way back) and put beside the message. One in `local/` wins over a shared one with its id.
- **A tool may use the code of its project** and its packages (`@project/…`, its aliases, `node_modules`), as the dev server runs all of that anyway. What it uses is part of its sources, so it is made
  anew when one of these files changes. In the half for Node, packages are not put into the tool but loaded from where they are. A feature of the user has none of this: what is approved must be all there is.
- **The agent learns it when it needs to** (`features/deck`): one sentence with the first message, `deck_guide` with an example, and `deck_tools`: what there
  is, what is wrong, and what tools did lately. Actions of tools are noted by themselves, the rest with `log`.
- **What a page may do with files is what cannot do harm:** `project.place`, `remove` and `restore` take the id of a feature that is there and never a path.
  It renames and removes only chats that a page has begun, and brings back only those.
- **An error that nobody catches** in a tool is shown at the tool, and the dev server goes on (`Core.blame`). Every other error ends it as it would without us.
- **A page is not told who is signed in**, unless it is trusted (`trustPage`): that one hears whether, and not who. Before the first chat the panel says how to install an agent and what to type to sign in.

**Undo** (`features/changes`) must never cost anybody their work:

- **Git looks, and keeps what it finds in a repository of ours** (`files/changes/repos`), with an index and objects of its own. That of the user is only read: nothing is
  left in it, and no filter, monitor or hook from its settings runs. Files are kept byte by byte, so line ends stay, and what git-lfs has is no pointer.
- What an answer has changed lies by itself (`files/changes/kept/<chat>/<answer>`) and goes with the chat, or when there is too much of it. Files over 20 MB are named and not kept.
- **Only the folder of the chat**, also in a larger repository.
- **Undo takes back what an edit of the agent names.** A command names nothing, and the user or another chat may have saved something meanwhile. Nobody can tell these apart, so
  they are listed, and the user says which of them go, too. What an edit of another chat names in the same time is listed only there. In a file that both have changed during the answer, they cannot be told apart either.
- **All or nothing:** what was changed since is merged or refused; right before writing, all files are looked at once more, and what fails in the middle is taken back.
- A repository that git cannot look through in four seconds has no Undo for a week.

### Around it

`start.ts` is what the plugin (`vite.ts`) and the proxy (`proxy.ts`, `cli.ts`) have in common.

- **Only this computer:** the panel comes with a key, so it is given only to a browser here (address of the connection), under a name of this computer (`Host`),
  and not to another website (`Sec-Fetch-Site`, `Origin`). The proxy goes only in front of a server on this computer.
- **The home is not in the project.** A dev server gives away what lies there, and journals are nobody's business. A second dev server of the same project gets a
  home of its own, with other chats.
- **Agents reach the core at an address beside the dev server**, which also has the questions. It stays when Vite begins anew, and so do the keys.
- **The package** (`bun run --cwd app devtools`) is the part of a release that the panel needs, with types for tools. Vite 6 to 8.

### In the page

The script in the page (`src/devtools/inject.ts`, `page/`) holds the frame of the panel, picks elements, takes pictures and does what the agent wants done. It
is beside the body and behind a shadow root, without React, so it outlives a crash of the page. It has no key and no connection:

```text
agent → page/core.ts → stream to the panel of that tab → postMessage → script in the page, and back as an action
```

- **The agent works in the tab from which the message was sent**, and never silently in another one. The window says so after sending (`page.sent`); it is kept
  under the message, so the next core knows it, too. A message that no tab has sent, or that two claim, belongs to none: then the tools say what is
  open. `page_use_tab` changes to another one, and the user is asked.
- **A tab is known by a secret of its own**, which others with the same key do not know. A call has a number that only its tab was told, so nobody else
  can answer it.
- All tools but `page_use_tab` are `free`: what they do in that tab, every script there can do without an agent. What they return is marked as content, and so
  is an error that comes from the page.
- **What cannot be prevented:** a script of the page can lie about its own page, write to the agent in the name of the user, and make a message belong to no
  tab. It gets nothing done in another tab with that.
- **Nothing is written into the elements of the page**, or a framework that compares them with what the server has sent finds a difference. The room for the
  docked panel is a sheet in `document.adoptedStyleSheets`, and only while it is needed.
- **A modal dialog of the page makes everything outside of it dead.** So our elements move into it and back, in the top layer and without loading the frame again
  (`moveBefore`). Safari cannot do that: there the panel folds while the dialog is open, and says why.
- **At the first visit** there is the crystal and a word about it, so that a new user sees their page. If the browser does not show the panel, such as for
  `frame-src 'none'`, the box says what to allow.
- **Where an element was written:** React says file and line of it and of its components, Svelte too, and Vue the files. What is in an open shadow root has a selector with
  ` >>> `, which our tools understand.
- A page that swallows all keys keeps `⌘.` from us only if its script was there first.
- After a reload, the tab is the same one. Looking is done again; a click says where it has led to.
- What the core cannot know without the dev server is handed in (`CoreOptions.site`): the line in the source for a stack of the browser, and when files
  have stopped changing. Without it, as behind a proxy, these two are missing.

## Releases

**A release is one file**: a line with the manifest (version, protocol, oldest Bun, what is new, the hash of every file) and its Ed25519 signature,
then the files, gzipped. Nothing behind the first line is read before the signature is right. The same code gives the same file, wherever it is
built. The program has the public key, and nobody else needs to check. Development builds need the switch `--unsigned`.

- Only a release newer than the running one is installed. Only the user goes back, to one that was here. Before every start all files are
  compared with the manifest; the release in the application is trusted as a part of it.
- **Which one runs:** the remembered one, unless the application has brought a newer one. `passed` in `release.json` names versions that are not
  taken by themselves: the user has gone back from them, or they did not start. One that crashes again and again gives way to the one before.
- **Update server:** a folder with `latest.json` (the first line of the release) and `vibeness-<version>.release`. It need not be trusted, and nothing
  about the user is sent. A build with the key for releases asks the newest one on GitHub (`NEWEST` in `hosts/published.ts`), unless the user names another
  server. A build with the key of a checkout asks nobody.
- `bun run --cwd app pack` makes the files, `pack --new-key <file>` the key. An app built without `VIBENESS_RELEASE_KEY` takes only releases of its checkout.
- The application itself is signed and notarised if Apple's variables are set.
- **The application replaces itself** (`program/application.ts`). The manifest of a published release names the archive of its application with size and hash,
  and an `id`: a hash of what the window and the program are made of. With the same `id`, nothing but the release is fetched.
  - If the release works in the application that is here, it takes over at once, and the new application follows when the user quits. If it cannot be
    fetched, the update goes on without it.
  - If the release needs it (`unfit`), Vibeness closes and opens again. While agents are at work, the user says when.
  - The archive is unpacked in the home and tried there: its hash, the signature of macOS, the oldest macOS, and whether its program starts. When the
    program has ended everything, the two folders change places in one step (`renamex_np`), so there is an application at any moment. The shell then opens
    what is in its place. The release of the one before is kept in the home, to go back to.
  - Where nothing may be written, the page leads to the site instead. A new window that does not open is not noticed: `install.sh` repairs that.

## Import

`v.chats.bring` takes a chat that was held elsewhere, whole and with its times, and writes the journal it would have had here. It is there as a whole or
not at all, and the same key never makes a second one. `copy` says that the conversation belongs to somebody else: the agent goes on in a copy of it
(`session/fork`), or begins anew.

The feature `import` opens chats of the agents' own programs as copies: `AgentKind.sessions` finds and reads them. Nothing is taken over from the
Vibeness of today.

`bun run --cwd app real:import claude|codex` checks with the real agents that the memory is there and that the original learns nothing of a copy.

## Moving a chat

A chat has one owner: a desktop, or the DevTools of one project. *Move to Web DevTools* in its menu copies a link, and pasting it into the empty
message field over there brings the chat; back it goes in the same way (`base/moves.ts`).

- **The whole journal goes**, with its files, under the same name. The session of the agent stays where it is, and the chat remembers the folder of
  its login (`AgentKind.login`). A desktop takes a chat only into a profile with that login, and otherwise says which one has it.
- **From the offer on, nothing is written in the chat**, and its agent ends. So the other core copies a journal at rest, and takes the offer only
  then, by renaming it: of two, one gets it, and whoever ends in the middle finishes or forgets it at the next start. The old owner need not run; it
  puts its copy aside when it finds out (`<chat>.jsonl.moved`).
- Offers are in `moves/` in the home of the desktop. The link is a secret; the offer holds paths and no keys.
- A chat that was held on a page stays as limited as there, because any script of the page could have written in it. The owner can lift that (*Trust it*).
- Not while the agent works, and not for a chat of a remote host.

## Servers

The same program without a window: `--serve`. It listens only on its own computer. From outside it is reached at an address with a certificate that
leads there (`--direct`), through the relay of the user once it knows that (`relay <link>`), or through a tunnel.

- **One relay, that of the user.** There is no account anywhere. The rooms (`src/relay`) are the same code everywhere, and `test/relay.test.ts` holds both places against the same tests:
  - **On a server**, inside the service that runs there anyway (`hosts/relay-here.ts`, `vibeness relay here <address>`), at port 1530. Behind an address with `https` it listens only on
    its own computer, for whatever has the certificate. The window does not offer it: an agent does it when the user asks for that (`hosts_relay`), and
    asks before it opens a port. The desktop counts it only once it has reached it from outside.
  - **At Cloudflare**, as a Worker with a Durable Object for each place (`relay/worker.ts`). Vibeness puts it there itself (`hosts/cloudflare.ts`) with a token that the
    user makes for that. The token is used once and kept nowhere. A relay that is there already is replaced only when the user says so.
  - **It needs no certificate**, so neither a domain. What goes through is sealed between the two computers. Its key is never sent: a pass is signed by the computer and has a mac
    with that key, for one place and two minutes (`relay/pass.ts`). Whoever listens sees who talks with whom and when, and how much. With a certificate in front of it, they see less.
  - A computer has one identity (`data/identity.json`): a key to sign with, and one to seal with. Its name at the relay (`node`) is a print of the first, so nobody takes the place of
    another, even with the key of the relay.
  - The link of a relay (`vbr1:`) has its address and key. Whoever has it can use the relay, and gets into no computer.
  - Every host keeps the relay that it is reached at, and a pairing link brings it along. So a computer without a relay can use one, and another relay here changes nothing there.
- **Adding a server** is a matter of its address, the user and perhaps a password (Settings → Remote hosts → Add). That begins a chat with `/vibe`, and an
  agent does the rest, also the agents that the user has here, on a server that has none. It is told what is wanted and not how (`features/hosts/guide.ts`), and
  has the tools of `features/hosts`: it looks (`hosts_look`), puts Vibeness there (`hosts_install`), and connects it
  (`hosts_connect`); `hosts_run` is for what goes wrong. `/vibe` works in any chat, too: it is a message like others, to which the feature adds what the
  agent has to know. In a chat that no form has begun, that is also how the user's own tools are made (`features/hosts/tools.ts`); the list of the panels
  has a button for it.
  - **The agent never gets the password.** It is in the memory of the core for two hours and goes to `ssh` alone (`hosts/ssh.ts`): not to the model, not
    into the journal, not into a file. After a new start it has to be entered again.
  - **The tools go only to a server that the user has named** in the form or beside `/vibe`: an agent also reads what others have written.
  - `hosts/setup.ts` runs https://vibeness.app/install.sh there, as anybody can. The server downloads everything by itself, into `~/.vibeness/program` of
    that user, and has a service of systemd or is started with cron. The script is the only place that knows the Bun for it and its checksums.
    The way over SSH is trusted: the desktop gives the server its relay and takes the link to it, both through the input and output of a program there, where no other
    user of that server sees them.
  - **Which version** (`hosts/published.ts`): that of the desktop, if it is published. A build from development gets the newest release or prerelease with the
    same `TALK`, which every release says in its `release.json`. If there is none, the tool says so.
  - **What a server believes**: the installer knows the public half of our key, looks at the signature and at every file before it runs anything of the
    archive, and starts the program with `--key`. So a server takes further releases of ours only. It never gets `--unsigned`: a build from development can
    work with such a server, and cannot change it.
- **Letting a device in** is done with a link that works once, for ten minutes (`vb2:`). It brings the key of the host along, so whoever carries the messages cannot take its place.
  From then on the server knows the desktop by its key. `devices` lists them, and `revoke` ends one at once. A device may do what a desktop needs there, and nothing about other devices, features or settings,
  apart from which login an agent uses on a server.
- **The core of the desktop is the way to the hosts**, not the window: a window keeps one connection, no page or feature API gets a key, and what a host
  says is looked at in one place (`hosts/untrusted.ts`). Only text and numbers get through; no address, path or code from there is followed.
- **Whoever carries the messages can only disturb them.** The seal is Noise IK (`hosts/noise.ts`, held against published vectors): every connection has keys of its
  own that are gone with it, and every message its number. What is not the next one ends the connection, and what has no answer is asked again under its old
  number.
- **A large message does not hold up the others.** Messages go in pieces, those on different lines in turns, and about a megabyte is on its way at most. A line
  is a chat, a shell, a journal that is followed, a file or a release; the rest shares one.
- **`hosts/wire.ts` never changes once it is out there:** greeting, sealing and bringing a release over. Everything else is the talk, with a number
  (`TALK`). If that differs, only the release goes over. `test/hosts-old.ts` stands for the versions that are out there and never changes either.
- **The desktop brings a server to its own version**, only upwards, under running agents. The program there checks the signature; development builds need
  `--unsigned` on the server, which only somebody who starts it by hand can give it. If it does not start there, the server stays as it was and the page says why.
- **Where the window is** (`v.app.here`): at the host of the chat on screen, or of the next one; pages are about this computer. A feature with
  `"hosts": "there"` asks its core half at that host, one with `"both"` asks all of them (`v.hosts.ask`), such as the search.
- A host belongs to profiles. The same profile is there under the same id, with its name and looks. Logins and secrets never go over: agents use the
  login that is there, or are signed in in its terminal.
- Not there: importing and the user's own features on a host; a way between two computers without the relay when they could reach each other;
  letting a new desktop in from one that is trusted already.

### Logins on a server

Somebody has set the server up already: there is a login in `~/.claude`, with skills and MCP servers. So **without a word, every profile uses the login of
the server** (`computer`), also an added one (`Logins.adopt` with `--serve`). *Sign in there* is for whichever login is
chosen, because the shell has its variables.

- **The choice** is in Settings → Remote hosts, for each agent, in the profile of the window: the login of the server, or a separate one for this profile.
  It holds for all agents made with `loginIn`. Antigravity has one login for the whole server, and the page says so.
- **It holds for new chats.** A chat keeps the login it was begun with, there as here, so nothing that is under way is disturbed. The page says so after a choice.
- **What is known is shown, and nothing is guessed** (`LoginThere` in `base/logins-there.ts`): which login, who is signed in as far as the agent says it, whether
  somebody is signed in in the one that was not chosen, and which other profiles in use there have the same one. `hosts_connect` tells an agent the same,
  with addresses cut short (`a…@work.example`): what it hears goes to a model and into the journal.
- **From before:** an added profile had a login of its own on servers, too. When the core starts, it looks once into the folder of each such profile for
  which nothing was chosen: if somebody is signed in there, or something was said, that login stays. If the agent was only started there, it
  has the login of the server. If nobody can say, it stays as it was. Nothing is moved, copied or deleted.
- **What a desktop may do:** `agents.login` and `agents.use-login`, and no `settings.set`. They take the agent and `computer` or `own`, nothing else, and only
  for profiles that this desktop has brought along. A login in a folder that was set on the server by hand is shown without its path; whoever chooses
  another one from the desktop can set it again only there.
- **Versions:** a server from before does not know the two, so the page shows who is signed in and says that the choice comes with its update. A desktop from
  before gets the login of the server and never asks.

`bun run --cwd app real:host claude|codex` checks with real agents that the server is changed under an answer and that the memory stays.

## Safety

**A feature can do whatever the user can.** There is no list of permissions, because nothing would enforce it.

- **New is off, changed is asked about.** Otherwise an agent in a sandbox could write a file and have it run outside. While
  working on a feature, it can follow every change until Vibeness is closed.
- **Approval is for the sources**, by hash: every imported file, also packages and the `api.ts` of other features of the user, and
  `feature.json` with its `clients`. It lasts over releases: the feature is only built again for the new SDK.
- **Nothing of a feature runs before that**, not even while it is built: macros of Bun are refused, and Vite reads no config from its
  folder.
- **Where it was made, it is offered.** Below the answer in which an agent has made or changed a feature, there is a card with its name, its description and the
  button that turns it on (`features/manager/made.tsx`). It goes by the files that the calls of the agent name, and not by what the agent says. Not in a chat of a
  page, where others may have asked for it.
- **Only what the user saw** can be approved: the window sends the hash of that version, and another one is refused.
- An import from outside the feature is an error, because nobody would notice that it changes. An address that the code works
  out while it runs is beyond this check.
- Until a change is approved, the last approved build runs, also in the next release.
- **Features of a project** run at once in its own dev server, as `vite.config.ts` does. In the desktop they are *planned* and
  open: a core takes one project, and the desktop has many.
- Releases are signed with a key that is not on the server that delivers them; older ones are refused.

## A copy of a feature

*Customize* copies it to `user-features/` under the same id, with the original in `.base/`. The copy takes over place, data
and state. Until it can run, the original does. *Back to the original* moves the copy to `removed/`. *Planned:* when a
release changes the original, an agent gets base, copy and new original, and merges them into a second copy.

If the window itself is broken, a small page outside all features names the culprit and offers the way back.

## What the tests check

`bun test` in `app/`, against a fake agent:

1. The order of loading changes nothing.
2. Every optional feature can be off, and the others work.
3. A broken feature stands alone with it: syntax, start, drawing, no answer, an endless loop.
4. The core is changed three times and killed twice during an answer: nothing is lost or doubled.
5. The same folder of a feature runs in the desktop on Bun and in the panel on Node.
6. Agents call tools without a break while the core changes: no call is lost.
7. Agents of two profiles run side by side: each has its login, and no key of the computer.

**With the real Claude Code**, by hand (`bun run real`, Dec 27, 2026): three changes of the core during one answer, a tool of a
feature, a session that goes on after a new start, a chosen model, and stopping.

**Two independent reviews** (Dec 28, 2026), one of the core and one by using the window for a day, have found 14 and 12 defects. Each has
a test now: `review.test.ts`, and `daily.test.ts` in Chromium and in WebKit, which the window of the desktop is.

A **third review** (Dec 28, 2026) of releases, import, search and the new window has found 13 more, in `review2.test.ts`.

**What it does and may not do**, also by hand (`bun run real:work`, Dec 28, 2026): a diff, a picture, a subagent; for a page it asks before
a command.

Also: data of features there and back, rights of clients, approval, copies, damaged files, sessions after a restart, silent agents, going back to an old
release, and the compiled program without Bun or repository.

**Two mistakes it has found**, both now rules above: the new core read the journals while the old one still wrote, and
the SDK kept a variable of its own, so a feature did not notice changes in another.

## Not solved

- **The proxy of Web DevTools under Bun on Linux:** in CI, a page sometimes never finished loading after a browser had closed (Dec 29, 2026). On Jan 1, 2027 it did not happen in
  259 visits in a container (arm64, with two processors and with one), so the test is on again. On x64 it was not tried.
- **Sharing features:** the hub is a proposal, see [HUB.md](HUB.md). What the API needed for it is done.
- **In the page:** nothing is seen of what is inside its frames and closed shadow roots. If a framework removes an open modal dialog without closing it, the panel in it
  loads again; what was typed stays.
- **A call of a tool when the core crashes** is lost if it was running; one that comes later waits.
- **A feature that hangs** stops the core until the program notices, five seconds later. Real isolation needs a process per feature.
- **Old journals** only grow, and are read from the beginning. That is fast enough for 1,500 questions (0.4 s, see [ROADMAP](../ROADMAP.md)); much longer ones would need a beginning that was
  put together before.
- **In the window:** text selected in an answer that is still being
  written loses its selection; muted text has a contrast a little below 4.5 (the tokens of the desktop).
- **npm packages** in features of the user: they work if they are in the folder; nothing installs them yet.

With real agents (Dec 28, 2026) `real` passes for Claude Code, Codex and Antigravity, `real:work` for Claude Code and Codex; Antigravity does not tell of its
subagents. Not tried: signing in for real, changing the login on a real server, a separate login with real agents, the agents of *More agents*, real dictation, Windows and Linux.

## The way there

1. **Base** and **window** are there: chats, agents, profiles, signing in, feed, composer, sidebar, terminal. Missing in the base:
   going on with a chat in the agents' own programs.
2. **Use it every day**, with a home of its own, in a browser or in a window: `bun run --cwd app app --open`
   builds `Vibeness.app` with the home `~/.vibeness`. The shell (`app/shell`) starts the program, shows the page
   at its address and ends it; nothing the user sees is in it. The program does the rest: the PATH of a terminal, a port that
   stays (drafts belong to the address), its end when the shell is gone. The page may move the window and nothing else of
   the system. Not there: a real certificate.
   `bun run --cwd app shot` takes pictures of every screen. The first start asks for an
   agent, a login and a folder.
3. **On hosts:** the user's own features.
4. **Web DevTools** with its own core, then connected.
5. **Releases:** a key, a place to have them.

The first Vibeness went on Dec 29, 2026. The tag `old-app` has it.
