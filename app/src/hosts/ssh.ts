/**
 * Commands on another computer, with the `ssh` of this one: its settings, its keys and what it knows of others count here, too.
 * A password goes to `ssh` alone, and only when the server itself asks for it. It is neither in what is run nor in any file, and what
 * comes back is without it.
 */
import { execFile, spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface Target {
  address: string;
  user: string;
  port?: number;
  password?: string;
}

export interface Done {
  /** Null: it did not end in time. */
  code: number | null;
  out: string;
  errors: string;
}

export interface SshOptions {
  /** For its input: all at once, or from another program. */
  input?: Uint8Array | NodeJS.ReadableStream;
  ms?: number;
  /** What it says, as soon as it says it. */
  onOut?(all: string): void;
}

const MOST_LETTERS = 2_000_000;

/** What a person has typed: `box.example`, `203.0.113.7:2222`, `root@box`, `[2001:db8::1]:22`. Nothing in it can be an option of `ssh`. */
export function readTarget({ address, user, port }: { address: unknown; user?: unknown; port?: unknown }): Target {
  let host = String(address ?? '').trim().replace(/^ssh:\/\//, '').replace(/\/$/, '');
  let name = String(user ?? '').trim();
  const at = host.lastIndexOf('@');
  if (at !== -1) {
    name ||= host.slice(0, at);
    host = host.slice(at + 1);
  }
  let number = port === undefined || port === null || port === '' ? undefined : Number(port);
  const [, inside, after] = /^\[([^\]]+)\](?::(\d+))?$/.exec(host) ?? /^([^:]+):(\d+)$/.exec(host) ?? [];
  if (inside) {
    host = inside;
    number ??= after ? Number(after) : undefined;
  }
  if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,252}$/.test(host) && !/^[0-9A-Fa-f:]{2,45}(%[\w.-]+)?$/.test(host)) throw new Error('Enter the address of the server, such as 203.0.113.7 or box.example.com');
  if (!/^[A-Za-z_][A-Za-z0-9._-]{0,63}$/.test(name)) throw new Error('Enter the name of the user on the server, such as root');
  if (number !== undefined && !(Number.isInteger(number) && number > 0 && number < 65_536)) throw new Error('The port is a number up to 65535');
  return { address: host, user: name, ...(number !== undefined && { port: number }) };
}

/** As root. With a password, `sudo` reads it from the input, and the command gets none of it, also when `sudo` has not asked. */
export const asRoot = ({ password }: Target, command: string): { script: string; input?: Buffer } =>
  password === undefined ? { script: `sudo -n sh -c ${quoted(command)}` } : { script: `sudo -S -p '' sh -c ${quoted(`exec </dev/null\n${command}`)}`, input: Buffer.from(`${password}\n`) };

/** One word for a shell. */
export const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

/**
 * Before a command: programs are found as in a terminal of the user there, and where agents put themselves. What `ssh` runs has only a short PATH.
 */
export const FINDS = `
_own="$(if command -v timeout >/dev/null 2>&1; then _t='timeout 10'; else _t=; fi; ($_t "\${SHELL:-/bin/sh}" -lc 'printf "\\nPATH=%s\\n" "$PATH"' 2>/dev/null) </dev/null | sed -n 's/^PATH=//p' | tail -n 1)"
PATH="$HOME/.local/bin:\${_own:+$_own:}$PATH"
export PATH
unset _own
`;

/** Answers only for this server. On the way there may be others that ask, such as a jump host from the settings of the user. */
const ASK = `#!/bin/sh
set -f
IFS='
'
for who in $VIBENESS_SSH_ASKED; do
  case "$1" in
    "$who's password"*|"($who) "*) printf '%s\\n' "$VIBENESS_SSH_PASSWORD"; exit 0 ;;
  esac
done
exit 1
`;

/** The names under which `ssh` may ask: as it was typed, and as the settings of the user call it. */
async function askedAs({ address, user, port }: Target): Promise<string> {
  const said = await new Promise<string>((resolve) =>
    execFile('ssh', ['-G', ...(port ? ['-p', String(port)] : []), '-l', user, '--', address], { timeout: 5_000 }, (_error, out) => resolve(out ?? '')),
  );
  const names = said.split('\n').flatMap((line) => /^(?:hostname|hostkeyalias) (\S+)$/.exec(line)?.[1] ?? []);
  return [...new Set([address, ...names])].map((name) => `${user}@${name}`).join('\n');
}

/** Runs a script in the plain shell of the server. */
export async function ssh(target: Target, script: string, { input, ms = 40_000, onOut }: SshOptions = {}): Promise<Done> {
  const { address, user, port, password } = target;
  const asked = password === undefined ? '' : await askedAs(target);
  // The server knows it, and could say it.
  const without = (text: string) => (password === undefined || password.length < 3 ? text : text.replaceAll(password, '[password]'));
  const folder = password === undefined ? null : mkdtempSync(path.join(os.tmpdir(), 'vibeness-ssh-'));
  const asks = folder && path.join(folder, 'ask');
  if (asks) {
    writeFileSync(asks, ASK);
    chmodSync(asks, 0o700);
  }
  const options = {
    ConnectTimeout: 15, ServerAliveInterval: 15, ServerAliveCountMax: 3, LogLevel: 'ERROR',
    // The first time it is believed, as a person would. Another key later is refused.
    StrictHostKeyChecking: 'accept-new',
    // What the user has set up for this server for a terminal is not for us.
    ClearAllForwardings: 'yes', RequestTTY: 'no', RemoteCommand: 'none', PermitLocalCommand: 'no',
    ...(password === undefined ? { BatchMode: 'yes' } : { PubkeyAuthentication: 'no', PreferredAuthentications: 'password,keyboard-interactive', NumberOfPasswordPrompts: 1 }),
  };
  const args = [...Object.entries(options).flatMap(([name, value]) => ['-o', `${name}=${value}`]), ...(port ? ['-p', String(port)] : []), '-l', user, '--', address, `sh -c ${quoted(script)}`];
  return new Promise<Done>((resolve, reject) => {
    const env = { ...process.env, ...(asks && { SSH_ASKPASS: asks, SSH_ASKPASS_REQUIRE: 'force', DISPLAY: process.env.DISPLAY ?? ':0', VIBENESS_SSH_ASKED: asked, VIBENESS_SSH_PASSWORD: password }) };
    const child = spawn('ssh', args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let [out, errors] = ['', ''];
    let isLate = false;
    const late = setTimeout(() => {
      isLate = true;
      child.kill('SIGKILL');
    }, ms);
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      out = (out + text).slice(-MOST_LETTERS);
      onOut?.(without(out));
    });
    child.stderr.setEncoding('utf8').on('data', (text: string) => (errors = (errors + text).slice(-MOST_LETTERS)));
    // It may end before it has read everything.
    child.stdin.on('error', () => {});
    if (input && 'pipe' in input) input.pipe(child.stdin);
    else child.stdin.end(input);
    child.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(late);
      reject(error.code === 'ENOENT' ? new Error('There is no `ssh` on this computer') : error);
    });
    child.on('close', (code) => {
      clearTimeout(late);
      // 255 is that of `ssh` itself.
      if (code === 255 && !isLate) reject(new Error(whyNot(target, without(errors))));
      else resolve({ code: isLate ? null : code, out: without(out), errors: without(errors) });
    });
  }).finally(() => folder && rmSync(folder, { recursive: true, force: true }));
}

function whyNot({ address, user, password }: Target, errors: string): string {
  const said = errors.trim().split('\n').slice(-6).join('\n');
  if (/REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(errors))
    return `${address} has another key than the last time. Either it was set up anew, or somebody else answers in its place. Only the user can know. If it was set up anew, they remove the old key with: ssh-keygen -R ${address}`;
  if (/Permission denied|Too many authentication failures/i.test(errors))
    return password === undefined ? `${address} does not let ${user} in with the SSH keys of this computer. Either the key is not there, or it asks for a passphrase and is not in the agent (ssh-add)` : `${address} does not let ${user} in with this password. It may be wrong, or the server takes no passwords`;
  if (/Could not resolve/i.test(errors)) return `There is no computer with the name ${address}`;
  if (/timed out|Connection refused|No route|unreachable/i.test(errors)) return `${address} does not answer to SSH: ${said}`;
  return `SSH to ${address} did not work: ${said || 'it has said nothing'}`;
}
