# Vibeness as an application

`bun run app` builds `app/dist/app/Vibeness.app` for this Mac. While it is open, a build goes to `app/dist/app/new` instead.
How releases are made, signed and taken is in [FEATURES.md](FEATURES.md) and [app/README.md](../app/README.md).

## How people get it

`curl -fsSL https://vibeness.app/install.sh | bash`, or `npx vibeness`, which is the same script in a package. It downloads the application from the
latest release on GitHub, compares the checksum, and puts it into `/Applications`. Running it again brings Vibeness up to date.

There is no certificate of Apple yet, so the application has a signature that names nobody. macOS refuses such an application when a browser has
downloaded it, and lets it run when `curl` has. So there is no button to download it. Every version counts as another application there, so the
system may ask for the microphone again.

## Publishing one

1. `VIBENESS_RELEASE_KEY=<file> bun run app --version 0.2.0 --pack` makes `app/dist/app/pack`: the archive and its checksum. The key is the one that
   every later release is signed with. `bun run --cwd app pack --new-key <file>` makes it; it must never get lost, nor into the repository.
2. `gh release create v0.2.0 app/dist/app/pack/* --title "Vibeness 0.2.0"`.
3. `apps/site`: `bun run picture` takes the pictures anew, `bun run deploy` publishes the site with `install.sh`. Only after step 2: its command needs a release.
4. `apps/npm`: the version in `package.json`, then `npm publish`. It asks for a second factor.
5. Web DevTools: `bun run --cwd app devtools --version 0.3.0`, then `npm publish` in `app/dist/devtools-package`.

## Still open

- **Signing.** An Apple Developer account and the variables from https://v2.tauri.app/distribute/sign/macos/.
- **An update server** for updates from inside. Until then, the command above.
- **The public API is sealed** with the first release: `bun run --cwd app api --released`.
- **Intel Macs, Windows and Linux** are not tried.
