# Vibeness as an application

`bun run app` builds `next/dist/app/Vibeness Next.app` for this Mac. While it is open, a build goes to `next/dist/app/new` instead.
How releases are made, signed and taken is in [FEATURES.md](FEATURES.md) and [next/README.md](../next/README.md).

## Before others can download it

- **Signing.** macOS blocks an unsigned application that was downloaded. It needs an Apple Developer account and the variables from
  https://v2.tauri.app/distribute/sign/macos/.
- **A key for releases** that is not the one of a checkout, and a place to have the releases.
- **The public API is sealed** with the first release: `bun run --cwd next api --released`.
- **Intel Macs, Windows and Linux** are not tried.
