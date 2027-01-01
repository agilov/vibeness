# The hub: features that people share

**The API is ready for it (Dec 28, 2026), the hub itself is a proposal** and nothing of it is built. How features work is in [FEATURES.md](FEATURES.md).

## 1. What the API needed first

Features and data of users will depend on all of this, so it had to change before the first release.

| # | Was | Why it would hurt | Is now |
| --- | --- | --- | --- |
| 1 | An id was one word: `notes` | A feature of the user called `notes` took the place of ours, with its data, as if it were a copy of it. So any feature we add later would collide with one that somebody has | Features of the hub are `owner--name`, and ours from now on `vibeness--name`. A copy is a copy only if *Customize* has made it |
| 2 | `api` could be the current one or the one before | With `api` 3, everything made for 1 would have stopped | Every version runs, see [Compatibility](#2-compatibility) |
| 3 | The approval covered the `api.ts` of our features | After a release with one comment more in it, everybody would have had to approve every feature that adds to the search | Our points are in the SDK, and that is no part of what is approved |
| 4 | A place with room for one went to the first in order, and a feature sets its own order | An installed feature could take the message field, or the whole window | Ours stays until the **user** picks another one, on the page of features |
| 5 | The SDK had everything our own features need, and `base.call('any.action')` | All of it would have been public, and could never have changed again | Three doors, see [What is public](#what-is-public). A feature only finds what is behind its door |
| 6 | Much was answered at once: `chats.get`, `chats.create`, `AgentTool.offered`, `AgentKind.command` | A feature could never move into a process of its own. That is the only real protection from one that hangs, and the only way to real permissions | In the core half, whatever a feature asks for is a promise, and whatever it is asked may be one. States stay as they are: they can be copied over |
| 7 | Icons come from `lucide-react`, once for the whole window | If the library dropped an icon, a feature that imports it would not load at all | Their names are public like everything else, and a release without one of them fails its tests. Building them into each feature would not help: it is built again with every release |
| 8 | `feature.json` had no version, author, license, or least version of Vibeness | Nothing could be updated or offered to the right people | It has, see [feature.json](#featurejson) |
| 9 | `_` was allowed in ids, and stands for the dot in names of tools | `a_b` with a tool `c`, and `a` with a tool `b_c`, were one name for the agent | Ids are lower case letters, digits and single dashes. Names that are too long for an agent are cut, and stay apart |
| 10 | Remote hosts and the page tools borrowed the classes of the message field | Whoever learns from them does the same, and every change of the look breaks them | `Menu` and `IconButton` in the SDK. Public are the tokens and the controls |

### What is public

| Import | For whom | Promise |
| --- | --- | --- |
| `@vibeness/sdk`, `@vibeness/sdk/window`, `@vibeness/ui`, `@vibeness/markdown`, `react`, `lucide-react` | everybody | Works for ever |
| `@vibeness/sdk/window/preview` | whoever wants to try something new | None. The hub does not take it. After some months it becomes public or goes |
| `@vibeness/sdk/internal`, `@vibeness/sdk/window/internal` | our features and copies of them | None. The hub does not take it |

- **In the core:** `add`, `read`, `state`, `stateOf`, `settings`, `action`, `stream`, `every`, `onStop`, `folder`, the list of profiles, and chats: list, read, create, send, stop, and what a client may.
- **In the window:** `add`, `read`, `live`, `follow`, `kept`, `call`, `settings`, `onStop`; chats, agents, profiles, client; `app`: chat, page, panel, draft, folder, profile, host.
- **Points:** `AgentKind`, `AgentTool`, `PromptContext`, `CanRemoveChat`, `SearchSource`; `Command`, `ChatAction`, `Page`, `Panel`, `TopAction`, `Banner`, `ChatMark`, `AboveComposer`,
  `ComposerAction`, `ComposerFooter`, `ComposerMenu`, `ComposerCommand`, `MessageFooter`, `ToolLook`, `Shell`, `Card`, `Log`.
- **Preview:** what replaces whole parts (`Root`, `Feed`, `Composer`, `Sidebar`), and `Top`, `First`, `SidebarTop`, `ComposerPlace`, `BeforeSend`, `Pasted`, `OverWindow`, `OverPanel`.
- **Internal:** terminals, releases, the list of features, hosts, the relay, the dev server, bringing chats, SSH, logins of others, and `free` for tools.
- `@vibeness/ui` exports more than is public: that is what `app/src/devtools/package/ui.d.ts` says.

- **What a feature gets is a copy** with the public fields and no others, frozen (`src/sdk/shown.ts`). TypeScript alone would not do: whatever is found at run time, somebody uses.
  `base/openly.ts` and `window/openly.tsx` make the public API out of the one of our features. That is also where an older version of it will be made.
- **A chat says on which `host` it is.** The window has those of all hosts, and a `folder` there is none of this computer.
- **Names stay**: of features, states, actions, additions. They are lower case letters, digits, `-` and `_`, and what is found by name has to have one.

Less at first is the safe side: something can always be added, and never taken away.

## 2. Compatibility

**The promise: a feature that was made for 1.0 runs in every later Vibeness.**

1. **Only additions.** A name, a field or a meaning that is public is not removed or changed. A new field that a feature gives is optional.
   New kinds in what it gets (parts of a message, states of a chat) are to be expected, and the types say so.
2. **`api` goes up only when there is no other way.** Then a small layer makes the old `v` out of the new one. There is none yet, because there is only one version.
3. **`needs`** is the least version of Vibeness, for features that use an addition. An older app is offered the last version of the feature that fits it.
4. **A machine keeps the promise, not we.** Two checks for every release:
   - `app/api/1.json` has every public name with its type, also tokens, icons and fields of `feature.json`. What is gone, different, or new and not optional in something that a feature
     gives, fails. A type that is wider and still fits everything goes into `api/allowed.json`, as it was and as it is, with the reason;
   - `app/test/museum`: features as they were published, never touched again, which have to build, start and do their work. Also as they were built at
     version 1.0.0: while a change waits for the user, the last build runs, with the SDK of its time inside.
5. **Version 1.0.0 turns this on:** `bun run --cwd app api --released`. The releases before it promise nothing, and the list may still change (decided on Jan 1, 2027).
6. **Better ways do not remove the old one.** It is marked `@deprecated`, and the hub shows it to the author.

What the machine does not see is the **meaning**: that a list keeps its order, how long something may take. The museum looks at some of it. Times are at least one second for
whatever is asked about a message, ten for how an agent is started, and five for a feature to start; they only get longer.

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

- **The same format for ours, for those of the user, of a project and of the hub.** Ours stay in `app/features`. Sharing one that somebody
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
  "keywords": ["weather"], "uses": { "network": ["api.weather.example"], "programs": ["git"] }
}
```

- `owner` is the name on GitHub, and only its owner can publish under it. The window shows `octocat/weather`.
- An id is for ever: settings, data and chats remember it. A feature that moves gets a new one, and the old entry in the hub names it.
- A field that is not known is passed over, never an error.
- **`uses` is a statement and no protection**, and the window says so. The check compares it with the code where it can, and a reviewer with the rest.
  It is there from the beginning because nobody would add it later. With a process for each feature, it can be enforced.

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

1. ~~Before the release: the table in section 1, the public types as a file, the first features of the museum.~~ Done.
2. **With version 1.0.0:** `api --released`, `@vibeness/sdk` on npm, the template.
3. **After it:** the repository of the hub, the check, the site, *Find more*. First with two or three features that we make ourselves *outside* of our
   repository. If one of them needs something internal, the API is not finished, and we learn it before others do. Three were made that way on Dec 28, 2026, by an agent that knew
   only the documents (`app/test/outsider`: git status, prompt templates, a budget). They work, and what they lacked is in the API now, or can be added: search results that run a command,
   tokens of a message, a point for an answer that is done, opening the settings of a feature.
4. **When there is a need:** a process for each feature, permissions that hold, search on a server.

## 7. For you to decide

- ~~A license for Vibeness.~~ Decided on Dec 28, 2026: MIT.
- **Who reviews when you are away.** The proposal: nobody, and versions wait. A second key can be added later.
- **Paid features.** The proposal: not in the hub. Nothing here stands in the way of them.
