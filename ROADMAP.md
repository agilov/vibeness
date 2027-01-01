# Vibeness Roadmap

What is there is in [docs/FEATURES.md](docs/FEATURES.md) and [docs/CHAT.md](docs/CHAT.md). This is what is not.

## Needs the user

- **A certificate of Apple** (an Apple Developer account). With it, the application can be downloaded with a button, and macOS no longer takes every version for another application.
- **Intel Macs, Windows and Linux**: the application there is not tried. See [docs/RELEASE.md](docs/RELEASE.md).

## Secrets that an agent can use and not read

The vault is there, and writes a secret into a file for variables when the user allows it (feature `vibeness--vault`). Then the agent can read it there. Decided on Dec 23, 2026, and not begun:

- **Decided: the agent gets a placeholder, and a local proxy in the core puts the real value into the request**, as Docker Sandboxes and Infisical Agent Vault do.
  - Programs are given another address: `http://127.0.0.1:<port>/<service>` instead of the API, through the setting or variable they have for it. The proxy opens the HTTPS connection itself, so no certificates are needed. Tried with wrangler on 2026-12-23: `CLOUDFLARE_API_BASE_URL` and a placeholder token reached a local proxy, which swapped the token.
  - Vibeness knows the settings of common tools and SDKs and sets them for the agent's processes. For the rest the agent calls the local address with curl, or runs one approved command (below).
  - Not now: intercepting all traffic with `HTTPS_PROXY` and an own certificate. Return to it only if important tools cannot change their address.
  - Every chat has its own placeholders; they stop working when it is closed.
  - Each service has a fixed destination that the agent cannot change. The value goes only into the authorization header, never into the body or the address, or the agent could post the placeholder somewhere and read the key back.
  - Redirects to other domains never carry the value, and it is removed from responses.
  - Each host runs its own proxy. A value sent from another host is kept in memory for as long as the approval lasts and is not written to disk.
  - Work without the person needs approvals given in advance: secret, service, actions, period.
- SSH: a small agent that signs with keys from the vault and asks the person. Use the system or 1Password agent when there is one.
- What a proxy cannot do (database passwords, request signing such as AWS, publishing with one-time codes): run one approved command with the secret in its environment and mask it in the output.
- Files: `.env` holds placeholders or test keys. The real value is written only when the person insists, never into files tracked by git.
- The approval names the secret, the agent and chat, the reason, the exact command or domain, and how long it lasts. It is bound to all of these, so a changed request asks again.
- The proxy hides the key, not the power it gives: reading may be allowed for longer, changes ask each time.
- Without a sandbox the agent runs as the same user. The vault must not trust "a local process"; full protection also needs the agent isolated from the vault.
- Between hosts a secret is encrypted for the receiving host. Prefer keys made for that host over copies.

## Agents that know their surroundings

Agents can list, search and read the other chats, where the user allows it. Not there:

- **Facts about models**: what goes in (pictures, sound), context, price. From a public catalogue such as `https://models.dev/api.json` (7 MB: the core fetches it, agents never do). Unknown stays "unknown".
- **Facts about hosts**: measured hardware, and a note of the user ("the GPU box").

## The same setup on every computer

Skills, MCP servers and `CLAUDE.md` of an agent, brought from one host to another. No engine that compares and merges: an agent gets a clear task with both places, compares by itself, keeps
what belongs to a computer (paths, services) and adapts the rest.

## Looked at and closed

- **Speed** (Jan 1, 2027, WebKit, on an M-series Mac): a chat with 1,500 questions, each with code, a table and 150 words, opens in 0.4 s, and in 0.07 s the next time; with 300 questions in 0.14 s. A key in the
  message field takes 1.5 ms. While an answer arrives there, no frame was later than 20 ms. A list that draws only what is visible is not needed: 18 messages are drawn at once.
