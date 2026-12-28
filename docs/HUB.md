# The hub: features that people share

A proposal (Dec 28, 2026). Nothing of it is built. How features work today is in [FEATURES.md](FEATURES.md).

**In short.** The core of features (points, scopes, states with steps, approval by hash) is good enough to stay. What would hurt later is
around it: names, what counts as public, how long an old feature works, and what an approval is for. That has to change **before the first
release**, because features and data of users will depend on it. The hub itself can come after it.

## 1. What has to change before the release

Marked **seen**: tried with the code of today. The others are from reading it.

| # | Now | Why it hurts | Instead |
| --- | --- | --- | --- |
| 1 | An id is one word: `notes` | **Seen:** a feature of the user called `notes`, once approved, takes the place of ours as if it were a copy of it, with its data. So any feature we add later may collide with one that somebody has | Features of the hub are `owner--name`. One word is only for ours and for what the user keeps to themself. A copy is a copy only if *Customize* made it (`.base`) |
| 2 | `api` may be the current one or the one before | **Seen:** with `api` 3, everything made for 1 stops | The core keeps every version it has ever had, see [Compatibility](#2-compatibility) |
| 3 | The approval covers the `api.ts` of our features, too | **Seen:** a comment added to `search/api.ts` in a release makes the user approve every feature that adds to the search. With a hub: everybody, after every release | The approval covers the files of the feature itself. Our points are part of the platform, like the SDK |
| 4 | A place with room for one goes to the first in order, and a feature sets its own order | **Seen:** a feature with `order: -1` takes the message field, or the whole window | Ours stays until the **user** picks another one |
| 5 | The SDK has everything our own features need: `releases`, `hosts.setup`, `cloud`, SSH, messages of DevTools, and `base.call('any.action')` | All of it would be public, and could never change again | Three doors, see [What is public](#what-is-public) |
| 6 | Much is answered at once: `chats.get`, `chats.create`, `PromptContext`, `AgentTool.offered`, `AgentKind.command` | A feature can never move into a process of its own. That is the only real protection from one that hangs, and the only way to real permissions | In the core half, whatever a feature asks for is a promise, and whatever it is asked may be one. States stay as they are: they can be copied over |
| 7 | `lucide-react` is shared by the window | If the library drops an icon, a feature that imports it does not load at all | Icons are built into the feature: only those it uses |
| 8 | `feature.json` has no version, author, license, or least version of Vibeness | Nothing can be updated or offered to the right people | See [feature.json](#featurejson) |
| 9 | `_` is allowed in ids, and stands for the dot in names of tools | `a_b` with a tool `c`, and `a` with a tool `b_c`, are one name for the agent | Ids are lower case letters, digits and single dashes |
| 10 | Fifteen files of our features use classes that belong to no single feature (`dt-…`, `vn-…`) | Whoever learns from them does the same, and every change of the look breaks them | Public are the tokens and `@vibeness/ui`. What others need of these classes becomes a component |

### What is public

| Import | For whom | Promise |
| --- | --- | --- |
| `@vibeness/sdk`, `@vibeness/sdk/window`, `@vibeness/ui`, `@vibeness/markdown`, the public points | everybody | Works for ever |
| `@vibeness/sdk/preview` | whoever wants to try something new | None. The hub does not take it. After some months it becomes public or goes |
| `@vibeness/sdk/internal` | our features and copies of them | None. The hub does not take it |

- **Public in the core:** `add`, `read`, `state`, `stateOf`, `settings`, `action`, `stream`, `every`, `onStop`, `folder`, `terminals`, `profiles.list`,
  and chats: list, read, create, send, stop.
- **Public in the window:** `add`, `read`, `live`, `follow`, `kept`, `call`, `settings`, `onStop`; to read: chats, agents, profiles, client; `app`: chat, page,
  panel, draft, folder, profile. The actions on chats become methods with types; `base.call` with a name in a string becomes internal.
- **Public points:** `AgentKind`, `AgentTool`, `PromptContext`, `CanRemoveChat`, `Command`, `ChatAction`, `Page`, `Panel`, `TopAction`, `Banner`, `AboveComposer`,
  `ComposerAction`, `ComposerFooter`, `ComposerMenu`, `ComposerCommand`, `MessageFooter`, `ToolLook`, `SearchSource`, `ChatMark`, `Shell`, `Card`.
- **Preview:** what replaces whole parts (`Root`, `Feed`, `Composer`, `Sidebar`), and `BeforeSend`, `Pasted`, `First`, `Over`.
- **Internal:** `releases`, `features`, `hosts`, `cloud`, `site`, `bring`, SSH, logins of others.
- `@vibeness/ui` exports 46 names, among them demos and the setters of the theme. Our features use 16, and seven of these set the
  look. Public are the controls.

A public point moves from `@features/composer` to the SDK. Then the message field can be replaced or split, and nobody who adds to it notices.
What features of others declare stays in `@features/<id>`.

Less at first is the safe side: something can always be added, and never taken away.

## 2. Compatibility

**The promise: a feature that was made for 1.0 runs in every later Vibeness.**

1. **Only additions.** A name, a field or a meaning that is public is not removed or changed. A new field that a feature gives is optional.
   New kinds in what it gets (parts of a message, states of a chat) are to be expected, and the types say so.
2. **`api` goes up only when there is no other way.** Then a small layer (`compat/1.ts`) makes the old `v` out of the new one.
   The core speaks all versions; nothing is dropped after two.
3. **`needs`** is the least version of Vibeness, for features that use an addition. An older app is offered the last version of the feature that fits it.
4. **A machine keeps the promise, not we.** Two checks for every release:
   - the public types are a file in the repository, and a change that removes or narrows something fails;
   - a **museum**: features as they were published, never touched again, which have to build, start and do their work.
5. **Better ways do not remove the old one.** It is marked `@deprecated`, and the hub shows it to the author.

What we cannot promise: React is shared, so a new major version of it is the one real risk. Then `api` goes up, and the hub tells whom it concerns.
And a feature may use Node, which is not ours.

## 3. A feature as a repository

`vibeness-feature`, a template on GitHub: *Use this template*, or an agent takes it.

```text
feature.json   core.ts   ui.tsx   api.ts      as in Vibeness itself; the last three as needed
README.md      what it does, with a picture
LICENSE
AGENTS.md      how features are made, for any agent: the guide that the deck has today, for the public SDK
test/          starts the feature in a fake Vibeness with a fake agent
package.json   @vibeness/sdk for types, tests and `check`
```

- **The same format for ours, for those of the user, of a project and of the hub.** Ours stay in `next/features`. Sharing one that somebody
  has made for themself is: put it into a repository, give it an owner.
- `bun run dev`: a fake Vibeness beside the real one, with the feature in it, which follows every change.
- `bun run check`: exactly what the hub checks. So nobody waits for an answer that a machine could have given.
- Several features in one repository are fine: the hub knows the folder.
- Packages of npm are allowed with a lock file. The hub puts only the files that are really used into the archive (the build already lists them), so
  **nothing is installed on the computer of a user, and no script of a package runs there**.

### feature.json

```json
{
  "id": "octocat--weather", "version": "1.2.0", "api": 1, "needs": "1.4",
  "name": "Weather", "description": "One line, as in the list",
  "author": "Octo Cat", "license": "MIT", "repository": "https://github.com/octocat/weather",
  "keywords": ["weather"], "uses": { "network": ["api.weather.example"], "programs": [], "files": "none" }
}
```

- `owner` is the name on GitHub, and only its owner can publish under it. The window shows `octocat/weather`.
- An id is for ever: settings, data and chats remember it. A feature that moves gets a new one, and the old entry in the hub names it.
- A field that is not known is passed over, never an error.
- **`uses` is a statement and no protection**, and the window says so. The check compares it with the code where it can, and a reviewer with the rest.
  It is there now because nobody would add it later. With a process for each feature (6), it can be enforced.

## 4. The hub

### npm, or one of our own?

**Our own, and npm only for the SDK.**

| | npm | Our own |
| --- | --- | --- |
| Review | none: whoever has the account publishes. We would need a list of reviewed versions beside it, and that list *is* the hub | the only way in |
| What runs | a package that need not be what is in the repository | the commit that was reviewed |
| Dependencies | come from others, at any time | in the archive, and reviewed with it |
| A stolen account | an update for everybody | a request that waits for you |
| Work for us | the list, all the same | the list, the check, a static site |

It is what others have come to. Zed pins a commit of the author's repository in one repository of its own
([guide](https://zed.dev/docs/extensions/publishing/publishing-guide)), Raycast takes a pull request and a review
([guide](https://developers.raycast.com/basics/publish-an-extension)). Obsidian reviewed only the first version by hand, and since 2026
[scans every one](https://obsidian.md/blog/future-of-plugins/). The [GlassWorm attacks on Open VSX](https://socket.dev/blog/glassworm-loader-hits-open-vsx-via-suspected-developer-account-compromise)
came with new versions of known extensions, from the stolen account of an author. So **every version is reviewed, and none installs itself.**

### How it works

```text
author ── pull request: repository, commit ──▶ vibeness-hub (public, GitHub)
                                                  │ check: builds, starts, public imports only, license,
                                                  │ uses, what has changed since the last version
                                                  ▼
                                  you: read the change, `bun run approve` signs it
                                                  ▼
                       hub.vibeness.app: static files on Cloudflare ──▶ app, agents, people
```

- **The repository is the database.** One file for each feature: repository, folder, and for every version the commit, the hash of the archive, `needs`,
  the date. History, discussion and rights come with GitHub.
- **You approve by a signature**, with a key that is only on your computer, as for releases. Then neither GitHub nor Cloudflare, nor whoever gets
  into them, can put anything into an app. `approve` first shows the change and what an agent has found in it; the agent advises, you decide.
- **The archive is a copy at the hub**, named by its hash. A repository that disappears breaks nobody.
- **Taking back:** a signed list of versions that must not run. The app looks at it with the updates, turns such a feature off and says why. The list has a
  number that only goes up, so nobody can hand out an old one.

### What is on the site

| Address | What |
| --- | --- |
| `/` and `/f/<owner>/<name>` | a page for people: picture, what it does, what it uses, source. Plain HTML that search engines read |
| `/v1/index.json` | all features, one short record each, signed |
| `/v1/f/<owner>/<name>.json` | one, with all versions |
| `/v1/archive/<hash>.tar.gz` | the files, never changed |
| `/llms.txt`, `/make.md` | for agents: how to search, how to make a feature and hand it in |

- Our own features are in it, too, marked as built in, so that an agent does not make what is there.
- Everybody may read it, also from other websites. No account, no cookies.
- **The app loads the whole index and searches in it by itself**, so the hub never learns what somebody looks for. At about 400 bytes for
  each feature (a guess), a thousand are 0.4 MB before compression.
- When that is too much, `/v1/search` is added in a worker. The rest stays, and older apps go on.

### In the app

- The page of features gets **Find more**: search, a page for each, *Install*. That shows who made it and what it uses, and says plainly that **a feature can do whatever
  you can**.
- *Install* is the approval of exactly this hash, by the mechanism that is there: files into `user-features/`, `approved[id]`. No second way to run code.
- **Updates are offered**, with what is new. *Customize* works as with ours.
- An agent gets a tool to search the hub and may propose a feature in the chat. **Only the user installs**, with a click in the window.
- Also possible: *Install from a repository*, for what is not in the hub, with a clear warning.

## 5. What stays as it is

Points of four kinds, and none that changes a value and hands it on. State with one owner. Steps for data. Scopes that take everything with them. Settings that are
declared. The build on the computer of the user from sources that can be read. Approval by hash. These are what makes the promise above possible.

## 6. The order

1. **Before the release:** the table in section 1, the public types as a file, the first features of the museum.
2. **With the release:** `@vibeness/sdk` on npm, the template.
3. **After it:** the repository of the hub, the check, the site, *Find more*. First with two or three features that we make ourselves *outside* of our
   repository. If one of them needs something internal, the API is not finished, and we learn it before others do. So this is best done while the API is still `preview`.
4. **When there is a need:** a process for each feature, permissions that hold, search on a server.

Step 1 breaks things only for features that exist today, and those are ours.

## 7. For you to decide

- **A license for Vibeness.** The repository is public and has none, so nobody may copy a part of a feature of ours into their own. MIT is on the packages already.
- **Who reviews when you are away.** The proposal: nobody, and versions wait. A second key can be added later.
- **Paid features.** The proposal: not in the hub. Nothing here stands in the way of them.
