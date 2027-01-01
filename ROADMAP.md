# Vibeness Roadmap

What is there is in [docs/FEATURES.md](docs/FEATURES.md) and [docs/CHAT.md](docs/CHAT.md). This is what is not.

## Needs the user

- **A certificate of Apple** (an Apple Developer account). With it, the application can be downloaded with a button, and macOS no longer takes every version for another application.
- **Intel Macs, Windows and Linux**: the application there is not tried. See [docs/RELEASE.md](docs/RELEASE.md).

## Looked at and closed

- **Speed** (Jan 1, 2027, WebKit, on an M-series Mac): a chat with 1,500 questions, each with code, a table and 150 words, opens in 0.4 s, and in 0.07 s the next time; with 300 questions in 0.14 s. A key in the
  message field takes 1.5 ms. While an answer arrives there, no frame was later than 20 ms. A list that draws only what is visible is not needed: 18 messages are drawn at once.
