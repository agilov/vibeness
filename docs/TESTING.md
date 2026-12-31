# Testing

Vibeness takes everything it knows from its surroundings: agents from `PATH`, logins from `HOME`, its own data from a folder.
So there is no test mode in the product. Tests give the same code other surroundings.

```bash
bun run typecheck
bun run test                            # everything
bun run --cwd app test composer feed   # some suites, each in a process of its own
bun run --cwd app shot                 # pictures of every screen
```

- `app/test/help.ts` starts a core or the whole program in a temporary home, and has the steps that many tests share.
- `app/test/fake-agent.mjs` is an agent that does what a message says: `ask`, `permit edit a.ts`, `count 300 20`. Its first lines list
  all words. A new behaviour of an agent is a new word there.
- `app/test/fake-bin` has the programs of the agents, for what is asked of them without a chat.
- The window is tested in Chromium and in WebKit, which is what the application uses on a Mac. While the screen of a
  Mac is locked, WebKit gets no clicks, not even on an empty page: every test of the window fails in it then.
- `SHOTS=<folder>` lets the suites of the window leave pictures there.

By hand, with your login and a little of your limit: `real`, `real:work`, `real:devtools`, `real:host`, `real:import` in `app`. With Docker, and without any login: `real:install`
(the installer for servers in clean containers) and `bun test/real-server.ts` (the same over SSH, and connecting).

`bun run --cwd app user <person>` lets a model use the application like a person and write down what it stumbles over. The people are
in `app/test/user/people.ts`, and what they may allow an agent in `rules.ts`. A night of it: [USER-TEST-2026-12-29.md](USER-TEST-2026-12-29.md).
