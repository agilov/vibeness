import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import path from 'node:path';

/**
 * One chat, open in Claude Code and in Vibeness at the same time.
 *
 * Reading: Claude Code writes every step to its transcript, and lists its open sessions in
 * `<config>/sessions`. Neither format is documented, so everything here tolerates surprises.
 *
 * Writing: a hook of Claude Code waits in the background of each open session. Vibeness hands it a
 * message, the hook ends with code 2, and Claude Code wakes the session with that message, or adds it
 * to the running turn. The session stays one process, so its history cannot fall apart.
 */

export interface OpenClaudeSession {
  sessionId: string;
  pid: number;
  cwd: string;
  name: string | null;
  busy: boolean;
  app: 'terminal' | 'desktop';
}

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/** Sessions a person has open now. Agents that programs start, Vibeness included, are left out. */
export function openClaudeSessions(configDir: string): OpenClaudeSession[] {
  const dir = path.join(configDir, 'sessions');
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  const sessions: OpenClaudeSession[] = [];
  for (const file of files) {
    try {
      const raw = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as Record<string, unknown>;
      const app = { cli: 'terminal', 'claude-desktop': 'desktop' }[String(raw.entrypoint)] as
        | OpenClaudeSession['app']
        | undefined;
      if (!app || raw.kind !== 'interactive') continue;
      if (typeof raw.sessionId !== 'string' || !SESSION_ID.test(raw.sessionId)) continue;
      if (typeof raw.pid !== 'number' || !isAlive(raw.pid)) continue;
      sessions.push({
        sessionId: raw.sessionId,
        pid: raw.pid,
        cwd: typeof raw.cwd === 'string' ? raw.cwd : '',
        name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : null,
        busy: raw.status === 'busy',
        app,
      });
    } catch {
      // Being written right now, or another format.
    }
  }
  return sessions;
}

/** Also a file name, so nothing else may pass. */
const SESSION_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// ─── Messages ───────────────────────────────────────────────────────────────

const MESSAGE = /<vibeness-message id="([\w-]+)">\n([\s\S]*?)\n<\/vibeness-message>/g;

const frame = (id: string, text: string) =>
  'The user opened this session in Vibeness, too, and wrote there:\n' +
  // The text must not be able to end the frame.
  `<vibeness-message id="${id}">\n${text.replaceAll('</vibeness-message', '<\\/vibeness-message')}\n</vibeness-message>\n`;

/** Finds what the user wrote in Vibeness in a record of the transcript. */
export function readVibenessMessages(text: string): Array<{ id: string; text: string }> {
  return [...text.matchAll(MESSAGE)].map(([, id, body]) => ({
    id,
    text: body.replaceAll('<\\/vibeness-message', '</vibeness-message'),
  }));
}

// ─── The hook ───────────────────────────────────────────────────────────────

/** Claude Code starts one after each of these, so an open session always has a fresh one. */
const EVENTS = ['SessionStart', 'UserPromptSubmit', 'Stop'] as const;
const HOOK_FILE = 'claude-hook.sh';

/**
 * Waits for messages without using the CPU: \`read\` sleeps on a pipe until Vibeness writes to it.
 * Every 30 seconds it checks that it is still needed. Works with the bash 3.2 of macOS.
 */
const HOOK = `#!/bin/bash
# Lets Vibeness add messages to a session that is open in Claude Code. Installed by Vibeness;
# turn it off there, on the page of the harness Claude Code.
root="$(cd "$(dirname "$0")" && pwd)"
export LC_ALL=C
input="$(cat)"
session="$(printf '%s' "$input" | tr -d '\\n' | sed -n 's/^[^}]*"session_id" *: *"\\([0-9a-fA-F-]*\\)".*/\\1/p')"
[ \${#session} -eq 36 ] || exit 0

# One-shot runs and agents of other programs would wait for this hook before they end.
claude="\${CLAUDE_PID:-$PPID}"
case " $(ps -o command= -p "$claude") " in
  *" -p "* | *" --print "* | *" --input-format "* | *" --print="* | *" --input-format="*) exit 0 ;;
esac

umask 077
dir="$root/$session"
mkdir -p "$dir/inbox" "$dir/taken"
pipe="$dir/pipe.$$"
mkfifo "$pipe" || exit 0
trap 'rm -f "$pipe"' EXIT
exec 3<>"$pipe"
echo $$ >"$dir/waiter.$$" && mv "$dir/waiter.$$" "$dir/waiter"

while :; do
  found=
  for file in "$dir"/inbox/*.txt; do
    # Moving is atomic: a message is delivered once, even if two hooks look at the same time.
    name="$(basename "$file")"
    [ -f "$file" ] && mv "$file" "$dir/taken/$name" 2>/dev/null && cat "$dir/taken/$name" >&2 && found=1
    rm -f "$dir/taken/$name"
  done
  [ -n "$found" ] && exit 2
  read -r -t 30 -u 3 _
  kill -0 "$claude" 2>/dev/null || exit 0
  [ "$(cat "$dir/waiter" 2>/dev/null)" = "$$" ] || exit 0
done
`;

type HookEntry = { hooks?: Array<{ command?: unknown }> };
type ClaudeSettings = { hooks?: Record<string, HookEntry[]> } & Record<string, unknown>;

export class LiveClaude {
  /** Private to the user: whoever can write here can talk to the agent. */
  private readonly dir: string;

  constructor(vibenessHome: string) {
    this.dir = path.join(vibenessHome, 'live');
  }

  private get hookPath(): string {
    return path.join(this.dir, HOOK_FILE);
  }

  private isOurs = (entry: HookEntry) =>
    Boolean(entry?.hooks?.some((h) => typeof h.command === 'string' && h.command.includes(HOOK_FILE)));

  private readSettings(configDir: string): ClaudeSettings {
    const file = path.join(configDir, 'settings.json');
    if (!existsSync(file)) return {};
    try {
      const settings = JSON.parse(readFileSync(file, 'utf8')) as ClaudeSettings;
      if (settings && typeof settings === 'object' && !Array.isArray(settings)) return settings;
    } catch {
      // Reported below: never overwrite a file we cannot read.
    }
    throw new Error(`${file} is not valid JSON. Fix it first, so that your settings are not lost.`);
  }

  isInstalled(configDir: string): boolean {
    try {
      const { hooks } = this.readSettings(configDir);
      return EVENTS.every((event) => hooks?.[event]?.some(this.isOurs)) && existsSync(this.hookPath);
    } catch {
      return false;
    }
  }

  /** Adds the hook to, or removes it from, the user's settings of Claude Code. Keeps everything else. */
  setInstalled(configDir: string, installed: boolean): void {
    const settings = this.readSettings(configDir);
    const hooks: Record<string, HookEntry[]> = { ...settings.hooks };
    for (const event of EVENTS) {
      const others = (hooks[event] ?? []).filter((entry) => !this.isOurs(entry));
      if (installed) others.push(this.entry());
      if (others.length > 0) hooks[event] = others;
      else delete hooks[event];
    }
    const next: ClaudeSettings = { ...settings, hooks };
    if (Object.keys(hooks).length === 0) delete next.hooks;

    if (installed) {
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      writeFileSync(this.hookPath, HOOK, { mode: 0o700 });
    }
    mkdirSync(configDir, { recursive: true });
    const link = path.join(configDir, 'settings.json');
    // The file may be a link into somebody's dotfiles.
    const file = existsSync(link) ? realpathSync(link) : link;
    if (existsSync(file)) copyFileSync(file, `${file}.before-vibeness`);
    writeFileSync(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`);
    renameSync(`${file}.tmp`, file);
  }

  private entry() {
    const quoted = `'${this.hookPath.replaceAll("'", `'\\''`)}'`;
    return {
      hooks: [
        // `exec`: no extra shell between Claude Code and the hook.
        { type: 'command', command: `exec /bin/bash ${quoted}`, asyncRewake: true, timeout: 604_800 },
      ],
    };
  }

  private waiter(sessionId: string): number | null {
    try {
      const pid = Number(readFileSync(path.join(this.dir, sessionId, 'waiter'), 'utf8'));
      return pid > 0 && isAlive(pid) && existsSync(path.join(this.dir, sessionId, `pipe.${pid}`)) ? pid : null;
    } catch {
      return null;
    }
  }

  /** Whether a message would arrive now. A busy session takes it at its next stop at the latest. */
  isListening(sessionId: string): boolean {
    return SESSION_ID.test(sessionId) && this.waiter(sessionId) !== null;
  }

  /** Hands a message to the open session. Returns its id, which the transcript will repeat. */
  send(sessionId: string, text: string): string {
    if (!SESSION_ID.test(sessionId)) throw new Error('Unknown session');
    const id = `vn-${randomUUID()}`;
    const dir = path.join(this.dir, sessionId);
    mkdirSync(path.join(dir, 'inbox'), { recursive: true, mode: 0o700 });
    // The time first: messages arrive in the order they were written.
    const file = path.join(dir, 'inbox', `${Date.now()}-${id}`);
    writeFileSync(file, frame(id, text), { mode: 0o600 });
    renameSync(file, `${file}.txt`);
    this.wake(sessionId);
    return id;
  }

  /** Forgets messages the session never took, and returns how many there were. */
  discard(sessionId: string): number {
    const inbox = path.join(this.dir, sessionId, 'inbox');
    let count = 0;
    try {
      for (const file of readdirSync(inbox)) {
        rmSync(path.join(inbox, file), { force: true });
        if (file.endsWith('.txt')) count++;
      }
    } catch {
      // Nothing was ever sent.
    }
    return count;
  }

  private wake(sessionId: string): void {
    const pid = this.waiter(sessionId);
    if (!pid) return; // The next hook looks into the inbox first.
    try {
      const pipe = openSync(
        path.join(this.dir, sessionId, `pipe.${pid}`),
        constants.O_WRONLY | constants.O_NONBLOCK,
      );
      writeSync(pipe, '\n');
      closeSync(pipe);
    } catch {
      // It has just ended. The message stays in the inbox for the next one.
    }
  }
}
