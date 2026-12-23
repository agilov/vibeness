# Vibeness as an application

```bash
bun run tauri:build
```

builds the app for this machine into `apps/desktop/src-tauri/target/release/bundle` (on a Mac an `.app`
and a `.dmg`, 25 MB). `scripts/bundle.ts` holds the settings; `tauri:dev` does not use them.

## What differs from a checkout

- The window starts the core, `vibeness-server`, which lies next to it, on a free port with a random token.
- The core ends with the window, also when it crashes: the window holds its standard input open.
- An app from Finder gets no PATH from the terminal, so the core asks the user's shell for it
  (`src/server/packaged.ts`).
- The first folder is that of the profile.
- There is no source code, so *Edit with AI* and *Git & Updates* are off. They need a checkout.

## Before others can download it

- **Signing.** An unsigned app that was downloaded is blocked by macOS. It needs an Apple Developer
  account and the variables from https://v2.tauri.app/distribute/sign/macos/.
- **Intel Macs, Windows and Linux** are not built or tried.
- **Updates** of the app itself do not exist yet.
