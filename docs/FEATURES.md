# Features

**A design, not built yet** (Dec 27, 2026). It replaces tools, extensions, harness plugins and the update
through git.

Almost everything in Vibeness is a feature: a folder of TypeScript that the user can turn off, copy and
change. Vibeness brings its own, the user and the user's agents add more. Nobody needs the repository, Bun or
Node for that.

## Three layers

| Layer | Contains | Arrives as |
| --- | --- | --- |
| **Program** | the window, Bun, the loader, the check of signatures, safe mode | an installer, rarely |
| **Core** | chats, agents, profiles, permissions, the composer, settings, the API for features | a release, often |
| **Features** | tasks, terminal, search, import, websites, … | the same release, as source code |

- The core is not in the program, because adapters and agents change all the time. It is not a feature either:
  without it nothing works, so there is nothing to turn off.
- **Core and features are one release with one version**, tested together. There is no table of which feature
  fits which core. Only features of the user can meet a core they were not written for.
- The program contains a release, so the first start works offline.

The test for a new piece of code: can Vibeness still hold a chat without it? Then it is a feature.

## On disk

```text
~/.vibeness/
  release.json               the release in use, and the one before
  releases/<version>/
    core/                    built
    features/<id>/           source code; belongs to Vibeness, never edited
    sdk/                     types and a guide for agents
  user-features/<id>/        belongs to the user; updates never touch it
  features.json              what is on, per profile, and what the user approved
  feature-data/<profile>/<id>/
  cache/features/<hash>.js
<project>/.vibeness/features/<id>/   comes with a project, needs trust in its folder
```

Features are in the folder of their release rather than in one `~/.vibeness/features`: an update is then a new
folder and one changed line, and so is the way back.

## A feature

```text
tasks/
  feature.json
  server.ts      runs in the core, optional
  ui.tsx         runs in the window, optional
  *.ts *.css     whatever these two import
```

```json
{
  "id": "tasks",
  "name": "Tasks",
  "description": "Work for agents, each in its own copy of the repository",
  "api": 1,
  "on": true,
  "requires": []
}
```

`feature.json` is all that Vibeness reads of a feature that is off: no code of it runs. `on` is the state before
the user has chosen. A feature is always a folder, also a small one, so there is one thing to explain to agents.

Each half exports one function. It gets `v`, the whole API, and registers what it adds:

```ts
// server.ts
import { defineServer } from '@vibeness/sdk';

export default defineServer((v) => {
  const notes = v.storage.file<string[]>('notes', []);
  v.live('notes', () => notes.get());
  v.action('add', (text: string) => {
    notes.set([...notes.get(), text]);
    v.changed('notes');
  });
});
```

```tsx
// ui.tsx
import { defineUi } from '@vibeness/sdk';
import { Button } from '@vibeness/ui';
import { StickyNote } from 'lucide-react';

export default defineUi((v) => {
  v.page({ id: 'notes', title: 'Notes', icon: StickyNote, render: Notes });

  function Notes() {
    const notes = v.useLive<string[]>('notes') ?? [];
    return <Button onClick={() => v.call('add', 'Hello')}>{notes.length} notes</Button>;
  }
});
```

**Whatever is registered through `v` is gone when the feature is turned off**: pages, routes, timers, processes,
subscriptions. For the rest there is `v.onStop(fn)`. Turning off keeps the data.

## The API

`v` is the only way in. A feature does not import files of the core or of another feature.

**In both halves:** `v.profile`, `v.log`, `v.onStop`.

**In the core**

| | |
| --- | --- |
| `action`, `live`, `changed` | what the window can call, and state that it follows |
| `storage`, `secrets` | per profile and feature; secrets apart, never in a file of the feature |
| `chats` | list, start, send, stop, state, and events: created, step, finished, asks |
| `tool` | a tool of the Vibeness MCP: name, input, which chats see it, what it does |
| `harness` | another agent, as the plugins of today |
| `run`, `every` | processes and timers that end with the feature |
| `hook` | a say in decisions of the core, see below |
| `route` | plain HTTP, for a webhook or a download |

**In the window**

| | |
| --- | --- |
| `page`, `panel`, `settings` | a whole page, the side of the workspace (with a counter in the top bar), a section in Settings |
| `slot` | `sidebar-top`, `sidebar-bottom`, `chat-header`, `above-composer`, `composer-dock`, `plus-menu`, `message-footer` |
| `command` | an entry in ⌘K, with an optional shortcut |
| `menu` | an entry in the menu of a chat, a message, a project |
| `render` | how a tool call or a kind of code block looks in the chat |
| `replace` | a component of the core that has a name, such as `chat.message` |
| `call`, `useLive` | the other half of the same feature |
| `app` | the chat on screen, open a chat, a page or a folder, put text into the composer |

`@vibeness/ui` has the components of the app. React, the icons and both `@vibeness` packages come from the window,
once for all. Other npm packages go into the folder of the feature.

Styles follow [THEMES.md](THEMES.md): tokens only. CSS of features gets its own layer after `app`.

### Hooks

Some decisions of the core depend on a feature. The core asks, and knows nothing about who answers. Tasks need two:

- `project-of-folder`: a working copy belongs to the project it was made from.
- `before-chat-moves`: a chat that works on a task must not leave.

A hook that throws or takes longer than a second counts as no answer, except a `before-…`, where it means no.

### When the API is not enough

1. **Copy the feature** and change the copy (below). This works for everything that is a feature.
2. **`replace`** a component of the core. The names and their props are part of the API, so there are few.
3. **Extend the API.** If a feature of our own needs it, others will, too.

There is no way to patch the core from a feature: every update would break it, and nobody could tell why.

### Versions

`api` is one number. Additions keep it, a break raises it. The core supports the current and the previous number
for features of the user. An older one is turned off, with a message and the button *Update with an agent*.

## A copy of a feature

*Customize* on a feature of Vibeness copies it to `user-features/` under the same id. The copy takes the place of
the original, with its data and settings. *Back to the original* removes that again.

The copy keeps the original it was made from in `.base/`. When a release changes that feature, the user sees "The
original has changed", and an agent gets all three: base, copy, new original. It works in a second copy; the
user's keeps running until they accept. An update never changes a feature of the user by itself.

## Loading

The core builds every half with `Bun.build` into one file named after the hash of its sources. A start with
nothing changed builds nothing.

- **One by one.** A feature that does not build, throws at the start or while drawing shows its error in its own
  place, with *Fix with an agent*. The others do not notice. Today one broken tool file can take down the list.
- **Changes show at once.** The old one is stopped, the new one started. As the hash is of all files, a change in
  an imported one counts, too.
- **Order:** by `requires`, then by id. What the user sees is ordered by the user.
- **Safe mode** starts without features of the user. It comes by itself after two starts that failed, and by hand
  with Shift held. If that fails as well, the program returns to the release before.

Features run in the process of the core, as extensions do today, so an endless loop in one stops everything; safe
mode is the way out. All that crosses `v` can be sent as JSON, except functions that are registered. So features can
move to a process of their own later without being written again.

## Safety

**A feature can do whatever the user can.** Vibeness says so and does not pretend otherwise with a list of
permissions that nothing enforces.

- **New is off.** A feature that appears in `user-features/` runs after the user turns it on. Otherwise a
  sandboxed agent could write a file and have it run outside its sandbox.
- **Approval is for the content.** If the files change later, the old build keeps running and Vibeness asks. While
  working on a feature, the user switches on *Apply changes at once* for it, until Vibeness is closed.
- **Features of a project** need trust in its folder, as tools do now, and the same approval.
- **Tools of features ask for permission.** Vibeness approves calls of its own MCP tools by itself. That stays so only
  for unchanged features of the release.
- **Chats of websites** never see tools of features.

## Updates

1. The core asks for the newest release, downloads it in the background and compares it with its signature.
2. It is put next to the current one. The switch happens at the next start, or on *Restart now*, and never while
   an agent works.
3. If the new one does not start, the program returns to the one before and says so.

- **The key that signs is not on the server that delivers.** Whoever takes over the server could otherwise run code
  on every computer with Vibeness. The program holds the public key and refuses unsigned and older releases.
- A release names the oldest program it runs with. If that is newer than the user's, the user is asked to install.
- What the user turned on or off stays. A new feature starts as its `on` says and is shown once.
- **Data must survive the way back:** a release writes files that the one before can still read.

## In the repository

Features of Vibeness live in `features/<id>/` and are checked and tested like the rest. `bun run dev` loads them from
there instead of a release. A test makes sure that they import nothing but the SDK.

For everybody else the repository is no longer a way to customize or update. This goes away:

| Today | Then |
| --- | --- |
| `~/.vibeness/tools`, tools of a profile | `user-features/`, on or off per profile |
| `<project>/.vibeness/tools` | `<project>/.vibeness/features` |
| `src/custom/ui`, `server`, `harnesses` | `user-features/` |
| `extensions.ts`, `vibecools-manager.ts`, their registries | one loader |
| `self-update.ts`, *Git & Updates*, `rollback_safe` in the shell | releases |
| the part of the system prompt about `src/custom` and the branch `custom` | the guide in `sdk/` |

Tools and extensions that exist are converted once; the old files stay where they are. `.vibeness/devtools` belongs to
Web DevTools and does not change.

## Order of work

1. **Loader and tasks.** The smallest loader that can run tasks as a feature, from the repository. Tasks use nearly
   everything: a page, live state, storage, tools, chats, hooks, a counter in the top bar. If they need no import from the
   core, the API is right. If not, this document changes first.
2. **Terminal**, then search, import and websites. Every one makes `App.tsx` and `index.ts` smaller.
3. **`user-features/`**: approval, safe mode, *Customize*, the page with all features. Tools and extensions move over.
4. **Releases**: the core out of the program, signing, the way back. Then the update through git goes.

Steps 1 and 2 change nothing for the user. The app works after each of them.

## Open questions

- **Other hosts.** The window is here, the chat and its core on a server. Proposal for the start: the server half runs
  only on this computer, and a feature is hidden in chats of other hosts unless it says it can do without. Later a
  host runs its own features, and the window takes the UI half from there, so both always fit.
- **Sharing features** between users: a folder can be sent today. A catalogue needs review and signatures of others.
- **npm packages** in features of the user: may Vibeness install them, and are install scripts allowed? Proposal: yes,
  with a click, and without scripts.

## Tried

With Bun 1.3.11, in a program made with `bun build --compile` and without Bun in `PATH`:

- `Bun.build` turned a feature with TSX, CSS, a second file and an npm package into one file in 6 ms. Its server
  half ran with `import()`.
- A file with a syntax error gave an error to show and did not throw.
- A small core built with `bun build` ran from disk, with `bun:sqlite` and `Bun.serve`. The real one builds to 0.9 MB;
  it was not started this way.
- With `BUN_BE_BUN=1` the program answers as Bun itself, so it could install npm packages.

Not tried: any of this in the window of the packaged app, and on Windows or Linux.
