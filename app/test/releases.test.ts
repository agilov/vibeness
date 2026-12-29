import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { generateKeyPairSync, sign } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { PROTOCOL } from '../src/program/messages.ts';
import { Program } from '../src/program/program.ts';
import { checkFolder, folderOf, install, isNewer, pack, publicOf, seal, type About, type Trust } from '../src/program/releases.ts';
import { drop, freePort, temp, until } from './help.ts';

const newKey = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const KEY = newKey();
const TRUST: Trust = { key: publicOf(KEY) };

let folder: string;
let home: string;
beforeAll(() => void (folder = temp()));
afterAll(() => drop(folder));
beforeEach(() => void (home = temp()));
const stops: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  drop(home);
});

/** As little of a core as the program needs. */
const WORKS = `process.on('message', ({ type }) => type === 'go' ? process.send({ type: 'live', port: 9 }) : type === 'stop' && process.exit(0));
setInterval(() => process.send({ type: 'alive' }), 100);
process.send({ type: 'prepared' });`;
const NEVER = `process.on('message', () => process.exit(1)); process.send({ type: 'prepared' });`;
const CRASHES = WORKS.replace("port: 9 })", "port: 9 }, () => setTimeout(() => process.exit(1), 30))");

let count = 0;
function make(version: string, { core = WORKS, key = KEY as string | null, link, notes, ...about }: Partial<About> & { core?: string; key?: string | null; link?: string; notes?: string } = {}): string {
  const at = path.join(folder, `${version}-${++count}`);
  mkdirSync(path.join(at, 'core'), { recursive: true });
  writeFileSync(path.join(at, 'core', 'main.js'), core);
  writeFileSync(path.join(at, 'release.json'), JSON.stringify({ version, protocol: PROTOCOL, ...about }));
  seal(at, key, { link, notes });
  return at;
}
const fileOf = (...args: Parameters<typeof make>) => pack(make(...args));

/** Signed as it should be, whatever is in it. */
function signed(manifest: object, body: string): Buffer {
  const text = JSON.stringify(manifest);
  const signature = sign(null, Buffer.from(`vibeness release 1\n${text}`), KEY).toString('base64');
  return Buffer.concat([Buffer.from(`${JSON.stringify({ format: 1, manifest: text, signature })}\n`), gzipSync(body)]);
}

test('which version is newer', () => {
  const rising = ['0.0.1-dev.9.abc', '0.0.1-dev.10.abc', '0.0.1-dev.10.abc.1', '0.0.1-rc', '0.0.1', '0.0.2', '0.1', '0.10.0', '1', '1.0.1', '2'];
  for (const [i, a] of rising.entries()) for (const [j, b] of rising.entries()) expect([a, b, isNewer(a, b)]).toEqual([a, b, i > j]);
  expect([isNewer('1.0', '1'), isNewer('dev-3', '1'), isNewer('2', 'dev-3'), isNewer('', '1'), isNewer('1.0.0+b', '1.0.0+a')]).toEqual([false, false, false, false, false]);
});

test('a release goes through one file and is the same again, also when it is handed on', () => {
  const file = fileOf('1.2.0', { notes: 'Faster' });
  expect(fileOf('1.2.0', { notes: 'Faster' }).equals(file)).toBe(true);
  expect(install(file, home, TRUST, '1.1.9')).toMatchObject({ version: '1.2.0', notes: 'Faster' });
  const at = folderOf(home, '1.2.0');
  expect(checkFolder(at, TRUST).version).toBe('1.2.0');
  expect(readFileSync(path.join(at, 'core', 'main.js'), 'utf8')).toBe(WORKS);
  expect(pack(at).equals(file)).toBe(true);
  // A server that has none yet, and the same once more in place of a damaged one.
  writeFileSync(path.join(at, 'core', 'main.js'), 'cut off');
  install(file, home, TRUST, null);
  expect(checkFolder(at, TRUST).version).toBe('1.2.0');
  expect(readdirSync(path.join(home, 'releases'))).toEqual(['1.2.0']);
});

test('what nobody or a stranger has signed, what was changed, what is older: refused, and nothing is left', () => {
  const file = fileOf('1.2.0');
  const end = file.indexOf('\n');
  const refused = (what: Buffer, why: string, trust = TRUST, than = '1.0.0') => {
    expect(() => install(what, home, trust, than)).toThrow(why);
    expect(existsSync(path.join(home, 'releases')) ? readdirSync(path.join(home, 'releases')) : []).toEqual([]);
  };
  refused(fileOf('1.2.0', { key: null }), 'not signed');
  refused(fileOf('1.2.0', { key: newKey() }), 'not signed by Vibeness');
  refused(file, 'not signed by Vibeness', { key: '' });
  refused(Buffer.from(file.toString('latin1').replace('1.2.0', '9.2.0'), 'latin1'), 'changed afterwards');
  // The first line is right, and the files are those of another release.
  const other = fileOf('1.2.0', { core: WORKS.replace('100', '101') });
  refused(Buffer.concat([file.subarray(0, end), other.subarray(other.indexOf('\n'))]), 'damaged');
  refused(file.subarray(0, -20), 'damaged');
  refused(file.subarray(0, end), 'not a release');
  refused(Buffer.from('<!doctype html>\n<p>Hello'), 'not a release');
  refused(file, 'not newer', TRUST, '1.2.0');
  refused(file, 'not newer', TRUST, '1.3.0');
  refused(fileOf('1.2.0', { protocol: PROTOCOL + 1 }), 'needs a newer program');
  refused(fileOf('1.2.0', { bun: '99.0.0' }), 'needs a newer program');
});

test('a file outside of the release is refused, whoever has signed it', () => {
  const file = (at: unknown) => ({ path: at, size: 1, hash: 'x' });
  for (const at of ['../x', 'a/../../x', '/etc/x', 'a//x', './x', 'a/..', '..\\x', 'C:/x', 'a\0b', 'signed.json', '', 7])
    expect(() => install(signed({ version: '2.0.0', protocol: PROTOCOL, files: [file(at)] }, 'x'), home, TRUST, null)).toThrow('at a place where none may be');
  for (const version of ['..', '../2.0.0', '.new-1', '', 2]) expect(() => install(signed({ version, protocol: PROTOCOL, files: [] }, ''), home, TRUST, null)).toThrow('no usable version');
  // Small as a file and endless when unpacked.
  expect(() => install(signed({ version: '2.0.0', protocol: PROTOCOL, files: [file('x')] }, 'x'.repeat(50_000_000)), home, TRUST, null)).toThrow('damaged');
  expect(() => install(signed({ version: '2.0.0', protocol: PROTOCOL, files: [{ ...file('x'), size: 1e12 }] }, 'x'), home, TRUST, null)).toThrow('too large');
  expect(readdirSync(home)).toEqual([]);
});

test('with the switch for development, unsigned ones are taken and those of strangers are not', () => {
  const trust = { ...TRUST, unsigned: true };
  expect(install(fileOf('1.0.0', { key: null }), home, trust, null).version).toBe('1.0.0');
  expect(install(fileOf('1.1.0'), home, trust, null).version).toBe('1.1.0');
  expect(() => install(fileOf('1.2.0', { key: newKey() }), home, trust, null)).toThrow('not signed by Vibeness');
  writeFileSync(path.join(folderOf(home, '1.0.0'), 'core', 'main.js'), '');
  expect(() => checkFolder(folderOf(home, '1.0.0'), trust)).toThrow('damaged');
});

test('an installed release is looked at again before it is used', () => {
  const changed = (change: (at: string) => void) => {
    const at = make('1.0.0');
    change(at);
    return () => checkFolder(at, TRUST);
  };
  const main = (at: string) => path.join(at, 'core', 'main.js');
  expect(changed(() => {})).not.toThrow();
  expect(changed((at) => writeFileSync(path.join(at, '.DS_Store'), ''))).not.toThrow();
  expect(changed((at) => writeFileSync(main(at), `${WORKS} `))).toThrow('core/main.js of the release is damaged');
  expect(changed((at) => rmSync(main(at)))).toThrow('damaged');
  expect(changed((at) => writeFileSync(path.join(at, 'core', 'package.json'), '{}'))).toThrow('does not belong');
  expect(changed((at) => (cpSync(main(at), path.join(folder, 'elsewhere.js')), rmSync(main(at)), symlinkSync(path.join(folder, 'elsewhere.js'), main(at))))).toThrow('is not a file');
  expect(changed((at) => rmSync(path.join(at, 'signed.json')))).toThrow('not signed');
});

// ── The program ──

async function begin(release: string, options: { key?: string; unsigned?: boolean } = { key: TRUST.key }) {
  const log: string[] = [];
  const program = new Program({ home, release, port: await freePort(), log: (t) => log.push(t), ...options });
  let over = false;
  const stop = async () => void (over || ((over = true), await program.stop()));
  stops.push(stop);
  await program.start();
  return { program, log, stop, running: () => program.releases.current.version };
}
/** As the feature does it. */
async function change(program: Program, version: string): Promise<boolean> {
  return program.use(folderOf(home, version));
}
const here = () => readdirSync(path.join(home, 'releases')).sort();

test('one after the other: the running one and the one before stay', async () => {
  const { program, running } = await begin(make('1.0.0'));
  for (const version of ['1.1.0', '1.2.0', '1.3.0']) {
    expect(await program.install(fileOf(version, { notes: `New in ${version}` }))).toBe(version);
    // It waits, and nothing has changed yet.
    expect(running()).not.toBe(version);
    expect(await change(program, version)).toBe(true);
  }
  expect(program.releases).toEqual({ current: { version: '1.3.0', notes: 'New in 1.3.0' }, previous: { version: '1.2.0', notes: 'New in 1.2.0' }, passed: {} });
  expect(here()).toEqual(['1.2.0', '1.3.0']);
  await expect(program.install(fileOf('1.1.0'))).rejects.toThrow('not newer');
  // Back is a step the user takes, and the newer one stays for the way forth.
  expect(await change(program, '1.2.0')).toBe(true);
  expect(program.releases).toMatchObject({ current: { version: '1.2.0' }, previous: { version: '1.3.0' }, passed: { '1.3.0': '' } });
  expect(here()).toEqual(['1.2.0', '1.3.0']);
  expect(await change(program, '1.3.0')).toBe(true);
  expect(program.releases.passed).toEqual({});
});

test('a newer application is not held back by an older release that was fetched before', async () => {
  const first = await begin(make('1.0.0'));
  await first.program.install(fileOf('1.1.0'));
  expect(await change(first.program, '1.1.0')).toBe(true);
  await first.stop();
  // The same application: what was fetched stays in use.
  const same = await begin(make('1.0.0'));
  expect(same.running()).toBe('1.1.0');
  await same.stop();
  const newer = make('1.2.0');
  const second = await begin(newer);
  expect(second.running()).toBe('1.2.0');
  expect(second.program.releases.previous?.version).toBe('1.1.0');
  // Whoever goes back stays there, until there is one they have not turned down.
  expect(await change(second.program, '1.1.0')).toBe(true);
  await second.stop();
  const again = await begin(newer);
  expect(again.running()).toBe('1.1.0');
  await again.stop();
  expect((await begin(make('1.3.0'))).running()).toBe('1.3.0');
});

test('one that does not start is tried once', async () => {
  const own = make('1.0.0');
  const { program, stop, running } = await begin(own);
  await program.install(fileOf('1.1.0', { core: NEVER }));
  expect(await change(program, '1.1.0')).toBe(false);
  expect(running()).toBe('1.0.0');
  expect(program.releases.passed).toEqual({ '1.1.0': 'The core has ended' });
  await program.install(fileOf('1.2.0'));
  expect(await change(program, '1.2.0')).toBe(true);
  await stop();
  // It has worked and does not any more, or the application has brought a broken one.
  const broken = make('1.3.0', { core: NEVER });
  const second = await begin(broken);
  expect(second.running()).toBe('1.2.0');
  expect(second.log.filter((l) => l.includes('did not start'))).toHaveLength(2);
  await second.stop();
  const third = await begin(broken);
  expect(third.running()).toBe('1.2.0');
  expect(third.log).toEqual([]);
});

test('a damaged one is not started, and the one of the application is', async () => {
  const own = make('1.0.0');
  const first = await begin(own);
  await first.program.install(fileOf('1.1.0'));
  await change(first.program, '1.1.0');
  await first.stop();
  writeFileSync(path.join(folderOf(home, '1.1.0'), 'core', 'main.js'), `${WORKS}\nconsole.log('changed')`);
  const second = await begin(own);
  expect(second.running()).toBe('1.0.0');
  expect(second.program.releases.passed['1.1.0']).toContain('damaged');
  // It can be fetched again.
  await second.program.install(fileOf('1.1.0'));
  expect(await change(second.program, '1.1.0')).toBe(true);
});

test('one that crashes again and again gives way to the one before', async () => {
  const { program, running } = await begin(make('1.0.0'));
  await program.install(fileOf('1.1.0', { core: CRASHES }));
  expect(await change(program, '1.1.0')).toBe(true);
  await until('the one before', () => running() === '1.0.0' && program.running);
  expect(program.releases.passed).toEqual({ '1.1.0': 'It has crashed again and again' });
});

test('without a key only the release of the application runs, and unsigned ones need the switch', async () => {
  const own = make('1.0.0', { key: null });
  const { program, stop, log } = await begin(own, {});
  await expect(program.install(fileOf('1.1.0'))).rejects.toThrow('not signed by Vibeness');
  expect(await program.use(make('1.1.0'))).toBe(false);
  expect(await program.use(make('1.1.0', { key: null }))).toBe(false);
  expect(log.join()).toContain('not signed');
  // Refused is not failed: it was never tried.
  expect(program.releases.passed).toEqual({});
  await stop();
  const free = await begin(own, { unsigned: true });
  await free.program.install(fileOf('1.1.0', { key: null }));
  expect(await change(free.program, '1.1.0')).toBe(true);
});
