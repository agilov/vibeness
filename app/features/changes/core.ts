import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { feature, PromptContext, type Chat, type Client, type Part } from '@vibeness/sdk';
import { text } from './git.ts';
import { namedBy } from './named.ts';
import { placeOf, Shadow, type Place, type Snapshot } from './repo.ts';
import { Store } from './store.ts';
import type { Changes, Shown } from './types.ts';
import { change } from './undo.ts';

/** Longer than that, looking at the files is not worth it. */
const PATIENCE_MS = 4_000;
const DAY_MS = 24 * 60 * 60_000;

/** An answer that is being written. */
interface Going {
  place: Place | null;
  before: Promise<Snapshot | null>;
  /** Answers that were done when it began, and when that was. */
  done: number;
  at: number;
}
type Kept = Omit<Going, 'before'> & { before: Snapshot | null };

export default feature((v) => {
  const has = (id: string) => v.chats.list.get().some((c) => c.id === id);
  const store = new Store(path.join(v.folder, 'kept'));
  const reposIn = path.join(v.folder, 'repos');
  const shadows = new Map<string, Shadow>();
  const shadowOf = (root: string): Shadow => {
    let found = shadows.get(root);
    if (!found) shadows.set(root, (found = new Shadow(reposIn, root, path.dirname(path.dirname(v.folder)))));
    return found;
  };
  const going = new Map<string, Going>();
  /** Answers that are done and are being compared. */
  let finishing = 0;
  /** From then on, the files belong to the next one. Git may still be looking. */
  let isOver = false;
  v.onStop(() => void (isOver = true));
  const readJson = <T,>(name: string, otherwise: T): T => {
    try {
      return JSON.parse(readFileSync(path.join(v.folder, name), 'utf8')) as T;
    } catch {
      return otherwise;
    }
  };
  const writeJson = (name: string, value: unknown) => {
    if (isOver) return;
    const file = path.join(v.folder, name);
    writeFileSync(`${file}.tmp`, JSON.stringify(value), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  };
  /** Where it took too long, and when. Every message would begin it again. After a week the repository may be another one. */
  const tooLarge = new Map(Object.entries(readJson<Record<string, number>>('too-large.json', {})).filter(([, at]) => Date.now() - at < 7 * DAY_MS));
  const followers = new Map<string, Set<(all: Shown) => void>>();
  /** Another core goes on with it. */
  const keepGoing = async () => {
    const all = [...going];
    const before = await Promise.all(all.map(([, one]) => one.before));
    // The place is known by now. And one may be over, with another in its place that tells of itself.
    writeJson('going.json', Object.fromEntries(all.flatMap(([id, one], i): Array<[string, Kept]> => (going.get(id) === one ? [[id, { ...one, before: before[i]! }]] : []))));
  };
  const works = (chat: Chat) => chat.status === 'working' || chat.status === 'asks';
  const answers = ({ messages }: Chat) => messages.filter((m) => m.role === 'agent' && m.doneAt !== undefined);

  // Nobody needs to know what cannot be shown.
  const shown = (chat: string): Shown => Object.fromEntries(Object.entries(store.all(chat)).map(([id, { files, ran, undone }]) => [id, { ran, undone, files: files.map(({ before: _, after: __, private: ___, ...file }) => file) }]));
  const tell = (chat: string) => {
    const all = followers.get(chat);
    if (!all?.size) return;
    const now = shown(chat);
    for (const send of all) send(now);
  };

  // What features keep in folders of their own is no project of the user.
  const isOurs = ({ folder }: Chat) => existsSync(folder) && !`${folder}${path.sep}`.startsWith(path.dirname(v.folder) + path.sep);
  const snapshot = async (place: Place | null): Promise<Snapshot | null> => {
    if (!place || tooLarge.has(place.root) || isOver) return null;
    const begin = Date.now();
    try {
      return await shadowOf(place.root).look(place.inside, PATIENCE_MS);
    } catch (error) {
      if (Date.now() - begin >= PATIENCE_MS) {
        tooLarge.set(place.root, Date.now());
        writeJson('too-large.json', Object.fromEntries(tooLarge));
      } else console.error('Changes of an answer:', error);
      return null;
    }
  };

  // Whoever adds to a message is asked right before the agent gets it. The message does not wait: no agent is at the first file
  // before git has looked, and whoever loads the page again in that moment would not hear that it was sent.
  v.add(PromptContext, (chat) => {
    // What waits behind an answer begins with its end.
    if ((going.has(chat.id) && works(chat)) || !isOurs(chat)) return null;
    const one: Going = { place: null, before: Promise.resolve(null), done: answers(chat).length, at: Date.now() };
    // Even starting git takes a moment, and the message goes first.
    one.before = new Promise((r) => setTimeout(r)).then(async () => snapshot((one.place = await placeOf(chat.folder))));
    going.set(chat.id, one);
    void keepGoing();
    return null;
  });

  /** What the agent and its subagents have done in this answer. */
  const doneIn = (chat: Chat, done: number, at: number): Part[] => [
    ...answers(chat).slice(done),
    ...chat.subagents.flatMap((a) => a.messages.filter((m) => m.role === 'agent' && (m.doneAt ?? Infinity) >= at)),
  ].flatMap((m) => m.parts);

  const finish = async (chat: Chat, answer: string, { place, done, at }: Going, before: Snapshot | null, after: Snapshot | null) => {
    if (!place || !before || !after || isOver) return;
    const files = await shadowOf(place.root).compare(before, after, place.inside, (blob, bytes) => isOver || store.keep(chat.id, answer, blob, bytes));
    if (files.length === 0 || isOver) return;
    const folder = path.join(place.root, place.inside);
    const named = namedBy(doneIn(chat, done, at), [...new Set([path.resolve(chat.folder), folder.replace(/[\\/]$/, '')])]);
    store.write(chat.id, answer, { folder, ran: named.ran, undone: [], files: files.map((f) => ({ ...f, named: named.files.has(f.path) })) });
    tell(chat.id);
  };

  const lookAt = async (id: string): Promise<void> => {
    const one = going.get(id);
    if (!one) return;
    if (!has(id)) return void going.delete(id);
    const chat = await v.chats.read(id);
    if (isOver) return;
    // Somebody else was here in the meantime. What this one has seen may be news to the next answer, too.
    if (going.get(id) !== one) return lookAt(id);
    const all = answers(chat);
    if (all.length === one.done) return;
    // The next message may be on its way already: what is after this answer is before that one.
    // In turn at once, or it would see what is saved until the first look is over.
    const after = one.place ? snapshot(one.place) : one.before.then(() => snapshot(one.place));
    if (works(chat)) {
      const next: Going = { place: one.place, before: after, done: all.length, at: Date.now() };
      void one.before.then(() => (next.place = one.place));
      going.set(id, next);
    } else going.delete(id);
    void keepGoing();
    finishing++;
    void Promise.all([one.before, after])
      .then(([a, b]) => finish(chat, all.at(-1)!.id, one, a, b))
      .catch((error) => console.error('Changes of an answer:', error))
      .finally(() => finishing--);
  };
  const look = () => {
    // One that was removed in this very moment has nothing to be shown any more.
    for (const id of [...going.keys()]) void lookAt(id).catch((error) => has(id) && console.error('Changes of an answer:', error));
  };
  for (const [id, one] of Object.entries(readJson<Record<string, Kept>>('going.json', {}))) if (one.at) going.set(id, { ...one, before: Promise.resolve(one.before) });
  look();
  v.chats.list.subscribe(look);

  // ── What is not needed any more ──

  /** Removed when it was last looked. A moment later, somebody may bring it back. */
  let missing = new Set(store.chats());
  const tidy = async () => {
    const gone = store.chats().filter((chat) => !has(chat));
    for (const chat of gone) if (missing.has(chat)) store.forget(chat);
    missing = new Set(gone);
    for (const chat of store.tidy()) tell(chat);
    for (const name of existsSync(reposIn) ? readdirSync(reposIn) : []) {
      // What they have seen is needed until the end.
      if (going.size > 0 || finishing > 0 || isOver) return;
      const at = path.join(reposIn, name);
      const root = existsSync(path.join(at, 'root')) ? readFileSync(path.join(at, 'root'), 'utf8') : '';
      const index = statSync(path.join(at, 'index'), { throwIfNoEntry: false });
      if (!existsSync(root) || !existsSync(path.join(at, 'ready')) || (index && Date.now() - index.mtimeMs > 30 * DAY_MS)) {
        shadows.delete(root);
        rmSync(at, { recursive: true, force: true });
      } else await shadowOf(root).tidy();
    }
  };
  // From the time when it lay beside them, and led into the repository of the user.
  for (const name of readdirSync(v.folder)) if (name.endsWith('.json') && !['going.json', 'too-large.json'].includes(name)) rmSync(path.join(v.folder, name), { force: true });
  void tidy().catch((error) => console.error('Changes of an answer:', error));
  v.every(60 * 60_000, tidy);

  // ── What a window asks ──

  const find = async (client: Client, chat: string, answer: string, what: 'read' | 'write'): Promise<Changes> => {
    const found = (await v.chats.may(client, String(chat), what)) ? store.read(String(chat), String(answer)) : null;
    if (!found) throw new Error('There are no such changes');
    return found;
  };
  v.stream('of', async ({ chat }: { chat: string }, send: (all: Shown) => void, client) => {
    if (!(await v.chats.may(client, String(chat), 'read'))) throw new Error('There is no such chat');
    const all = followers.get(chat) ?? new Set();
    followers.set(chat, all.add(send));
    send(shown(chat));
    return () => {
      all.delete(send);
      if (all.size === 0) followers.delete(chat);
    };
  });
  v.action('diff', async ({ chat, answer, file }: { chat: string; answer: string; file: string }, client) => {
    const found = (await find(client, chat, answer, 'read')).files.find((f) => f.path === file);
    if (!found) throw new Error('It was not changed');
    if (found.stays === 'link') return 'This is a link.';
    if (found.stays) return 'It is too large to be shown.';
    const [before, after] = [found.before, found.after].map((version) => (version ? store.blob(chat, answer, version.blob) : '/dev/null')) as [string, string];
    const said = before === after ? '' : await text(v.folder, ['diff', '--no-index', '--no-ext-diff', '--no-textconv', '--', before, after], { codes: [0, 1] });
    // Its head has names that nobody knows.
    const start = said.indexOf('\n@@');
    const mode = found.before && found.after && found.before.mode !== found.after.mode ? [found.after.mode === '100755' ? 'It can be run now.' : 'It cannot be run any more.'] : [];
    return [...mode, ...(start === -1 ? [] : [said.slice(start + 1).trimEnd()])].join('\n') || 'The file is empty.';
  });
  let turn: Promise<unknown> = Promise.resolve();
  /** `also`: files that no edit of the agent names, and the user wants to have taken back with the others. */
  v.action('toggle', async ({ chat, answer, also = [] }: { chat: string; answer: string; also?: string[] }, client) => {
    await find(client, chat, answer, 'write');
    // One after the other: two clicks would both begin with the same files.
    const work = turn.then(async () => {
      // It would count as something that the agent has done.
      if (works(await v.chats.read(chat))) throw new Error('The agent is at work. Wait until it is done');
      const changes = await find(client, chat, answer, 'write');
      const isRedo = changes.undone.length > 0;
      const wanted = changes.files.filter((f) => !f.stays && (isRedo ? changes.undone.includes(f.path) : f.named || (Array.isArray(also) && also.includes(f.path))));
      if (wanted.length === 0) throw new Error('Choose what to take back');
      await change(changes.folder, wanted, isRedo, (blob) => store.bytes(chat, answer, blob));
      store.write(chat, answer, { ...changes, undone: isRedo ? [] : wanted.map((f) => f.path) });
      tell(chat);
    });
    turn = work.catch(() => {});
    return work;
  });
  mkdirSync(reposIn, { recursive: true, mode: 0o700 });
});
