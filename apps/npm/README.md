# Vibeness

**~~Yet another harness~~ Freedom.** One app for the coding agents you already use: Claude Code, Codex, Antigravity and more.

```bash
npx vibeness
```

downloads the application from [its releases](https://github.com/agilov/vibeness/releases) and puts it into your folder of applications. Run it
again to bring it up to date. It needs macOS 14.5 or later and Apple silicon. More on [vibeness.app](https://vibeness.app).

On a server with Linux (x64 or arm64) it installs the program without a window, as a service that the application on your Mac connects to. A server
needs no Node.js for that: `curl -fsSL https://vibeness.app/install.sh | bash` does the same.

For Web DevTools on the page you are developing, see [`@vibeness/devtools`](https://www.npmjs.com/package/@vibeness/devtools).
