# Vibeness as an application

`bun run app` builds `app/dist/app/Vibeness.app` for this Mac. While it is open, a build goes to `app/dist/app/new` instead.
How releases are made, signed and taken is in [FEATURES.md](FEATURES.md) and [app/README.md](../app/README.md).

## How people get it

`curl -fsSL https://vibeness.app/install.sh | bash`, or `npx vibeness`, which is the same script in a package. It downloads the application from the
latest release on GitHub, compares the checksum, and puts it into `/Applications`. Running it again brings Vibeness up to date.

After that, Vibeness brings itself up to date: once a day it asks the latest release on GitHub for `latest.json`, and shows a new version in the header and under
Settings, Updates. One click downloads and uses it, while agents go on working. When a release needs a newer application around it, that replaces itself,
and Vibeness starts again. Versions up to 0.2.1 do not know where to ask and need the command above once.

On a server with Linux (x64 or arm64) the same command installs the program without a window: a signed release, and the Bun it runs with. It goes to
`~/.vibeness/program`, with a service of systemd, or started with cron where there is none. Running it again brings it to the newest version. Agents
that are at work there end with that; an update from a connected desktop does not disturb them. If the new version does not start, the one before
is put back. On Alpine, which has no `bash`, it ends with `| sh`. `VIBENESS_VERSION=0.2.0` installs that version:
`curl -fsSL https://vibeness.app/install.sh | VIBENESS_VERSION=0.2.0 bash`.

There is no certificate of Apple yet, so the application has a signature that names nobody. macOS refuses such an application when a browser has
downloaded it, and lets it run when `curl` has. So there is no button to download it. Every version counts as another application there, so the
system may ask for the microphone again.

## Publishing one

The key is the one that every later release is signed with. `bun run --cwd app pack --new-key ~/keys/vibeness.pem` makes it, once. Keep a copy: without it,
nobody who has Vibeness gets another release. It must never get into the repository.

1. `VIBENESS_RELEASE_KEY=~/keys/vibeness.pem bun run app --version 0.2.0 --pack --notes new.md` makes `app/dist/app/pack`: the application, the archives for
   servers, their checksums, `release.json`, by which a desktop finds a version that fits, and `latest.json` with `vibeness-0.2.0.release` for updates from
   inside. `latest.json` names the archive of the application, so upload both from the same build. What is in `new.md` is shown there. The first time, it writes the public half of the key into
   `apps/site/public/install.sh`: commit that. Later it refuses another key.
2. Push, then `gh release create v0.2.0 app/dist/app/pack/* --title "Vibeness 0.2.0"`. All files belong to it, and the tag is `v` and the version.
3. `apps/site`: `bun run picture` takes the pictures anew, `bun run deploy` publishes the site with `install.sh`. Only after step 2: its command needs a release.
4. `apps/npm`: the version in `package.json`, then `npm publish`. It asks for a second factor.
5. Web DevTools: `bun run --cwd app devtools --version 0.3.0`, then `npm publish` in `app/dist/devtools-package`.

### For servers of a build from development

Such a build is not published, so its servers get the newest release that speaks as it does. When `TALK` (`app/src/hosts/link.ts`) has changed since then, there
is none, and `hosts_install` says so. A prerelease is enough, and people who install Vibeness do not get it:

```bash
VIBENESS_RELEASE_KEY=~/keys/vibeness.pem bun run --cwd app server:pack --version 0.3.0-beta.1
gh release create v0.3.0-beta.1 app/dist/server-pack/* --prerelease --title "Vibeness 0.3.0-beta.1"
```

## Still open

- **Signing.** An Apple Developer account and the variables from https://v2.tauri.app/distribute/sign/macos/.
- **The public API is sealed with version 1.0.0**, and with none before: `bun run --cwd app api --released`. Until then, a release may still change it.
- **The application on Intel Macs, Windows and Linux** is not tried.
