import { afterEach, beforeEach, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { randomFillSync } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { namedBy } from '../features/changes/named.ts';
import { placeOf, Shadow } from '../features/changes/repo.ts';
import { Store } from '../features/changes/store.ts';
import type { Changed } from '../features/changes/types.ts';
import { change } from '../features/changes/undo.ts';

let dir: string;
let ours: string;
const blobs = new Map<string, Buffer>();
const bytesOf = (blob: string) => blobs.get(blob)!;
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const write = (file: string, text: string | Buffer) => {
  mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  writeFileSync(path.join(dir, file), text);
};
const read = (file: string) => (existsSync(path.join(dir, file)) ? readFileSync(path.join(dir, file), 'utf8') : null);
const modeOf = (file: string) => (statSync(path.join(dir, file)).mode & 0o777).toString(8);
const lines = (over: Record<number, string> = {}) => Array.from({ length: 12 }, (_, i) => over[i] ?? `line ${i}`).join('\n') + '\n';

/** What an agent does between two looks. */
async function turn(work: () => void, folder = dir): Promise<Changed[]> {
  const place = (await placeOf(folder))!;
  const shadow = new Shadow(path.join(ours, 'repos'), place.root, ours);
  const before = await shadow.look(place.inside, 5_000);
  work();
  return shadow.compare(before, await shadow.look(place.inside, 5_000), place.inside, (blob, bytes) => blobs.set(blob, Buffer.from(bytes)));
}
const undo = (files: Changed[]) => change(dir, files, false, bytesOf);
const redo = (files: Changed[]) => change(dir, files, true, bytesOf);
/** All of it, as `du` sees it, and no file may be there that a stopped git has left. */
const inRepository = () => execFileSync('sh', ['-c', 'find .git -type f | sort | xargs shasum'], { cwd: dir, encoding: 'utf8' });

beforeEach(() => {
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'vibeness changes ')));
  ours = realpathSync(mkdtempSync(path.join(tmpdir(), 'vibeness-ours-')));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Ann');
  git('config', 'user.email', 'ann@example.com');
  write('a.ts', lines());
  write('old.ts', 'old\n');
  git('add', '-A');
  git('commit', '-qm', 'first');
  // Work of the user from before, partly staged.
  write('mine.ts', 'mine\n');
  git('add', 'mine.ts');
  write('mine.ts', 'mine too\n');
});
afterEach(() => {
  for (const at of [dir, ours]) rmSync(at, { recursive: true, force: true });
  blobs.clear();
});

test('shows what an answer changed, takes it back and brings it back, and leaves the repository alone', async () => {
  const status = git('status', '--porcelain');
  const repository = inRepository();
  const changes = await turn(() => {
    write('a.ts', lines({ 3: 'agent' }));
    write('новый.ts', 'new\n');
    rmSync(path.join(dir, 'old.ts'));
  });
  expect(changes.map(({ path: name, added, removed, binary }) => [name, added, removed, binary])).toEqual([['a.ts', 1, 1, false], ['old.ts', 0, 1, false], ['новый.ts', 1, 0, false]]);
  await undo(changes);
  expect(read('old.ts')).toBe('old\n');
  expect(inRepository()).toBe(repository);
  // Exactly as before, with what the user had staged.
  expect(git('status', '--porcelain')).toBe(status);
  await redo(changes);
  expect(read('a.ts')).toBe(lines({ 3: 'agent' }));
  expect(existsSync(path.join(dir, 'old.ts'))).toBe(false);
});

test('keeps what was changed later in the same file, and touches nothing where it is in the same place', async () => {
  const changes = await turn(() => {
    write('a.ts', lines({ 1: 'agent' }));
    write('b.ts', 'agent\n');
  });
  write('a.ts', lines({ 1: 'agent', 10: 'user' }));
  await undo(changes);
  expect([read('a.ts'), read('b.ts')]).toEqual([lines({ 10: 'user' }), null]);
  await redo(changes);
  write('a.ts', lines({ 1: 'user' }));
  await expect(undo(changes)).rejects.toThrow('Nothing was changed. a.ts: it was changed in the same places since.');
  expect([read('a.ts'), read('b.ts')]).toEqual([lines({ 1: 'user' }), 'agent\n']);
});

test('what is saved while it is being taken back is not lost', async () => {
  const many = Array.from({ length: 300 }, (_, i) => `f/${i}.txt`);
  for (const name of many) write(name, 'before\n');
  write('z.ts', lines());
  const changes = await turn(() => {
    for (const name of many) write(name, 'agent\n');
    write('z.ts', lines({ 1: 'agent' }));
  });
  // One that git has to merge, so it takes a moment. The others have been read by then.
  write('z.ts', lines({ 1: 'agent', 10: 'user' }));
  const work = undo(changes);
  write('f/0.txt', 'agent\nwork of the user\n');
  await expect(work).rejects.toThrow('f/0.txt: it was saved in this very moment');
  expect([read('f/0.txt'), read('f/1.txt'), read('z.ts')]).toEqual(['agent\nwork of the user\n', 'agent\n', lines({ 1: 'agent', 10: 'user' })]);
  write('f/0.txt', 'agent\n');
  const begin = performance.now();
  await undo(changes);
  expect(performance.now() - begin).toBeLessThan(1_500);
  expect(many.every((name) => read(name) === 'before\n')).toBe(true);
}, 20_000);

test('only the folder of the chat, and what the whole repository ignores is ignored there', async () => {
  write('.gitignore', 'secret/\n');
  write('web/index.html', 'before\n');
  write('backend/keys.txt', 'before\n');
  const place = (await placeOf(path.join(dir, 'web')))!;
  expect(place).toEqual({ root: dir, inside: 'web/' });
  const shadow = new Shadow(path.join(ours, 'repos'), dir, ours);
  const keep = (blob: string, bytes: Buffer) => void blobs.set(blob, Buffer.from(bytes));
  const before = await shadow.look('web/', 5_000);
  write('web/index.html', 'after\n');
  write('web/secret/x', 'x\n');
  write('web2/x', 'x\n');
  write('backend/keys.txt', 'after\n');
  // Another chat looks at everything in between.
  await shadow.look('', 5_000);
  const changes = await shadow.compare(before, await shadow.look('web/', 5_000), 'web/', keep);
  expect(changes.map((c) => c.path)).toEqual(['index.html']);
  expect([...blobs.values()].map(String).sort()).toEqual(['after\n', 'before\n']);
  await change(path.join(dir, 'web'), changes, false, bytesOf);
  expect([read('web/index.html'), read('backend/keys.txt')]).toEqual(['before\n', 'after\n']);
});

test('a file that is ignored from now on is let go of: neither its content nor a removal is told', async () => {
  write('.env', 'A=1\n');
  await turn(() => {});
  const changes = await turn(() => {
    write('.gitignore', '/.env\n');
    write('.env', 'A=secret\n');
  });
  expect(changes.map((c) => c.path)).toEqual(['.gitignore']);
  expect(await turn(() => write('.env', 'A=another\n'))).toEqual([]);
  // What the user has in git goes on, ignored or not.
  write('.gitignore', '/.env\n/a.ts\n');
  expect((await turn(() => write('a.ts', lines({ 1: 'x' })))).map((c) => c.path)).toEqual(['a.ts']);
  // Once it is not ignored, it is looked at again; it did not come into being.
  expect((await turn(() => write('.gitignore', ''))).map((c) => c.path)).toEqual(['.gitignore']);
  expect((await turn(() => write('.env', 'A=2\n'))).map((c) => c.path)).toEqual(['.env']);
});

test('line ends are those of the files, whatever git makes of them', async () => {
  for (const [name, set] of [['eol', () => write('.gitattributes', '* text=auto eol=crlf\n')], ['autocrlf', () => git('config', 'core.autocrlf', 'true')]] as const) {
    set();
    write(`${name}/crlf.txt`, 'one\r\ntwo\r\n');
    write(`${name}/lf.txt`, 'one\ntwo\n');
    git('add', '-A');
    git('commit', '-qm', name);
    const changes = await turn(() => {
      write(`${name}/crlf.txt`, 'one\nTWO\n');
      write(`${name}/lf.txt`, 'one\nTWO\n');
      write(`${name}/new.txt`, 'new\n');
    });
    await undo(changes);
    expect([read(`${name}/crlf.txt`), read(`${name}/lf.txt`), read(`${name}/new.txt`)]).toEqual(['one\r\ntwo\r\n', 'one\ntwo\n', null]);
    await redo(changes);
    expect([read(`${name}/crlf.txt`), read(`${name}/new.txt`)]).toEqual(['one\nTWO\n', 'new\n']);
    rmSync(ours, { recursive: true, force: true });
  }
});

test('no filter of the repository is run, and a file that one has on the disk in another form is not damaged', async () => {
  write('.gitattributes', '*.big filter=big\n');
  git('config', 'filter.big.clean', `sh -c 'touch "${dir}/ran"; echo pointer'`);
  git('config', 'filter.big.smudge', 'cat');
  write('video.big', 'the whole video\n');
  git('add', '-A');
  git('commit', '-qm', 'big');
  expect(git('show', 'HEAD:video.big')).toBe('pointer\n');
  rmSync(path.join(dir, 'ran'));
  git('config', 'core.fsmonitor', `touch "${dir}/ran"`);
  const changes = await turn(() => write('video.big', 'cut\n'));
  await undo(changes);
  expect([read('video.big'), read('ran')]).toEqual(['the whole video\n', null]);
});

test('large files are told of and not kept, and what was stopped leaves nothing behind', async () => {
  const big = (n: number) => write('video.bin', randomFillSync(Buffer.alloc(30 << 20), 0, n));
  big(10);
  const repository = inRepository();
  const changes = await turn(() => {
    big(20);
    write('small.ts', 'new\n');
    write('other.bin', Buffer.alloc(25 << 20));
  });
  expect(changes.map((c) => [c.path, c.stays])).toEqual([['small.ts', undefined], ['video.bin', 'large'], ['other.bin', 'large']]);
  // It becomes small: that is no new file, which would be deleted.
  const less = await turn(() => truncateSync(path.join(dir, 'video.bin'), 10));
  expect(less.map((c) => [c.path, c.stays])).toEqual([['video.bin', 'large']]);
  await expect(undo(less)).rejects.toThrow('too large');
  expect(inRepository()).toBe(repository);
  for (let i = 0; i < 150; i++) write(`many/${i}`, randomFillSync(Buffer.alloc(2 << 20)));
  const shadow = new Shadow(path.join(ours, 'repos'), dir, ours);
  await expect(shadow.look('', 150)).rejects.toThrow();
  const left = () => [...new Bun.Glob('**/*').scanSync({ cwd: path.join(ours, 'repos'), dot: true })];
  expect(left().filter((name) => /tmp_obj|\.lock$/.test(name))).toEqual([]);
  expect(inRepository()).toBe(repository);
  // The next one finds a way, and what nobody needs goes.
  await shadow.look('', 20_000);
  rmSync(path.join(dir, 'many'), { recursive: true });
  await shadow.look('', 20_000);
  const before = left().length;
  await shadow.tidy();
  expect(left().length).toBeLessThan(before - 100);
}, 60_000);

test('what can be run and who may read it', async () => {
  write('key', 'one\n');
  write('gone.key', 'secret\n');
  for (const name of ['key', 'gone.key']) chmodSync(path.join(dir, name), 0o600);
  const changes = await turn(() => {
    chmodSync(path.join(dir, 'a.ts'), 0o755);
    write('key', 'two\n');
    rmSync(path.join(dir, 'gone.key'));
  });
  await undo(changes);
  expect([modeOf('a.ts'), modeOf('key'), modeOf('gone.key'), read('key')]).toEqual(['644', '600', '600', 'one\n']);
  await redo(changes);
  expect([modeOf('a.ts'), modeOf('key'), read('a.ts')]).toEqual(['755', '600', lines()]);
});

test('all or nothing, also where a file cannot be written', async () => {
  write('b.ts', 'b\n');
  write('sub/c.ts', 'c\n');
  const changes = await turn(() => {
    write('a.ts', 'agent\n');
    write('b.ts', 'agent\n');
    rmSync(path.join(dir, 'sub'), { recursive: true });
  });
  chmodSync(path.join(dir, 'b.ts'), 0o444);
  await expect(undo(changes)).rejects.toThrow('b.ts: it cannot be written');
  expect(read('a.ts')).toBe('agent\n');
  chmodSync(path.join(dir, 'b.ts'), 0o644);
  // This is noticed only when the others are written.
  write('sub', 'a file of the user\n');
  await expect(undo(changes)).rejects.toThrow('Nothing was changed');
  expect([read('a.ts'), read('b.ts'), read('sub')]).toEqual(['agent\n', 'agent\n', 'a file of the user\n']);
});

test('a file that has become a folder, and back', async () => {
  const changes = await turn(() => {
    rmSync(path.join(dir, 'old.ts'));
    write('old.ts/a/index.ts', 'agent\n');
  });
  expect(changes.map((c) => c.path)).toEqual(['old.ts', 'old.ts/a/index.ts']);
  await undo(changes);
  expect(read('old.ts')).toBe('old\n');
  await redo(changes);
  expect(read('old.ts/a/index.ts')).toBe('agent\n');
  write('old.ts/user.ts', 'user\n');
  await expect(undo(changes)).rejects.toThrow('old.ts: there is a folder of this name now');
  expect([read('old.ts/a/index.ts'), read('old.ts/user.ts')]).toEqual(['agent\n', 'user\n']);
});

test('other repositories inside are left alone, and links are not followed', async () => {
  for (const name of ['empty', 'full']) {
    mkdirSync(path.join(dir, name));
    execFileSync('git', ['init', '-q'], { cwd: path.join(dir, name) });
  }
  write('full/x', 'x\n');
  write('sub/a.txt', 'before\n');
  symlinkSync('a.ts', path.join(dir, 'link'));
  const changes = await turn(() => {
    write('full/x', 'y\n');
    write('sub/a.txt', 'agent\n');
    rmSync(path.join(dir, 'link'));
    symlinkSync('/etc/hosts', path.join(dir, 'link'));
  });
  expect(changes.map((c) => [c.path, c.stays])).toEqual([['link', 'link'], ['sub/a.txt', undefined]]);
  const outside = realpathSync(mkdtempSync(path.join(tmpdir(), 'outside-')));
  writeFileSync(path.join(outside, 'a.txt'), 'agent\n');
  renameSync(path.join(dir, 'sub'), path.join(dir, 'was'));
  symlinkSync(outside, path.join(dir, 'sub'));
  await expect(undo(changes.filter((c) => !c.stays))).rejects.toThrow('sub/a.txt');
  expect(readFileSync(path.join(outside, 'a.txt'), 'utf8')).toBe('agent\n');
  rmSync(outside, { recursive: true });
});

test('in the middle of a merge, before the first commit, and without git', async () => {
  git('checkout', '-q', '--', 'mine.ts');
  git('commit', '-qm', 'mine');
  git('checkout', '-qb', 'other');
  write('a.ts', 'other\n');
  git('commit', '-qam', 'other');
  git('checkout', '-q', 'main');
  write('a.ts', 'main\n');
  git('commit', '-qam', 'main');
  expect(() => git('merge', 'other')).toThrow();
  const status = git('status', '--porcelain');
  const conflict = read('a.ts');
  const changes = await turn(() => write('a.ts', 'solved\n'));
  await undo(changes);
  expect([read('a.ts'), git('status', '--porcelain')]).toEqual([conflict, status]);
  rmSync(path.join(dir, '.git'), { recursive: true });
  expect(await placeOf(dir)).toBeNull();
  rmSync(ours, { recursive: true });
  git('init', '-q');
  expect((await turn(() => write('a.ts', 'agent\n'))).map((c) => c.path)).toEqual(['a.ts']);
  expect(await turn(() => {})).toEqual([]);
});

test('whose change it was: what the edits of agents name, in their own ways', () => {
  const call = (more: object) => ({ type: 'tool' as const, id: 'x', title: 'x', status: 'completed', ...more });
  const named = (...calls: object[]) => {
    const { files, ran } = namedBy(calls.map(call), ['/p', '/real/p']);
    return [[...files].filter((f) => f.includes('.')).sort(), ran];
  };
  // Claude Code, Codex and Antigravity.
  expect(named({ kind: 'edit', title: 'Edit src/a.ts', input: { file_path: '/p/src/a.ts', old_string: 'src/no.ts', new_string: '' } })).toEqual([['src/a.ts'], false]);
  expect(named({ kind: 'edit', title: 'Edit', input: { changes: { '/real/p/b.ts': { type: 'update' }, 'c.ts': { type: 'add' } } } })).toEqual([['b.ts', 'c.ts'], false]);
  expect(named({ kind: 'edit', diffs: [{ path: 'd.ts' }], input: '*** Begin Patch\n*** Delete File: e.ts\n*** Update File: f.ts\n*** Move to: g.ts\n' })).toEqual([['d.ts', 'e.ts', 'f.ts', 'g.ts'], false]);
  // Reading names a file, and changes nothing. A command may change any.
  expect(named({ kind: 'read', input: { file_path: '/p/a.ts' } })).toEqual([[], false]);
  expect(named({ kind: 'execute', title: 'rm a.ts', input: { command: 'rm a.ts' } })).toEqual([[], true]);
  expect(named({ kind: 'edit', input: { file_path: '/elsewhere/a.ts' } })).toEqual([[], false]);
});

test('what is kept has an end', () => {
  const store = new Store(path.join(ours, 'kept'));
  const changes = { folder: dir, files: [], ran: false, undone: [] };
  for (const [chat, answer] of [['one', 'a1'], ['one', 'a2'], ['one', 'a3'], ['two', 'a1']] as const) {
    store.keep(chat, answer, 'x', Buffer.alloc(1_000));
    store.write(chat, answer, changes);
    const at = Number(answer[1]) * 1_000 + (chat === 'two' ? 5_000 : 0);
    for (const name of readdirSync(path.join(ours, 'kept', chat, answer))) execFileSync('touch', ['-t', `2026010100${String(at / 1_000).padStart(2, '0')}`, path.join(ours, 'kept', chat, answer, name)]);
  }
  expect(store.tidy(1e9, 2)).toEqual(['one']);
  expect([Object.keys(store.all('one')).sort(), Object.keys(store.all('two'))]).toEqual([['a2', 'a3'], ['a1']]);
  expect(store.tidy(2_500, 9)).toEqual(['one']);
  expect(Object.keys(store.all('one'))).toEqual(['a3']);
  store.forget('one');
  expect(store.chats()).toEqual(['two']);
  for (const [chat, answer] of [['..', 'a'], ['two', '../two/a1'], ['two', '__proto__/x']] as const) expect(store.read(chat, answer)).toBeNull();
});
