/**
 * Puts Vibeness on another computer, over SSH, and connects it: what an agent does with the tools of `features/hosts`. Every step can
 * be done again, and does no harm if it was done before.
 *
 * What puts it there is the script that everybody can run on a server: https://vibeness.app/install.sh (apps/site/public). The server downloads
 * everything by itself, and nothing goes through this computer.
 */
import type { Cloud } from './cloud.ts';
import type { Hosts } from './hosts.ts';
import { versionFor } from './published.ts';
import { asRoot, FINDS, quoted, ssh, type Target } from './ssh.ts';

const INSTALLER = 'https://vibeness.app/install.sh';
/** For builds of one's own, and tests: what the script is told in the same words. */
const HANDED_ON = ['VIBENESS_FROM', 'VIBENESS_KEY', 'VIBENESS_BUN_FROM', 'VIBENESS_CLOUD_URL'];
/** Over a slow line. */
const MOST_MINUTES = 60;

export interface SetupOptions {
  version: string;
  cloud: Cloud;
  hosts: Hosts;
}

export interface Seen {
  /** How it calls itself, if it has a name of its own. */
  hostname: string | null;
  system: string;
  name: string;
  arch: string;
  isMusl: boolean;
  hasAvx2: boolean;
  isRoot: boolean;
  home: string;
  service: 'system' | 'user' | 'none';
  /** Of a service of the user: it also runs while they are not signed in. */
  stays: boolean;
  freeKb: number;
  /** Those of `PROGRAMS` that are there. */
  programs: string[];
  /** How to call the Vibeness that is there. */
  program: string | null;
  isRunning: boolean;
  /** Why it must not be put there now: something is in its place that does not answer, or is not ours. */
  inTheWay: string | null;
}

export interface AgentThere {
  title: string;
  missing: boolean;
  /** Null: nobody knows. */
  signedIn: boolean | null;
}

const HOME = '$HOME/.vibeness';
/** Finds it wherever it was put, and says nothing if it is not there. */
const PROGRAM = `for p in "${HOME}/program/vibeness" "$(command -v vibeness 2>/dev/null)" /usr/local/bin/vibeness; do if [ -n "$p" ] && [ -x "$p" ]; then printf '%s' "$p"; break; fi; done`;

/** Agents, and what some of them need. */
const PROGRAMS = ['claude', 'codex', 'agy', 'pi', 'gemini', 'opencode', 'goose', 'node', 'npx', 'curl'];

const LOOK = `
say() { printf '%s=%s\\n' "$1" "$2"; }
say system "$(uname -s)"
say arch "$(uname -m)"
say name "$( (. /etc/os-release && printf '%s' "$PRETTY_NAME") 2>/dev/null)"
if ls /lib/ld-musl-* >/dev/null 2>&1; then say musl 1; fi
if grep -q avx2 /proc/cpuinfo 2>/dev/null; then say avx2 1; fi
say hostname "$(uname -n)"
say uid "$(id -u)"
say home "$HOME"
say free "$(df -Pk "$HOME" 2>/dev/null | awk 'NR==2 {print $4}')"
if [ -d /run/systemd/system ]; then
  if [ "$(id -u)" = 0 ]; then say service system
  elif XDG_RUNTIME_DIR="\${XDG_RUNTIME_DIR:-/run/user/$(id -u)}" systemctl --user show-environment >/dev/null 2>&1; then
    say service user
    say stays "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null)"
  fi
fi
say programs "$(${FINDS}for one in ${PROGRAMS.join(' ')}; do if command -v "$one" >/dev/null 2>&1; then printf '%s ' "$one"; fi; done)"
p="$(${PROGRAM})"
say program "$p"
quick() { if command -v timeout >/dev/null 2>&1; then timeout 10 "$@"; else "$@"; fi; }
if [ -n "$p" ] && [ -f "${HOME}/server.json" ] && quick "$p" devices >/dev/null 2>&1; then say running 1
else
  if command -v pgrep >/dev/null 2>&1 && pgrep -u "$(id -u)" -f 'vibeness/program/(program|release)' >/dev/null 2>&1; then say stuck 1; fi
  for unit in /etc/systemd/system/vibeness.service "$HOME/.config/systemd/user/vibeness.service"; do
    if [ -f "$unit" ] && ! grep -qF "$HOME/.vibeness/program/start" "$unit"; then say foreign "$unit"; fi
  done
fi
say end 1
`;

export class ServerSetup {
  constructor(private readonly options: SetupOptions) {}

  async look(target: Target): Promise<Seen> {
    const { code, out } = await ssh(target, LOOK, { ms: 60_000 });
    const said = Object.fromEntries(out.split('\n').flatMap((line) => (/^\w+=/.test(line) ? [[line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]] : [])));
    if (!said.system) throw new Error(`The server lets us in, but does not run commands. It has said: ${out.trim().slice(0, 300) || 'nothing'}`);
    // Half an answer would look like a server without Vibeness.
    if (code !== 0 || said.end !== '1') throw new Error('The server did not say everything in time. Try it again; if it stays like that, its login shell or Vibeness there may hang');
    return {
      inTheWay: said.stuck === '1' ? 'Vibeness is there and its program runs, but it does not answer. Look at its log and start it again with its service; it is not replaced by itself, because agents may be at work' : said.foreign ? `There is a service for Vibeness that was not set up from here: ${said.foreign}. Ask the user what it is` : null,
      hostname: said.hostname && !/^localhost\b/.test(said.hostname) ? said.hostname.split('.')[0]! : null,
      system: said.system, name: said.name || said.system, arch: said.arch ?? '', isMusl: said.musl === '1', hasAvx2: said.avx2 === '1', isRoot: said.uid === '0', home: said.home ?? '',
      service: said.service === 'system' || said.service === 'user' ? said.service : 'none', stays: said.service !== 'user' || said.stays === 'yes',
      freeKb: Number(said.free) || 0, programs: (said.programs ?? '').split(' ').filter(Boolean), program: said.program || null, isRunning: said.running === '1',
    };
  }

  /** `name`: how it is called in Vibeness; without one, as it calls itself. `tell`: what it is doing. */
  async install(target: Target, name: string | null, tell: (what: string) => void): Promise<Seen> {
    const seen = await this.look(target);
    if (seen.isRunning) return seen;
    if (seen.inTheWay) throw new Error(seen.inTheWay);
    // On a Mac, the script would install the application.
    if (seen.system !== 'Linux') throw new Error(`Vibeness runs on servers with Linux, and this is ${seen.name}`);
    tell('Looking which version it gets');
    const told: Record<string, string> = Object.fromEntries(HANDED_ON.flatMap((key) => (process.env[key] ? [[key, process.env[key]!]] : [])));
    if (!told.VIBENESS_FROM) told.VIBENESS_VERSION = await versionFor(this.options.version);
    const called = plain(name ?? '');
    if (called) told.VIBENESS_NAME = called;
    const { code, out, errors } = await ssh(target, installing(process.env.VIBENESS_INSTALLER || INSTALLER, told), {
      ms: MOST_MINUTES * 60_000,
      onOut: (all) => {
        const line = all.trim().split('\n').at(-1)?.trim();
        if (line) tell(line);
      },
    });
    if (code === null) throw new Error(`It was not done within ${MOST_MINUTES} minutes. The last it said: ${out.trim().split('\n').at(-1) || 'nothing'}`);
    if (code !== 0) throw new Error(`Vibeness could not be installed there: ${(errors.trim() || out.trim()).slice(-2_000)}`);
    const after = await this.look(target);
    if (after.stays) return after;
    // Or it would end when the user signs out, and not come back after a new start of the server. That needs root.
    const { script, input } = asRoot(target, `loginctl enable-linger ${quoted(target.user)}`);
    await ssh(target, script, { input });
    return this.look(target);
  }

  /** Into the account and into the list of this computer. The way there is that of SSH, so nobody has to compare codes. */
  async connect(target: Target, profile: string): Promise<{ id: string; name: string; agents: AgentThere[] }> {
    const { cloud, hosts } = this.options;
    const { account } = cloud.state.get();
    if (account === null) throw new Error('This computer is not signed in to Vibeness Cloud. The user does that under Settings → Remote hosts');
    const call = `p="$(${PROGRAM})"; [ -n "$p" ] || { echo 'Vibeness is not on this server' >&2; exit 1; }; "$p"`;
    let allowing: Promise<unknown> | null = null;
    let trouble: Error | null = null;
    const login = await ssh(target, `${call} login </dev/null`, {
      ms: 60_000,
      onOut: (all) => {
        const [, code] = /link\?code=([A-Z]{4}-[A-Z]{4})/.exec(all) ?? [];
        if (code) allowing ??= cloud.allow(code).catch((error: Error) => (trouble = error));
      },
    });
    await allowing;
    if (trouble) throw trouble;
    const [, email] = /Signed in as (.+)\.$/m.exec(login.out) ?? [];
    if (!email) throw new Error(`The server could not sign in to Vibeness Cloud: ${(login.errors || login.out).trim().slice(-600) || 'it took too long'}`);
    if (email !== account) throw new Error(`This server is in another account of Vibeness Cloud (${email}). If it is that of the user, sign it out there with \`vibeness logout\` and connect it again`);
    const paired = await ssh(target, `${call} pair cloud </dev/null`);
    const [link] = /vb2:[\w-]+/.exec(paired.out) ?? [];
    if (!link) throw new Error(`The server has given no link: ${(paired.errors || paired.out).trim().slice(-600)}`);
    const id = await hosts.add(link, profile);
    return { id, name: hosts.list.get().find((h) => h.id === id)?.name ?? target.address, agents: await hosts.agentsAt(id, profile) };
  }
}

/** Nothing that could be an option of the program. */
const plain = (name: string) => name.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/^[\s.-]+/, '').trim().slice(0, 60);

/** What one would type there, apart from the variables. The script is taken whole before it runs, so that the reason is known if there is none. */
const installing = (from: string, told: Record<string, string>) => `
command -v curl >/dev/null 2>&1 || { echo 'curl is missing on the server, install it first' >&2; exit 1; }
script="$(curl -fsSL --retry 3 --connect-timeout 20 ${quoted(from)})" || { echo ${quoted(`The installer could not be downloaded there from ${from}`)} >&2; exit 1; }
if command -v bash >/dev/null 2>&1; then shell=bash; else shell=sh; fi
printf '%s\n' "$script" | env ${Object.entries(told).map(([key, value]) => `${key}=${quoted(value)}`).join(' ')} "$shell"
`;
