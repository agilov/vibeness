import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { look, withLine, write } from '../features/vibeness--vault/envfile.ts';
import { Vaults } from '../src/base/vaults.ts';
import { macKeychain } from '../src/platform/keychain.ts';
import { chatOf, drop, git, openSettings, Remote, repository, startCore, statusIn, temp, textOf, until } from './help.ts';

let folder: string;
let release: string;
let home: string;
let stop: (() => Promise<unknown>) | null = null;
beforeAll(async () => void (release = await buildRelease(path.join((folder = temp()), 'r'), '1')));
afterAll(() => drop(folder));
beforeEach(() => {
  home = temp();
  process.env.FAKE_KEYCHAIN = path.join(home, 'keychain');
});
afterEach(async () => {
  await stop?.();
  stop = null;
  drop(home);
});
async function begin() {
  await stop?.();
  const running = await startCore({ release, home });
  ({ stop } = running);
  return running;
}
const everything = (at: string): string => readdirSync(at, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => readFileSync(path.join(f.parentPath, f.name), 'utf8')).join('\n');
const vaultsOf = async (owner: Remote) => (await owner.states())['base.vaults'] as { vaults: Array<{ id: string; name: string; secrets: Array<{ name: string }> }>; uses: Record<string, string> };
const requests = async (owner: Remote) => ((await owner.states())['vibeness--vault.requests'] ?? []) as any[];
/** As the card sends it: with everything that it has shown. */
const allowed = (owner: Remote, { id, file, name, secret, isNew, isChange, isOpen }: any, more: object = {}) => owner.call('vibeness--vault.allow', { host: null, id, file, name, secret, isNew, isChange, isOpen, ...more });
/** An agent that asks, and what the user sees of it. */
async function asks(owner: Remote, project: string, args: object) {
  const chat = await owner.call<string>('chats.create', { folder: project, title: 'x' });
  await owner.call('chats.send', { chat, text: `tool vibeness--vault_write ${JSON.stringify(args)}` });
  const request = await until('the request', async () => (await requests(owner)).find((r) => r.chat === chat));
  const allow = (more: object = {}) => allowed(owner, request, more);
  const answer = async () => {
    await until('the answer', () => statusIn(home, chat) === 'idle' && chatOf(home, chat).messages.length > 1);
    return textOf(chatOf(home, chat));
  };
  return { chat, request, allow, answer };
}

test('every profile has one vault, two can share it, and no window is told a value', async () => {
  const { owner } = await begin();
  const work = await owner.call<string>('profiles.add', { name: 'Work' });
  const first = await vaultsOf(owner);
  expect(first.vaults.map((v) => v.name)).toEqual(['Personal', 'Work']);
  const own = first.uses[work]!;
  await owner.call('base.vaults.set', { id: own, name: 'STRIPE_KEY', value: 'sk-1234' });
  expect(JSON.stringify(await owner.states())).not.toContain('sk-1234');
  for (const [name, value] of [['two\nlines', 'x'], ['A', '']]) await expect(owner.call('base.vaults.set', { id: own, name, value })).rejects.toThrow();
  await owner.call('base.vaults.use', { id: own, profile: 'default' });
  await expect(owner.call('base.vaults.remove', { id: own })).rejects.toThrow('A profile has this vault');
  // It outlives its profile, and an empty one does not.
  await owner.call('base.vaults.use', { id: first.uses.default!, profile: 'default' });
  await owner.call('profiles.remove', { id: work, sure: true });
  const third = await owner.call<string>('profiles.add', { name: 'Third' });
  await owner.call('profiles.remove', { id: third, sure: true });
  const again = await begin();
  const { vaults, uses } = await vaultsOf(again.owner);
  expect(vaults.map((v) => [v.name, v.secrets.map((s) => s.name)])).toEqual([['Personal', []], ['Work', ['STRIPE_KEY']]]);
  expect(Object.keys(uses)).toEqual(['default']);
  expect(statSync(path.join(home, 'data/vaults.json')).mode & 0o077).toBe(0);
});

test('with a keychain the file has no value, and a lost key is said', async () => {
  const vaults = new Vaults(home, macKeychain);
  vaults.open();
  vaults.adopt({ id: 'default', name: 'Personal' });
  const { id } = vaults.of('default');
  await Promise.all([vaults.set(id, 'ONE', 'sk-one'), vaults.set(id, 'TWO', 'ключ\nof two lines')]);
  expect(readFileSync(path.join(home, 'data/vaults.json'), 'utf8')).not.toMatch(/sk-one|two lines/);
  const again = new Vaults(home, macKeychain);
  again.open();
  expect([await again.read(id, 'ONE'), await again.read(id, 'TWO')]).toEqual(['sk-one', 'ключ\nof two lines']);
  rmSync(process.env.FAKE_KEYCHAIN!);
  const lost = new Vaults(home, macKeychain);
  lost.open();
  await expect(lost.read(id, 'ONE')).rejects.toThrow('not in the keychain');
  await expect(lost.set(id, 'THREE', 'x')).rejects.toThrow('not in the keychain');
  // One that is locked may be open a moment later.
  writeFileSync(process.env.FAKE_KEYCHAIN!, 'locked');
  await expect(lost.read(id, 'ONE')).rejects.toThrow('Unlock it');
  for (const name of ['ONE', 'TWO']) lost.forget(id, name);
  rmSync(process.env.FAKE_KEYCHAIN!);
  await lost.set(id, 'THREE', 'x');
  expect(await lost.read(id, 'THREE')).toBe('x');
});

test('an agent asks, the user allows it, and the value is in the file and nowhere else', async () => {
  const { owner } = await begin();
  const project = repository(path.join(home, 'project'));
  const { uses } = await vaultsOf(owner);
  await owner.call('base.vaults.set', { id: uses.default, name: 'STRIPE_KEY', value: 'sk-1234' });
  const { chat, request, allow, answer } = await asks(owner, project, { name: 'STRIPE_KEY', file: '.env', why: 'payments' });
  expect(request).toMatchObject({ file: '.env', why: 'payments', isNew: true, isChange: false, isOpen: true, state: 'waits' });
  expect(existsSync(path.join(project, '.env'))).toBe(false);
  await expect(allow({ file: '.env.other' })).rejects.toThrow('not what you have seen');
  await allow();
  expect(await answer()).toContain('STRIPE_KEY is in .env now');
  expect(readFileSync(path.join(project, '.env'), 'utf8')).toBe('STRIPE_KEY=sk-1234\n');
  expect(statSync(path.join(project, '.env')).mode & 0o777).toBe(0o600);
  expect(readFileSync(path.join(project, '.gitignore'), 'utf8')).toBe('/.env\n');
  expect(git(project, 'status', '--porcelain')).toBe('?? .gitignore');
  // Once is once.
  await expect(allow()).rejects.toThrow('Nobody waits');
  expect(await requests(owner)).toEqual([]);
  rmSync(path.join(home, 'data/vaults.json'));
  rmSync(path.join(project, '.env'));
  await stop!();
  stop = null;
  expect(everything(home)).not.toContain('sk-1234');
  expect(chatOf(home, chat).messages).toHaveLength(2);
});

test('the user enters what the vault does not have, or refuses', async () => {
  const { owner } = await begin();
  const project = path.join(home, 'plain');
  mkdirSync(project);
  writeFileSync(path.join(project, '.env'), 'A=1\nTOKEN="old" # of last year\nB=2');
  const one = await asks(owner, project, { name: 'TOKEN', file: '.env', why: 'x' });
  expect(one.request).toMatchObject({ isNew: false, isChange: true, isOpen: false });
  await expect(one.allow()).rejects.toThrow('There is no TOKEN in the vault');
  await one.allow({ value: "it's new" });
  expect(await one.answer()).toContain('TOKEN is in .env');
  expect(readFileSync(path.join(project, '.env'), 'utf8')).toBe('A=1\nTOKEN="it\'s new" # of last year\nB=2');
  expect((await vaultsOf(owner)).vaults[0]!.secrets.map((s) => s.name)).toEqual(['TOKEN']);
  // One that is in the vault is not replaced from here.
  const again = await asks(owner, project, { name: 'TOKEN', file: '.env', why: 'x' });
  await again.allow({ value: 'only-here' });
  await again.answer();
  expect(readFileSync(path.join(project, '.env'), 'utf8')).toContain('TOKEN=only-here #');
  const third = await asks(owner, project, { name: 'THIRD', file: '.env', secret: 'Token of the shop, test', why: 'x' });
  await third.allow({ value: "it's new" });
  expect((await vaultsOf(owner)).vaults[0]!.secrets.map((s) => s.name)).toEqual(['TOKEN', 'Token of the shop, test']);
  // The same one under the name that another file needs.
  const fourth = await asks(owner, project, { name: 'SHOP_TOKEN', file: '.env', secret: 'Token of the shop, test', why: 'x' });
  await fourth.allow();
  await fourth.answer();
  expect(readFileSync(path.join(project, '.env'), 'utf8')).toContain('SHOP_TOKEN="it\'s new"');
  const { uses } = await vaultsOf(owner);
  for (const name of ['', ' ', 'two\nlines', 'x'.repeat(101)]) await expect(owner.call('base.vaults.set', { id: uses.default, name, value: 'x' })).rejects.toThrow(/needs a name|one line/);
  await third.answer();
  expect(readFileSync(path.join(project, '.env'), 'utf8')).toContain('THIRD="it\'s new"');
  const two = await asks(owner, project, { name: 'OTHER', file: '.env', why: 'x' });
  await owner.call('vibeness--vault.refuse', { id: two.request.id });
  expect(await two.answer()).toContain('does not want OTHER');
  const names = await owner.call<string>('chats.create', { folder: project, title: 'x' });
  await owner.call('chats.send', { chat: names, text: 'tool vibeness--vault_names {}' });
  await until('the names', () => textOf(chatOf(home, names)).includes('Token of the shop, test'));
});

test('a request outlives the core and the call of the agent, which is told of it', async () => {
  const { owner } = await begin();
  const project = path.join(home, 'plain');
  mkdirSync(project);
  const { request, chat } = await asks(owner, project, { name: 'TOKEN', file: '.env', why: 'x' });
  await owner.call('chats.stop', { chat });
  const again = await begin();
  await until('nobody at work', () => statusIn(home, chat) !== 'working');
  expect((await requests(again.owner))[0]).toMatchObject({ id: request.id, state: 'waits' });
  await allowed(again.owner, request, { value: 'x' });
  await until('a message to the agent', () => chatOf(home, chat).messages.some((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text' && p.text.includes('TOKEN is in .env now'))), 16_000);
  expect(await requests(again.owner)).toEqual([]);
}, 30_000);

test('every call that waits hears the same, and one that was stopped does not count', async () => {
  const { owner } = await begin();
  const project = path.join(home, 'plain');
  mkdirSync(project);
  const args = { name: 'TOKEN', file: '.env', why: 'x' };
  const chat = await owner.call<string>('chats.create', { folder: project, title: 'x' });
  await owner.call('chats.send', { chat, text: 'session' });
  const mcp = await until('the address of the tools', () => /"url":"([^"]+\/mcp\/[^"]+)"/.exec(textOf(chatOf(home, chat)))?.[1]);
  await until('the end of the answer', () => statusIn(home, chat) === 'idle');
  const second = (signal?: AbortSignal) =>
    fetch(mcp, { method: 'POST', signal, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'vibeness--vault_write', arguments: args } }) }).then((r) => r.text());
  const request = () => until('the request', async () => (await requests(owner))[0]);
  await owner.call('chats.send', { chat, text: `tool vibeness--vault_write ${JSON.stringify(args)}` });
  const one = await request();
  const other = second();
  await Bun.sleep(100);
  await allowed(owner, one, { value: 'x' });
  expect(await other).toContain('TOKEN is in .env now');
  await until('the first answer', () => textOf(chatOf(home, chat)).includes('TOKEN is in .env now'));
  await until('the end of the answer', () => statusIn(home, chat) === 'idle');
  // Nobody listens any more when it is allowed.
  const stopped = new AbortController();
  void second(stopped.signal).catch(() => {});
  const two = await request();
  expect(two.id).not.toBe(one.id);
  stopped.abort();
  await Bun.sleep(100);
  await allowed(owner, two, { value: 'y' });
  const told = () => chatOf(home, chat).messages.filter((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text' && p.text.includes('TOKEN is in .env now'))).length;
  await until('a message to the agent', () => told() === 1, 16_000);
  // A change of the core need not wait for the user.
  await owner.call('chats.send', { chat, text: `tool vibeness--vault_write ${JSON.stringify({ ...args, name: 'THIRD' })}` });
  await until('the third request', async () => (await requests(owner)).some((r) => r.name === 'THIRD'));
}, 30_000);

test('what has changed since the user looked is shown first', async () => {
  const { owner } = await begin();
  const project = repository(path.join(home, 'project'));
  const { request, allow, answer } = await asks(owner, project, { name: 'TOKEN', file: '.env', why: 'x' });
  expect(request).toMatchObject({ isNew: true, isChange: false });
  writeFileSync(path.join(project, '.env'), 'TOKEN=of-the-user\n');
  await expect(allow({ value: 'x' })).rejects.toThrow('has changed in the meantime');
  expect(readFileSync(path.join(project, '.env'), 'utf8')).toBe('TOKEN=of-the-user\n');
  const now = (await requests(owner))[0];
  expect(now).toMatchObject({ id: request.id, isNew: false, isChange: true, state: 'waits' });
  await allowed(owner, now);
  await answer();
  expect(readFileSync(path.join(project, '.env'), 'utf8')).toBe('TOKEN=x\n');
});

test('a secret does not get into the changes, also where the file was there and not ignored', async () => {
  const { owner } = await begin();
  const project = repository(path.join(home, 'project'));
  writeFileSync(path.join(project, '.env'), 'A=1\n');
  // An answer that knows the file.
  const before = await owner.call<string>('chats.create', { folder: project, title: 'x' });
  await owner.call('chats.send', { chat: before, text: 'hello' });
  await until('the answer', () => statusIn(home, before) === 'idle' && chatOf(home, before).messages.length > 1);
  const { chat, allow, answer } = await asks(owner, project, { name: 'TOKEN', file: '.env', why: 'x' });
  await allow({ value: 'sk-very-secret' });
  await answer();
  await owner.call('chats.send', { chat, text: 'hello' });
  await until('the next answer', () => statusIn(home, chat) === 'idle' && chatOf(home, chat).messages.length > 3);
  expect(readFileSync(path.join(project, '.env'), 'utf8')).toBe('A=1\nTOKEN=sk-very-secret\n');
  const ignored = () => readdirSync(home, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('/ignored.json'));
  // Git looks at the files after the answer, and whoever ends meanwhile has not written it down.
  await until('git to have looked', () => ignored().length > 0);
  await stop!();
  stop = null;
  const shadows = ignored();
  expect(shadows.length).toBe(1);
  expect(JSON.parse(readFileSync(path.join(home, shadows[0]!), 'utf8'))).toEqual(['.env']);
  // Objects of git are packed, so git itself is asked.
  const shadow = path.dirname(path.join(home, shadows[0]!));
  const objects = git(shadow, `--git-dir=${shadow}`, 'cat-file', '--batch-all-objects', '--batch-check=%(objectname) %(objecttype)').split('\n').filter((l) => l.endsWith(' blob')).map((l) => l.split(' ')[0]!);
  for (const blob of objects) expect(git(shadow, `--git-dir=${shadow}`, 'cat-file', 'blob', blob)).not.toContain('sk-very-secret');
  rmSync(path.join(home, 'data/vaults.json'));
  rmSync(path.join(project, '.env'));
  expect(everything(home)).not.toContain('sk-very-secret');
}, 20_000);

test('vaults of a later version, or that cannot be read, are left alone', async () => {
  const file = path.join(home, 'data/vaults.json');
  mkdirSync(path.dirname(file), { recursive: true });
  const later = JSON.stringify({ v: 2, vaults: 'of another kind' });
  writeFileSync(file, later);
  const { owner } = await begin();
  expect((await vaultsOf(owner) as any).problem).toContain('later version');
  await expect(owner.call('base.vaults.add', { name: 'x' })).rejects.toThrow('later version');
  await owner.call('profiles.remove', { id: await owner.call<string>('profiles.add', { name: 'Work' }), sure: true });
  expect(readFileSync(file, 'utf8')).toBe(later);
  rmSync(file);
  mkdirSync(file);
  const unread = new Vaults(home, null);
  unread.open();
  unread.adopt({ id: 'default', name: 'Personal' });
  expect(() => unread.add('x')).toThrow('cannot be read');
  expect(statSync(file).isDirectory()).toBe(true);
  // One that makes no sense is put aside, and it goes on.
  rmSync(file, { recursive: true });
  writeFileSync(file, '{"v":1,');
  const damaged = new Vaults(home, null);
  damaged.open();
  damaged.adopt({ id: 'default', name: 'Personal' });
  expect(damaged.of('default').name).toBe('Personal');
  expect(readdirSync(path.dirname(file)).filter((name) => name.startsWith('vaults.json.damaged-'))).toHaveLength(1);
});

test('nothing is written outside of the project, into what git tracks, or into other files', async () => {
  const project = repository(path.join(home, 'project'), { '.env.shared': 'A=1\n', 'a.txt': '', 'apps/web/x.txt': '' });
  writeFileSync(path.join(home, '.env'), '');
  symlinkSync(path.join(home, '.env'), path.join(project, '.env.out'));
  symlinkSync(path.join(home, 'nowhere.env'), path.join(project, '.env.dead'));
  symlinkSync(home, path.join(project, 'away'));
  symlinkSync(path.join(project, 'a.txt'), path.join(project, '.env.text'));
  for (const [file, reason] of [['../.env', 'outside'], [path.join(home, '.env'), 'outside'], ['.env.out', 'outside'], ['away/.env', 'outside'], ['.env.dead', 'leads nowhere'], ['.env.text', 'only written into'], ['a.txt', 'only written into'], ['.envrc', 'only written into'], ['.env.example', 'only written into'], ['.git/x.env', 'only written into'], ['nowhere/.env', 'no folder'], ['.env.shared', 'Git tracks'], ['', 'not a file']])
    await expect(look(project, file!)).rejects.toThrow(reason);
  const found = await look(project, 'apps/web/.env.local');
  expect(found).toMatchObject({ file: 'apps/web/.env.local', isNew: true, isOpen: true });
  write(found, 'A', 'x');
  expect(readFileSync(path.join(project, 'apps/web/.gitignore'), 'utf8')).toBe('/.env.local\n');
  expect(await look(project, 'apps/web/.env.local')).toMatchObject({ isNew: false, isOpen: false });
  expect(readdirSync(path.join(project, 'apps/web')).sort()).toEqual(['.env.local', '.gitignore', 'x.txt']);
});

test('what is not in UTF-8 stays as it is, and a file is found in whatever letters it has', async () => {
  const project = repository(path.join(home, 'project'), { 'app/[id]/Prod.env': 'A=1\n' });
  await expect(look(project, 'app/[id]/prod.env')).rejects.toThrow('Git tracks');
  const latin = Buffer.from([0x41, 0x3d, 0xe9, 0x0a]);
  writeFileSync(path.join(project, '.env'), latin);
  writeFileSync(path.join(project, '.gitignore'), latin);
  const found = await look(project, '.env');
  expect(() => write(found, 'B', 'x')).toThrow('not in UTF-8');
  expect(readFileSync(path.join(project, '.env'))).toEqual(latin);
  expect(readFileSync(path.join(project, '.gitignore'))).toEqual(latin);
  writeFileSync(path.join(project, '.env'), '\uFEFFB=1\n');
  write(await look(project, '.env'), 'B', 'x');
  expect(readFileSync(path.join(project, '.env'), 'utf8')).toBe('\uFEFFB=x\n');
  expect(readFileSync(path.join(project, '.gitignore'))).toEqual(Buffer.concat([latin, Buffer.from('/.env\n')]));
});

test('one line is changed, whatever is around it', () => {
  const line = (text: string, value: string, name = 'KEY') => withLine(text, name, value).text;
  expect(line('', 'a')).toBe('KEY=a\n');
  expect(line('A=1', 'a')).toBe('A=1\nKEY=a\n');
  expect(line('A=1\r\nKEY=b\r\nC=3\r\n', 'a')).toBe('A=1\r\nKEY=a\r\nC=3\r\n');
  expect(line('A=1\r\n', 'a')).toBe('A=1\r\nKEY=a\r\n');
  expect(line('export KEY = b # why\n#KEY=c\nMY_KEY=d\n', 'a')).toBe('export KEY = a # why\n#KEY=c\nMY_KEY=d\n');
  expect(line('KEY=\nB=1\n', 'a')).toBe('KEY=a\nB=1\n');
  // The last one counts.
  expect(line('KEY=1\nKEY=2\n', 'a')).toBe('KEY=1\nKEY=a\n');
  // Not within another value, and over several lines.
  expect(line('PEM="x\nKEY=no\ny"\nKEY=\'1\n2\'\nZ=1\n', 'a')).toBe('PEM="x\nKEY=no\ny"\nKEY=a\nZ=1\n');
  expect(line('', '$& $1 #x')).toBe("KEY='$& $1 #x'\n");
  expect(line('KEY=1\n', '$& $1')).toBe("KEY='$& $1'\n");
  expect(line('', "a'b\nc")).toBe('KEY="a\'b\nc"\n');
  expect(line('', "a'$b")).toBe("KEY=`a'$b`\n");
  expect(() => line('', '\'"`')).toThrow('quotation marks');
  // Quotes that close nothing: that one line, and not what comes after it.
  for (const odd of ["'it\\'s'", '"a"b', "'open", '"open \\"', '`a` b', "'it"]) expect(line(`KEY=${odd}\nB='x'\n`, 'a')).toBe("KEY=a\nB='x'\n");
  expect(line("KEY='a'# note\n", 'b')).toBe('KEY=b # note\n');
  expect(line('KEY= # note\nB=1\n', 'a')).toBe('KEY=a # note\nB=1\n');
  expect(line('KEY=a#b # note\r\nB=1\r\n', 'c')).toBe('KEY=c # note\r\nB=1\r\n');
  expect(line('KEY="a\\"b" # note\n', 'c')).toBe('KEY=c # note\n');
  // Written by anybody, so it must not hold up everything else.
  const begun = performance.now();
  for (const long of [`KEY=${' '.repeat(400_000)}x`, `${' '.repeat(400_000)}x`, `KEY=x${' #'.repeat(1)}${' '.repeat(400_000)}x`, 'A="\n'.repeat(100_000), "A='\n".repeat(100_000), `A${' '.repeat(400_000)}`, `export${' '.repeat(400_000)}`]) line(long, 'a');
  expect(performance.now() - begun).toBeLessThan(1_000);
});

test('in the window: a secret is entered, an agent asks for it, and it is allowed or refused', async () => {
  const { owner, url } = await begin();
  const project = repository(path.join(home, 'project'));
  await owner.call('profiles.change', { id: 'default', folder: project });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 860 } });
    page.setDefaultTimeout(5_000);
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => m.type() === 'error' && !m.text().includes('ERR_') && problems.push(m.text()));
    const shot = async (name: string) => void (process.env.SHOTS && (await page.screenshot({ path: path.join(process.env.SHOTS, `vault-${name}.png`) })));
    await page.goto(`${url}/#owner`);
    await openSettings(page, 'Vault');
    await page.getByText('Nothing in here yet').waitFor();
    await shot('empty');
    const add = page.getByRole('form', { name: 'Add a secret' });
    for (const name of ['STRIPE_KEY', 'A_KEY_WITH_QUITE_A_LONG_NAME_THAT_SOMEBODY_HAS_CHOSEN_FOR_A_REASON_OF_THEIR_OWN']) {
      await add.getByLabel('Name').fill(name);
      await add.getByLabel('Value').fill('sk-1234');
      await add.getByRole('button', { name: 'Add' }).click();
      await page.getByRole('listitem', { name, exact: true }).waitFor();
    }
    const line = page.getByRole('listitem', { name: 'STRIPE_KEY', exact: true });
    await line.getByRole('button', { name: 'Replace' }).click();
    await line.getByLabel('New value of STRIPE_KEY').fill('sk-5678');
    // Lines stay lines, and the one at the end of a key is left out.
    const field = line.getByLabel('New value of STRIPE_KEY');
    const paste = (text: string) => field.evaluate((at, text) => {
      const data = new DataTransfer();
      data.setData('text/plain', text);
      at.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, text);
    await field.fill('');
    await paste('sk-5678\n');
    expect(await field.inputValue()).toBe('sk-5678');
    expect(await field.evaluate((at) => getComputedStyle(at).getPropertyValue('-webkit-text-security'))).toBe('disc');
    await shot('page');
    await line.getByRole('button', { name: 'Replace' }).last().click();
    await line.getByLabel('New value of STRIPE_KEY').waitFor({ state: 'detached' });
    // Another one, and back.
    const which = page.getByRole('group', { name: 'Vault of this profile' });
    await which.getByRole('combobox').click();
    await page.getByRole('option', { name: 'New vault…' }).click();
    await page.getByLabel('Name of the vault').fill('Client');
    await page.getByRole('button', { name: 'Create' }).click();
    await page.getByText('Nothing in here yet').waitFor();
    await page.getByRole('region', { name: 'Not used by any profile' }).getByRole('button', { name: 'Delete' }).click();
    await page.getByText('Delete “Personal” with its 2 secrets?').waitFor();
    await shot('unused');
    await which.getByRole('combobox').click();
    await page.getByRole('option', { name: 'Personal · not used' }).click();
    await line.waitFor();
    await page.getByRole('button', { name: 'Close the settings' }).click();

    const send = async (args: object) => {
      await page.getByLabel('Message', { exact: true }).fill(`tool vibeness--vault_write ${JSON.stringify(args)}`);
      await page.keyboard.press('Enter');
    };
    await send({ name: 'STRIPE_KEY', file: '.env', why: 'The checkout calls Stripe with it, and the tests need one, too.' });
    const card = page.getByRole('group', { name: 'STRIPE_KEY for .env' });
    await card.getByText('The checkout calls Stripe').waitFor();
    await page.getByRole('img', { name: 'Asks for a secret' }).waitFor();
    await shot('asks');
    await card.getByRole('button', { name: 'Write to file' }).click();
    await page.getByRole('log').getByText('STRIPE_KEY is in .env now').waitFor();
    await card.waitFor({ state: 'detached' });
    expect(readFileSync(path.join(project, '.env'), 'utf8')).toBe('STRIPE_KEY=sk-5678\n');

    await send({ name: 'SENTRY_DSN', file: '.env', why: 'Errors are sent there.' });
    const other = page.getByRole('group', { name: 'SENTRY_DSN for .env' });
    expect(await other.getByRole('button', { name: 'Write to file' }).isDisabled()).toBe(true);
    await other.getByLabel('Value of SENTRY_DSN').fill('https://key@sentry.example/1');
    // Something else is asked for under the same name: nothing that was entered goes there.
    appendFileSync(path.join(project, '.env'), 'SENTRY_DSN=of-the-user\n');
    await other.getByRole('button', { name: 'Write to file' }).click();
    await other.getByText('Replaces the present value').waitFor();
    expect(await other.getByLabel('Value of SENTRY_DSN').count()).toBe(0);
    expect(await other.getByRole('button', { name: 'Replace in file' }).isDisabled()).toBe(true);
    await shot('enters');
    await other.getByRole('button', { name: 'Refuse' }).click();
    await page.getByRole('log').getByText('does not want SENTRY_DSN').waitFor();
    expect(readFileSync(path.join(project, '.env'), 'utf8')).toContain('SENTRY_DSN=of-the-user\n');
    // The file that had changed.
    expect(problems.map((text) => /status of (\d+)/.exec(text)?.[1] ?? text)).toEqual(['500']);
  } finally {
    await browser.close();
  }
}, 40_000);
