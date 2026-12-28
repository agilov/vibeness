/**
 * Puts Vibeness on another computer, over SSH, and connects it: what an agent does with the tools of `features/hosts`. Every step can
 * be done again, and does no harm if it was done before.
 *
 * On the server, everything lies in `~/.vibeness-next/program`: Bun, the program, its first release and `vibeness-next` to call it. It
 * belongs to the user who has signed in, and agents work there as this user. With systemd it is a service, of the computer for root and
 * of the user otherwise.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { headOf } from '../program/releases.ts';
import type { Cloud } from './cloud.ts';
import type { Hosts } from './hosts.ts';
import { asRoot, quoted, ssh, type Target } from './ssh.ts';

const BUN = '1.3.11';
/** Of https://github.com/oven-sh/bun/releases, SHASUMS256.txt: only these very files are put on a server. */
const BUNS: Record<string, string> = {
  'linux-x64': '8611ba935af886f05a6f38740a15160326c15e5d5d07adef966130b4493607ed',
  'linux-x64-baseline': 'abe346f63414547cdf6b35b7a649a490c728b93d006226156923918a84c0e59b',
  'linux-x64-musl': 'b0fce3bc4fab52f26a1e0d8886dc07fd0c0eb2a274cb343b59c83a2d5997b5b1',
  'linux-x64-musl-baseline': '2fa2b697f14ada86a28df771d3876ca7606d7453b2339454893b1937aa9c0c7e',
  'linux-aarch64': 'd13944da12a53ecc74bf6a720bd1d04c4555c038dfe422365356a7be47691fdf',
  'linux-aarch64-musl': '0f5bf5dc3f276053196274bb84f90a44e2fa40c9432bd6757e3247a8d9476a3d',
};
const MOST_MINUTES = 15;
const NEEDS_KB = 400_000;

export interface SetupOptions {
  /** For what was downloaded. */
  cache: string;
  release: string;
  version: string;
  /** Who has to have signed the releases that the server takes. Null: the program is too old to say. */
  trust: { key: string; unsigned: boolean } | null;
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

const HOME = '$HOME/.vibeness-next';
/** Finds it wherever it was put, and says nothing if it is not there. */
const PROGRAM = `for p in "${HOME}/program/vibeness-next" "$(command -v vibeness-next 2>/dev/null)" /usr/local/bin/vibeness-next; do if [ -n "$p" ] && [ -x "$p" ]; then printf '%s' "$p"; break; fi; done`;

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
own="$( ("\${SHELL:-/bin/sh}" -lc 'printf "\nPATH=%s\n" "$PATH"' 2>/dev/null) </dev/null | sed -n 's/^PATH=//p' | tail -n 1)"
say programs "$(PATH="$HOME/.local/bin:$own:$PATH"; for one in ${PROGRAMS.join(' ')}; do if command -v "$one" >/dev/null 2>&1; then printf '%s ' "$one"; fi; done)"
p="$(${PROGRAM})"
say program "$p"
quick() { if command -v timeout >/dev/null 2>&1; then timeout 10 "$@"; else "$@"; fi; }
if [ -n "$p" ] && [ -f "${HOME}/server.json" ] && quick "$p" devices >/dev/null 2>&1; then say running 1
else
  if command -v pgrep >/dev/null 2>&1 && pgrep -u "$(id -u)" -f 'vibeness-next/program/(program|release)' >/dev/null 2>&1; then say stuck 1; fi
  for unit in /etc/systemd/system/vibeness-next.service "$HOME/.config/systemd/user/vibeness-next.service"; do
    if [ -f "$unit" ] && ! grep -qF "$HOME/.vibeness-next/program/start" "$unit"; then say foreign "$unit"; fi
  done
fi
say end 1
`;

/** The files in an archive of Bun, of which there is only one that counts. */
function programIn(zip: Buffer): Buffer {
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  let at = zip.readUInt32LE(end + 16);
  for (let n = zip.readUInt16LE(end + 10); n > 0; n--) {
    const [method, size, name, more, about, start] = [zip.readUInt16LE(at + 10), zip.readUInt32LE(at + 20), zip.readUInt16LE(at + 28), zip.readUInt16LE(at + 30), zip.readUInt16LE(at + 32), zip.readUInt32LE(at + 42)];
    if (zip.subarray(at + 46, at + 46 + name).toString().endsWith('/bun')) {
      const from = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
      const packed = zip.subarray(from, from + size);
      return method === 0 ? packed : inflateRawSync(packed);
    }
    at += 46 + name + more + about;
  }
  throw new Error('There is no Bun in this archive');
}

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

  private async bunFor({ system, arch, isMusl, hasAvx2, name }: Seen): Promise<Buffer> {
    const cpu = /^(x86_64|amd64)$/.test(arch) ? 'x64' : /^(aarch64|arm64)$/.test(arch) ? 'aarch64' : null;
    if (system !== 'Linux' || !cpu) throw new Error(`Vibeness runs on servers with Linux on x64 or arm64, and this is ${name} on ${arch}`);
    const kind = `linux-${cpu}${isMusl ? '-musl' : ''}${cpu === 'x64' && !hasAvx2 ? '-baseline' : ''}`;
    const file = path.join(this.options.cache, `bun-${BUN}-${kind}.zip`);
    const isRight = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex') === BUNS[kind];
    if (existsSync(file)) {
      const kept = readFileSync(file);
      if (isRight(kept)) return programIn(kept);
    }
    const response = await fetch(`https://github.com/oven-sh/bun/releases/download/bun-v${BUN}/bun-${kind}.zip`, { signal: AbortSignal.timeout(5 * 60_000) }).catch(() => null);
    if (!response?.ok) throw new Error('Bun, with which Vibeness runs, cannot be downloaded from github.com to this computer');
    const zip = Buffer.from(await response.arrayBuffer());
    if (!isRight(zip)) throw new Error('What github.com has sent is not the Bun that we know');
    mkdirSync(this.options.cache, { recursive: true });
    writeFileSync(`${file}.part`, zip);
    renameSync(`${file}.part`, file);
    return programIn(zip);
  }

  /** `name`: how it is called in Vibeness; without one, as it calls itself. `tell`: what it is doing. */
  async install(target: Target, name: string | null, tell: (what: string) => void): Promise<Seen> {
    const { release, trust } = this.options;
    const program = path.join(release, 'server', 'program.js');
    if (!trust || !existsSync(program)) throw new Error('This Vibeness is too old for that. The user has to install the newest application on this computer');
    const seen = await this.look(target);
    if (seen.isRunning) return seen;
    if (seen.inTheWay) throw new Error(seen.inTheWay);
    if (seen.freeKb < NEEDS_KB) throw new Error(`There is too little room in ${seen.home}: ${Math.round(seen.freeKb / 1024)} MB, and it needs ${NEEDS_KB / 1_000}`);
    tell('Getting Bun for it');
    const bun = await this.bunFor(seen);
    const stage = mkdtempSync(path.join(os.tmpdir(), 'vibeness-server-'));
    try {
      writeFileSync(path.join(stage, 'bun'), bun);
      chmodSync(path.join(stage, 'bun'), 0o755);
      cpSync(program, path.join(stage, 'program.js'));
      cpSync(release, path.join(stage, 'release'), { recursive: true });
      // Of one that was only built, nobody has written down what is in it.
      if (!existsSync(path.join(stage, 'release', 'signed.json'))) writeFileSync(path.join(stage, 'release', 'signed.json'), headOf(release));
      writeFileSync(path.join(stage, 'vibeness-next'), `#!/bin/sh\n# Through a link, too.\nhere=$(dirname "$(readlink -f "$0")")\nexec "$here/bun" "$here/program.js" "$@"\n`);
      chmodSync(path.join(stage, 'vibeness-next'), 0o755);
      const { key, unsigned } = trust;
      const more = ['--name', quoted(plain(name ?? seen.hostname ?? '') || target.address), ...(key ? ['--key', quoted(key)] : []), ...(unsigned ? ['--unsigned'] : [])].join(' ');
      writeFileSync(path.join(stage, 'start'), starting(more, process.env.VIBENESS_CLOUD_URL));
      chmodSync(path.join(stage, 'start'), 0o755);
      tell('Sending it over');
      const tar = spawn('tar', ['-czf', '-', '-C', stage, '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' }, stdio: ['ignore', 'pipe', 'ignore'] });
      const sent = await ssh(target, `set -e\nmkdir -p "${HOME}"\nchmod 700 "${HOME}"\nrm -rf "${HOME}/program.new"\nmkdir "${HOME}/program.new"\ntar -xozf - -C "${HOME}/program.new"\n"${HOME}/program.new/bun" --version`, { input: tar.stdout, ms: MOST_MINUTES * 60_000 });
      if (sent.code !== 0 || sent.out.trim().split('\n').at(-1) !== BUN) throw new Error(`It arrived, and does not run there: ${(sent.errors || sent.out).trim().slice(-600)}${seen.isMusl ? '\nOn Alpine it needs two packages: apk add libstdc++ libgcc' : ''}`);
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
    tell('Starting it');
    const started = await ssh(target, start(seen), { ms: 90_000 });
    if (started.code !== 0) throw new Error(`It is there and does not start: ${(started.errors || started.out).trim().slice(-1_500)}`);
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
    if (email !== account) throw new Error(`This server is in another account of Vibeness Cloud (${email}). If it is that of the user, sign it out there with \`vibeness-next logout\` and connect it again`);
    const paired = await ssh(target, `${call} pair cloud </dev/null`);
    const [link] = /vb2:[\w-]+/.exec(paired.out) ?? [];
    if (!link) throw new Error(`The server has given no link: ${(paired.errors || paired.out).trim().slice(-600)}`);
    const id = await hosts.add(link, profile);
    return { id, name: hosts.list.get().find((h) => h.id === id)?.name ?? target.address, agents: await hosts.agentsAt(id, profile) };
  }
}

/** Nothing that could be an option of the program. */
const plain = (name: string) => name.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/^[\s.-]+/, '').trim().slice(0, 60);

/** Everything that is run there at every start. */
const starting = (options: string, cloud: string | undefined) => `#!/bin/sh
${cloud === undefined ? '' : `export VIBENESS_CLOUD_URL=${quoted(cloud)}\n`}here="$HOME/.vibeness-next/program"
# Where agents put themselves. Not every shell looks there.
export PATH="$HOME/.local/bin:$PATH"
folder="$HOME"
if [ -d "$HOME/projects" ]; then folder="$HOME/projects"; fi
cd /
exec "$here/bun" "$here/program.js" --serve --release "$here/release" --folder "$folder" ${options}
`;

const unit = (target: string) => `[Unit]
Description=Vibeness: agents of this computer, for desktops from outside
After=network-online.target
Wants=network-online.target

[Service]
ExecStart="$HOME/.vibeness-next/program/start"
Environment="HOME=$HOME"
Restart=always
RestartSec=3
TimeoutStopSec=20

[Install]
WantedBy=${target}
`;

/** Puts it in the place of what was there, and lets it run also after a new start of the server. */
function start({ service }: Seen): string {
  const systemd = (how: string, folder: string, target: string) => `
mkdir -p "${folder}"
cat > "${folder}/vibeness-next.service" <<END
${unit(target)}END
${how} daemon-reload
${how} enable vibeness-next 2>&1
${how} restart vibeness-next
`;
  const [run, log] = {
    system: [systemd('systemctl', '/etc/systemd/system', 'multi-user.target'), 'journalctl -u vibeness-next -n 30 --no-pager'],
    user: [
      `export XDG_RUNTIME_DIR="\${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
${systemd('systemctl --user', '$HOME/.config/systemd/user', 'default.target')}
loginctl enable-linger 2>/dev/null || true
`,
      'journalctl --user -u vibeness-next -n 30 --no-pager',
    ],
    none: [
      `
if command -v setsid >/dev/null 2>&1; then setsid program/start >> server.log 2>&1 </dev/null & else nohup program/start >> server.log 2>&1 </dev/null & fi
if command -v crontab >/dev/null 2>&1; then
  { crontab -l 2>/dev/null | grep -v vibeness-next/program/start; echo "@reboot $HOME/.vibeness-next/program/start >> $HOME/.vibeness-next/server.log 2>&1"; } | crontab - 2>/dev/null || true
fi
`,
      'tail -n 30 server.log',
    ],
  }[service] as [string, string];
  return `set -e
cd "${HOME}"
rm -rf program.old server.json
if [ -d program ]; then mv program program.old; fi
mv program.new program
if [ "$(id -u)" = 0 ]; then links=/usr/local/bin; else links="$HOME/.local/bin"; mkdir -p "$links"; fi
ln -sfn "${HOME}/program/vibeness-next" "$links/vibeness-next"
${run}
i=0
while ! program/vibeness-next devices >/dev/null 2>&1; do
  i=$((i+1))
  if [ $i -gt 60 ]; then ${log} >&2; exit 1; fi
  sleep 0.5
done
rm -rf program.old
`;
}
