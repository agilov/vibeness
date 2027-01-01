# Vibeness Roadmap

What is there is in [docs/FEATURES.md](docs/FEATURES.md) and [docs/CHAT.md](docs/CHAT.md). This is what is not.

## Needs the user

- **A certificate of Apple** (an Apple Developer account). With it, the application can be downloaded with a button, and macOS no longer takes every version for another application.
- **Intel Macs, Windows and Linux**: the application there is not tried. See [docs/RELEASE.md](docs/RELEASE.md).

## With version 1.0.0

- **The public API is sealed** (`bun run --cwd app api --released`), and features of others work in every later version. No release before it does that. See [docs/HUB.md](docs/HUB.md).

## Descriptions of models that come from measuring

What a model is good at is written by the user (Settings, Models). It should be filled by a measurement of our own: what makers say of their models is advertising, and public lists are about other work and grow old. To think through
before it is built:

- **A tournament.** The same task goes to two models, each in a copy of the project of its own. A third one, of another maker, says which result is better and why, without knowing who made which. Every pair is
  judged twice, with the order changed, and a draw is allowed. Wins give a rating for each kind of work, such as finding a bug, a large change, a review, an interface, text.
- **A benchmark of ours.** Tasks with an end that a program can check: tests that fail and have to pass, a mistake that was put into the code. Where that works it is better than a judge, and it checks the judges, too.
- **Where tasks come from.** From the history of the user's own projects: a commit says what was wanted, the tests whether it is there. Nothing of it leaves the computer but to the agents that are used there anyway.
- **What comes out** is a description in one or two sentences with what stands behind it: kinds of work, how many tasks, time and tokens, and the day. The user can change it, and what they wrote is never overwritten.
- **Open:** how many tasks are enough to say anything; what it may cost of a plan, as it runs only when the user starts it; the efforts of a model, each being nearly another model; what happens when a new version comes.

## Looked at and closed

- **Speed** (Jan 1, 2027, WebKit, on an M-series Mac): a chat with 1,500 questions, each with code, a table and 150 words, opens in 0.4 s, and in 0.07 s the next time; with 300 questions in 0.14 s. A key in the
  message field takes 1.5 ms. While an answer arrives there, no frame was later than 20 ms. A list that draws only what is visible is not needed: 18 messages are drawn at once.
