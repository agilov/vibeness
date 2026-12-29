/**
 * The installer for servers in clean containers of Docker: `bun run real:install [ubuntu|alpine|systemd …] [arm64|x64] [--keep]`. Everything comes from
 * this computer, only Bun once from GitHub. Another processor is pretended by Docker, which has to be able to.
 */
import path from 'node:path';
import { $ } from 'bun';
import { drop, temp } from './help.ts';
import { publish, serve } from './published.ts';

const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const KINDS = ['ubuntu', 'alpine', 'systemd'].filter((k) => !wanted.some((w) => ['ubuntu', 'alpine', 'systemd'].includes(w)) || wanted.includes(k));
const ARCHS = ['arm64', 'x64'].filter((a) => !wanted.some((w) => ['arm64', 'x64'].includes(w)) || wanted.includes(a));
const IMAGE: Record<string, string> = { ubuntu: 'ubuntu:24.04', alpine: 'alpine:3' };
const PREPARE: Record<string, string> = { ubuntu: 'apt-get update -qq && apt-get install -y -qq curl >/dev/null', alpine: 'apk add -q --no-cache bash curl libstdc++ libgcc' };

const start = Date.now();
const folder = temp();
const { key } = await publish(folder);
const server = await serve(folder);
const base = `http://host.docker.internal:${server.port}`;
await $`docker build -q -t vibeness-test-server ${path.join(import.meta.dir, 'server')}`.quiet();
const names: string[] = [];

/** `refused`: on a server that has none. `used`: installing, and everything after that. */
async function check(kind: string, arch: string, part: 'refused' | 'used'): Promise<void> {
  const name = `vibeness-install-${kind}-${arch}-${part}`;
  const lines: string[] = [];
  const say = (what: string, ok: boolean, more = '') => {
    lines.push(`${ok ? 'ok  ' : 'FAIL'} ${kind} ${arch}: ${what}${ok ? '' : `\n${more.replace(/^/gm, '       ')}`}`);
    if (!ok) process.exitCode = 1;
  };
  names.push(name);
  await $`docker rm -f ${name}`.quiet().nothrow();
  const platform = `linux/${arch === 'x64' ? 'amd64' : 'arm64'}`;
  const isSystemd = kind === 'systemd';
  const image = isSystemd ? 'vibeness-test-server' : IMAGE[kind]!;
  await $`docker run -d --platform ${platform} --name ${name} --hostname box --add-host host.docker.internal:host-gateway ${isSystemd ? ['--privileged'] : ['--init']} ${image} ${isSystemd ? '/sbin/init' : 'sleep infinity'.split(' ')}`.quiet();
  const run = async (script: string, user = 'root') => {
    // Not with the shell of Bun, which would put the home of this computer in the place of `~`.
    const child = Bun.spawn(['docker', 'exec', '-u', user, '-e', `HOME=${user === 'root' ? '/root' : `/home/${user}`}`, name, 'sh', '-c', script], { stdout: 'pipe', stderr: 'pipe' });
    const [out, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { code, text: `${out}${errors}`.trim() };
  };
  const command = (from: string, more = '', shell = 'bash') => `curl -fsSL ${base}/install.sh | env VIBENESS_FROM=${base}/${from} VIBENESS_KEY=${key} VIBENESS_BUN_FROM=${base}/bun ${more} ${shell}`;
  const install = (from: string, more?: string, shell?: string) => run(command(from, more, shell));
  const version = async () => (await run('$HOME/.vibeness/program/vibeness devices >/dev/null && grep -o \'"version":"[^"]*"\' $HOME/.vibeness/program/release/release.json')).text;
  const isLeft = async () => (await run('ls -A $HOME/.vibeness | grep -E "install|old"; ls -d $HOME/.vibeness/program.old 2>/dev/null; true')).text;
  try {
    // As it is rented: something is missing, and it is said.
    if (part === 'refused' && kind === 'alpine') {
      await run('apk add -q --no-cache curl');
      const bare = await install('one', '', 'sh');
      say('says which packages are missing', bare.code !== 0 && bare.text.includes('apk add libstdc++ libgcc'), bare.text);
    }
    if (part === 'refused' && kind === 'ubuntu') {
      await run('apt-get update -qq && apt-get install -y -qq curl >/dev/null; mv /usr/bin/gzip /usr/bin/gzip.away');
      const bare = await install('one');
      say('says which program is missing', bare.code !== 0 && /missing here.*: gzip/.test(bare.text), bare.text);
      await run('mv /usr/bin/gzip.away /usr/bin/gzip');
    }
    if (PREPARE[kind]) {
      // It comes from the internet, and is not what is tried here.
      let ready = { code: 1, text: '' };
      for (let n = 0; n < 4 && ready.code !== 0; n++) ready = await run(`${PREPARE[kind]} && curl --version >/dev/null && bash --version >/dev/null`);
      if (ready.code !== 0) throw new Error(`The container could not be prepared: ${ready.text.slice(-300)}`);
    }
    else await run('for n in $(seq 50); do systemctl is-system-running 2>/dev/null | grep -qE "running|degraded" && break; sleep 0.2; done; apt-get install -y curl >/dev/null 2>&1 || (apt-get update && apt-get install -y curl) >/dev/null 2>&1');

    // Nothing is left of a first time that has failed.
    if (part === 'refused') for (const [from, more, why] of [
      ['damaged+one', '', 'checksum is another one'],
      ['nothing', '', 'There is nothing at'],
      ['foreign', '', 'not signed by Vibeness'],
      ['changed', '', 'main.js in the archive is damaged'],
      ['one', `VIBENESS_BUN_FROM=${base}/damaged+bun`, 'not the Bun that we know'],
      ['one', 'VIBENESS_VERSION=7.7.7', 'and not 7.7.7'],
      ['one', 'VIBENESS_KEY=', 'who signs the releases'],
      ['broken', '', 'the core is broken'],
    ] as const) {
      const { code, text } = await install(from, more);
      const { text: left } = await run('ls -A $HOME/.vibeness/program $HOME/.vibeness/.install* /usr/local/bin/vibeness /etc/systemd/system/vibeness.service 2>/dev/null; true');
      say(`refused, and nothing is left: ${why}`, code !== 0 && text.includes(why) && left === '', `${code} ${text}\nleft: ${left}`);
    }
    if (part === 'refused') {
      const strange = await run(`mkdir -p /tmp/bin; printf '#!/bin/sh\\ncase "$1" in -m) echo riscv64;; *) echo Linux;; esac\\n' > /tmp/bin/uname; chmod 755 /tmp/bin/uname; ${command('one', 'PATH=/tmp/bin:$PATH')}`);
      say('another processor', strange.code !== 0 && strange.text.includes('This is riscv64'), strange.text);
      return;
    }

    const first = await install('cut+one', `VIBENESS_NAME="it's a box" VIBENESS_BUN_FROM=${base}/cut+bun`);
    say('installed over a line that breaks off', first.code === 0 && first.text.includes('Vibeness 1.0.0 runs'), first.text);
    say('it runs', (await version()).includes('1.0.0'));
    const link = await run('cd / && $(readlink -f /usr/local/bin/vibeness) devices && /usr/local/bin/vibeness devices');
    say('it can be called by its name', link.code === 0 && link.text.includes('No device'), link.text);
    const started = await run('cat $HOME/.vibeness/service.conf; for c in /proc/[0-9]*/cmdline; do tr "\\0" "|" < $c 2>/dev/null; echo; done | grep "program.js|--serve"');
    say('with its name and the key, and never unsigned', started.text.includes("--name|it's a box|") && started.text.includes(`--key|${key}|`) && !started.text.includes('--unsigned'), started.text);
        const again = await install('one');
    say('a second time changes nothing', again.code === 0 && again.text.includes('is here already, and runs'), again.text);
    const both = await Promise.all([install('two'), install('two')]);
    say('two at once: one of them does it', both.filter((b) => b.code === 0).length === 1 && both.some((b) => b.text.includes('is being installed here already')) , both.map((b) => b.text).join('\n--\n'));
    say('brought to the next version', (await version()).includes('1.1.0'));
    say('Bun is not fetched again', both.every((b) => !b.text.includes('Downloading Bun')));
    say('the name is remembered', (await run('cat $HOME/.vibeness/service.conf')).text.includes('a box'));

    for (const [from, more, why] of [
      ['damaged+one', '', 'checksum is another one'],
      ['dead+one', '', 'not the fifth time'],
      ['foreign', '', 'not signed by Vibeness'],
      ['one', 'VIBENESS_FROM=http://127.0.0.1:9', 'not the fifth time'],
    ] as const) {
      const { code, text } = await install(from, more);
      say(`${why} (${from}${more ? ', no network' : ''}): the one before runs on`, code !== 0 && text.includes(why) && (await version()).includes('1.1.0') && (await isLeft()) === '', `${code} ${text}\n${await isLeft()}`);
    }
    const broken = await install('broken');
    say('one that does not start: the one before is back, and runs', broken.code !== 0 && broken.text.includes('the core is broken') && broken.text.includes('The version before is back, and runs') && (await version()).includes('1.1.0') && (await isLeft()) === '', `${broken.code} ${broken.text}\n${await version()}\n${await isLeft()}`);

    // Killed between the two moves, without a chance to put anything back.
    await run('cd $HOME/.vibeness && mv program program.old && mkdir -p .installing && echo 999999 > .installing/pid && mkdir .install-xxxxxx');
    const mended = await install('two');
    say('what was cut off is mended', mended.code === 0 && (await version()).includes('1.1.0') && (await isLeft()) === '', mended.text);

    if (isSystemd) {
      say('a service that comes back', (await run('systemctl is-enabled vibeness && systemctl is-active vibeness')).text === 'enabled\nactive');
      await run('loginctl enable-linger ann');
      await Bun.sleep(1_000);
      const own = await run(command('one'), 'ann');
      say('another user has one of their own', own.code === 0 && own.text.includes('your service vibeness'), own.text);
      const strangeUnit = await run('systemctl disable --now vibeness; rm -rf $HOME/.vibeness/program; echo "[Service]" > /etc/systemd/system/vibeness.service');
      const foreign = await install('one');
      say('a service of somebody else stays', foreign.code !== 0 && foreign.text.includes('not from this installer'), strangeUnit.text + foreign.text);
    }
    if (kind === 'ubuntu') {
      const dash = await run(`rm -rf $HOME/.vibeness; for p in /proc/[0-9]*; do case "$(tr '\\0' ' ' < $p/cmdline 2>/dev/null)" in /root/.vibeness/*) kill -9 \${p#/proc/};; esac; done; ${command('two', '', 'dash')}`);
      say('with a plain shell, too', dash.code === 0 && (await version()).includes('1.1.0'), dash.text);
    }
  } catch (error) {
    say(String(error), false, String((error as any).stderr ?? ''));
  } finally {
    console.log(lines.join('\n'));
  }
}

await Promise.all(KINDS.flatMap((kind) => (kind === 'systemd' ? ARCHS.filter((a) => a === (process.arch === 'x64' ? 'x64' : 'arm64')) : ARCHS).flatMap((arch) => [check(kind, arch, 'refused'), check(kind, arch, 'used')])));
if (!process.argv.includes('--keep')) for (const name of names) await $`docker rm -f ${name}`.quiet().nothrow();
server.stop();
drop(folder);
console.log(`${Math.round((Date.now() - start) / 1000)} s`);
process.exit();
