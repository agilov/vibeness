# 2. Harnesses as a table, own config folder

**Now:** a grid of tiles; a click opens a separate page with a card where everything follows in one stream.
The folder of a harness cannot be changed.

## Table
Columns: logo, name, status (Connected / Sign in required / Not installed / Not added, plus Active for the
current one), account, version (muted), Visible switch (works without opening the row), chevron.

- Added harnesses first, then the ones from the catalogue as a group. "Add your own" stays.
- A narrow window drops version, then account.
- A click on a row opens its settings below it, another click closes them. One row open at a time.
  Works with the keyboard and tells assistive technology whether it is open.

## An open row
1. **Next step**, only when the harness is not ready: one main button (Add, Install in Terminal, Sign in in
   Terminal) with its command to copy. No list of three steps.
2. **Settings**, one list, name on the left, value and action on the right:
   - Account: the account, "Switch account…"
   - Config folder: the path, "Choose…", "Reset to default"
   - Connection: "Test & refresh models", the result in the same line
3. **Bottom:** "Use <name>" if ready and not active; a quiet "Remove", not for built-in ones.

No cards in cards, explanations of one line at most, nothing shown that does not apply.

## From a new chat
- The settings of a harness open Settings → Harnesses with its row open and in view. So does picking a
  harness that is not ready.
- Escape and "← Chats" lead back to the new chat; the text typed there is kept.

## Config folder
The folder where a harness keeps its login, settings and history (`~/.claude`, `~/.codex`), not the project folder.

- Chosen with the same control as the default folder of a profile. One value per profile and harness.
- It changes the account and the visible history: say so in one line, then check the status again.
- Files are never moved or deleted, neither on reset nor when the profile is deleted.
- Open chats keep the old folder; new and reopened ones use the new one.
- The same folder counts everywhere: starting the agent, sign-in check, built-in terminal, session history.
- **Default means "variable not set"**, not an explicit `~/.claude`: Claude Code keeps its login elsewhere
  when the variable is set.
- In a profile with logins of its own, the default folder of the computer cannot be chosen.
- For harnesses with a variable: Claude `CLAUDE_CONFIG_DIR`, Codex `CODEX_HOME`, Pi `PI_CODING_AGENT_DIR`,
  own harnesses with an `isolationEnvVar`. Not shown for the others unless they document one.

**Tests:** opening rows, the way from a new chat, choosing and resetting a folder, profiles kept apart.
