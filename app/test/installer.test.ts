/** What can be tried of `install.sh` without a server. The rest is `bun run real:install`, in containers. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { $ } from 'bun';
import { teachInstaller } from '../scripts/pack-server.ts';
import { TALK } from '../src/hosts/link.ts';
import { versionFor } from '../src/hosts/published.ts';
import { OLDEST_BUN } from '../src/program/messages.ts';
import { isNewer } from '../src/platform/versions.ts';
import { chatOf, drop, startCore, temp, textOf, until } from './help.ts';
import { INSTALLER, publish, serve } from './published.ts';

let folder: string;
let key: string;
let server: Awaited<ReturnType<typeof serve>>;
const script = readFileSync(INSTALLER, 'utf8');
/** A function of the script, alone. */
const part = (name: string) => new RegExp(`^${name}\\(\\) \\{(?:.*\\}|[\\s\\S]*?^\\})$`, 'm').exec(script)![0];
beforeAll(async () => {
  folder = temp();
  ({ key } = await publish(folder));
  server = await serve(folder);
}, 30_000);
afterAll(() => {
  server.stop();
  drop(folder);
});

test('it is a script for bash and for a plain shell, and knows a Bun that is new enough', async () => {
  for (const shell of ['bash', 'sh', 'dash'].filter((name) => Bun.which(name))) expect((await $`${shell} -n ${INSTALLER}`.nothrow()).exitCode).toBe(0);
  const bun = /^BUN="(.+)"$/m.exec(script)![1]!;
  expect(isNewer(OLDEST_BUN, bun)).toBe(false);
  expect([...script.matchAll(/^ {4}(linux-[\w-]+)\) echo ([0-9a-f]{64}) ;;$/gm)].map((m) => m[1])).toEqual(['linux-x64', 'linux-x64-baseline', 'linux-x64-musl', 'linux-x64-musl-baseline', 'linux-aarch64', 'linux-aarch64-musl']);
  // Nowhere else, or one of them would be forgotten.
  expect((await $`grep -rlE ${'8611ba935af8|bun-v1\\.'} ${path.join(import.meta.dir, '../src')} ${path.join(import.meta.dir, '../features')}`.nothrow().text()).trim()).toBe('');
  expect(script).not.toContain('--unsigned');
});

test('Bun comes out of its zip as it was, without `unzip`', async () => {
  const bytes = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * i) % 251));
  const files = [{ name: 'bun-x/', bytes: Buffer.alloc(0), method: 0 }, { name: 'bun-x/bun', bytes, method: 8 }].map((f) => ({ ...f, packed: f.method ? deflateRawSync(f.bytes) : f.bytes }));
  let at = 0;
  const [locals, heads] = [[] as Buffer[], [] as Buffer[]];
  for (const { name, bytes, method, packed } of files) {
    const [local, head] = [Buffer.alloc(30), Buffer.alloc(46)];
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(3, 28);
    head.writeUInt32LE(0x02014b50);
    head.writeUInt16LE(method, 10);
    head.writeUInt32LE(crc32(bytes), 16);
    head.writeUInt32LE(packed.length, 20);
    head.writeUInt32LE(bytes.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt16LE(5, 30);
    head.writeUInt32LE(at, 42);
    const whole = Buffer.concat([local, Buffer.from(`${name}xxx`), packed]);
    at += whole.length;
    locals.push(whole);
    heads.push(Buffer.concat([head, Buffer.from(`${name}yyyyy`)]));
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(at, 16);
  const zip = path.join(folder, 'bun.zip');
  writeFileSync(zip, Buffer.concat([...locals, ...heads, end]));
  for (const shell of ['bash', 'sh']) {
    const out = path.join(folder, `bun-${shell}`);
    expect((await $`${shell} -c ${`set -e\n${part('piece')}\n${part('number')}\n${part('unpack_bun')}\nunpack_bun "$0" "$1"`} ${zip} ${out}`.nothrow()).exitCode).toBe(0);
    expect(readFileSync(out).equals(bytes)).toBe(true);
  }
});

test('an archive is taken only as our key has signed it', async () => {
  const check = path.join(folder, 'check.js');
  writeFileSync(check, /^write_check\(\) \{\n {2}cat <<'END'\n([\s\S]*?)^END$/m.exec(script)![1]!);
  const look = async (name: string, change = (_: string) => {}, wanted = '') => {
    const at = path.join(folder, 'archive');
    rmSync(at, { recursive: true, force: true });
    mkdirSync(at);
    await $`tar -xzf ${path.join(folder, name, 'Vibeness-linux-x64.tar.gz')} -C ${at}`;
    change(at);
    const { stdout, stderr, exitCode } = await $`${process.execPath} ${check} ${at} ${key} ${wanted}`.quiet().nothrow();
    return `${exitCode} ${stdout}${stderr}`.trim();
  };
  expect(await look('one')).toBe('0 1.0.0');
  expect(await look('two', undefined, '1.1.0')).toBe('0 1.1.0');
  expect(await look('two', undefined, '1.0.0')).toBe('1 This is version 1.1.0, and not 1.0.0');
  expect(await look('foreign')).toContain('not signed by Vibeness');
  expect(await look('changed')).toBe('1 release/core/main.js in the archive is damaged');
  // What starts it lies outside of what was signed.
  for (const name of ['program.js', 'vibeness']) expect(await look('one', (at) => writeFileSync(path.join(at, name), 'x'))).toBe(`1 ${name} in the archive is damaged`);
  expect(await look('one', (at) => writeFileSync(path.join(at, 'bunfig.toml'), 'x'))).toContain('does not belong');
  expect(await look('one', (at) => symlinkSync('/etc/passwd', path.join(at, 'release/x')))).toContain('is not a file');
  expect(await look('one', (at) => rmSync(path.join(at, 'release/products.json')))).toContain('1 ');
  const unsigned = (at: string) => {
    const file = path.join(at, 'release/signed.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), signature: '' }));
  };
  expect(await look('one', unsigned)).toContain('not signed by Vibeness');
});

test('the archives have nothing in them that only a Mac knows', async () => {
  const [a, b] = ['x64', 'arm64'].map((arch) => path.join(folder, 'one', `Vibeness-linux-${arch}.tar.gz`)) as [string, string];
  const names = (await $`tar -tzf ${a}`.text()).trim().split('\n');
  expect(names.filter((n) => !n.startsWith('release/')).sort()).toEqual(['program.js', 'vibeness']);
  expect(names).toContain('release/signed.json');
  expect(names.filter((n) => /(^|\/)\._|DS_Store/.test(n))).toEqual([]);
  expect((await $`gzip -dc ${a}`.quiet()).stdout.includes('xattr')).toBe(false);
  for (const file of [a, b]) expect(readFileSync(`${file}.sha256`, 'utf8')).toBe(`${new Bun.CryptoHasher('sha256').update(readFileSync(file)).digest('hex')}  ${path.basename(file)}\n`);
  expect(JSON.parse(readFileSync(path.join(folder, 'one/release.json'), 'utf8'))).toMatchObject({ version: '1.0.0', talk: TALK });
});

test('the installer gets the key of the first release, and no other after it', () => {
  const file = path.join(folder, 'install.sh');
  writeFileSync(file, script.replace(/^KEY=.*$/m, 'KEY=""'));
  const pem = () => require('node:crypto').generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
  const own = pem();
  expect(teachInstaller(own, file)).toBe(true);
  expect(readFileSync(file, 'utf8')).toMatch(/^KEY="MCow[\w+/=]+"$/m);
  expect(teachInstaller(own, file)).toBe(false);
  expect(() => teachInstaller(pem(), file)).toThrow('another key');
});

test('which version a server gets: ours, or the newest that speaks as we do', async () => {
  const github = (releases: Record<string, number | null>, own?: [string, number]) => async (url: string) => {
    if (url.startsWith('https://api.github.com/')) return Response.json(Object.entries(releases).map(([version, talk]) => ({ tag_name: `v${version}`, assets: talk === null ? [] : [{ name: 'release.json' }] })));
    const version = /\/download\/v([^/]+)\/release\.json$/.exec(url)![1]!;
    const talk = version === own?.[0] ? own[1] : releases[version];
    return talk == null ? new Response('', { status: 404 }) : Response.json({ version, talk });
  };
  expect(await versionFor('0.2.0', 2, github({ '0.3.0': 3, '0.2.0': 2 }))).toBe('0.2.0');
  // From development. The newest is too new, and one has nothing for servers.
  expect(await versionFor('0.0.1-dev.225.faa5f9e', 2, github({ '0.4.0': 3, '0.3.1': null, '0.3.0-beta.1': 2, '0.2.0': 2 }))).toBe('0.3.0-beta.1');
  await expect(versionFor('0.0.1-dev.1.a', 2, github({}))).rejects.toThrow('No release of Vibeness for servers is published yet');
  await expect(versionFor('0.0.1-dev.1.a', 2, github({ '0.4.0': 3 }))).rejects.toThrow('None of the published releases of Vibeness speaks as this one does (0.0.1-dev.1.a): the newest is 0.4.0');
  await expect(versionFor('0.2.0', 2, async () => new Response('', { status: 403 }))).rejects.toThrow('(403)');
  await expect(versionFor('0.2.0', 2, () => Promise.reject(new Error('x')))).rejects.toThrow('cannot be reached');
});

test('hosts_install runs the installer there, tells how far it is, and why it has failed', async () => {
  const bin = path.join(folder, 'bin');
  mkdirSync(bin);
  copyFileSync(path.join(import.meta.dir, 'fake-ssh.sh'), path.join(bin, 'ssh'));
  writeFileSync(path.join(bin, 'uname'), '#!/bin/sh\ncase "$1" in -m) echo x86_64;; -n) echo box;; *) echo Linux;; esac\n', { mode: 0o755 });
  // In the place of the real one, which needs a real Linux.
  const log = path.join(folder, 'told');
  writeFileSync(path.join(folder, 'one/fake.sh'), `echo "Downloading Vibeness"\nprintf '%s|%s|%s' "$VIBENESS_NAME" "$VIBENESS_FROM" "$VIBENESS_KEY" > ${log}\necho "the disk is on fire" >&2\nexit 4\n`);
  const before = { ...process.env };
  const base = `http://127.0.0.1:${server.port}`;
  mkdirSync(path.join(folder, 'far/.local/bin'), { recursive: true });
  writeFileSync(path.join(folder, 'far/.local/bin/claude'), '#!/bin/sh\necho it is claude\n', { mode: 0o755 });
  Object.assign(process.env, { PATH: `${bin}:${process.env.PATH}`, FAKE_SSH_LOG: path.join(folder, 'log'), FAKE_SSH_HOME: path.join(folder, 'far'), VIBENESS_INSTALLER: `${base}/one/fake.sh`, VIBENESS_FROM: `${base}/one`, VIBENESS_KEY: key });
  const home = path.join(folder, 'desk');
  const core = await startCore({ release: path.join(folder, 'one.release'), home, hosts: true });
  try {
    const chat = await core.owner.call<string>('hosts.connect', { address: 'box', user: 'ann' });
    const own = () => chatOf(home, chat);
    await until('the first answer', () => own().messages.length === 2);
    const say = async (text: string) => {
      const { length } = own().messages;
      await core.owner.call('chats.send', { chat, text });
      await until(text, () => own().messages.length >= length + 2 && !own().run?.working, 15_000);
      return textOf(own());
    };
    expect(await say(`tool hosts_install {"name":"it's -- my $(box)"}`)).toContain('Vibeness could not be installed there: the disk is on fire');
    expect(readFileSync(log, 'utf8')).toBe(`its -- my box|${base}/one|${key}`);
    process.env.VIBENESS_INSTALLER = `${base}/nothing/install.sh`;
    expect(await say('tool hosts_install {}')).toContain(`could not be downloaded there from ${base}/nothing/install.sh`);
    // The same programs, seen and called.
    expect(await say('tool hosts_look {}')).toMatch(/Programs there: claude/);
    expect(await say('tool hosts_run {"command":"claude; exit 3"}')).toBe('It ended with 3.\nit is claude');
  } finally {
    await core.stop();
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
  }
}, 40_000);

test('on a Mac: put there, replaced, and left alone when something is wrong', async () => {
  const [bin, apps] = [path.join(folder, 'mac-bin'), path.join(folder, 'Applications')];
  mkdirSync(bin);
  for (const [name, does] of Object.entries({ uname: 'echo Darwin', sysctl: 'echo 1', sw_vers: 'echo 15.1', pgrep: 'exit ${IS_OPEN:-1}', codesign: 'exit 0', open: 'exit 9' })) writeFileSync(path.join(bin, name), `#!/bin/sh\n${does}\n`, { mode: 0o755 });
  const name = 'Vibeness-macos-arm64.tar.gz';
  const make = async (kind: string, text: string) => {
    const at = path.join(folder, `mac-${kind}`);
    mkdirSync(path.join(at, 'Vibeness.app'), { recursive: true });
    writeFileSync(path.join(at, 'Vibeness.app/version'), text);
    await $`tar -czf ${name} Vibeness.app`.cwd(at);
    writeFileSync(path.join(at, `${name}.sha256`), `${new Bun.CryptoHasher('sha256').update(readFileSync(path.join(at, name))).digest('hex')}  ${name}\n`);
  };
  await Promise.all([make('old', '1'), make('new', '2')]);
  const install = async (from: string, more: Record<string, string> = {}) => {
    const child = Bun.spawn(['bash'], { stdin: Buffer.from(script), stdout: 'pipe', stderr: 'pipe', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, VIBENESS_DIR: apps, VIBENESS_FROM: `http://127.0.0.1:${server.port}/${from}`, ...more } });
    const [out, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return `${code} ${out}${errors}`;
  };
  const there = () => (existsSync(path.join(apps, 'Vibeness.app')) ? readFileSync(path.join(apps, 'Vibeness.app/version'), 'utf8') : null);
  expect(await install('damaged+mac-old')).toContain('damaged');
  expect(there()).toBeNull();
  expect(await install('mac-old')).toMatch(/^0 [\s\S]*Vibeness is in/);
  expect(there()).toBe('1');
  expect(await install('nothing')).toContain('The download did not work');
  expect(await install('damaged+mac-new')).toMatch(/^1 [\s\S]*damaged/);
  expect(await install('mac-new', { IS_OPEN: '0' })).toContain('Vibeness is open');
  expect(there()).toBe('1');
  expect(await install('mac-new')).toMatch(/^0 /);
  expect(there()).toBe('2');
}, 30_000);
