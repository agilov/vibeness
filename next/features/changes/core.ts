import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { feature, PromptContext, type Chat, type Client } from '@vibeness/sdk';
import { compare, diffOf, rootOf, takeSnapshot, toggle, type Snapshot } from './trees.ts';
import type { OfChat, Shown } from './types.ts';

/** Longer than that, looking at the files is not worth it. */
const PATIENCE_MS = 4_000;

/** An answer that is being written. */
interface Going {
  before: Promise<Snapshot | null>;
  /** Answers that were done when it began. */
  done: number;
}

export default feature((v) => {
  const going = new Map<string, Going>();
  /** From then on, the files belong to the next one. Git may still be looking. */
  let isOver = false;
  v.onStop(() => void (isOver = true));
  /** Where it took too long once. Every message would wait for it again. */
  const tooLarge = new Set<string>();
  const followers = new Map<string, Set<(all: Shown) => void>>();
  /** Another core goes on with it. */
  const goingFile = path.join(v.folder, 'going.json');
  const keepGoing = async () => {
    const all = await Promise.all([...going].map(async ([id, { before, done }]) => [id, { before: await before, done }] as const));
    if (isOver) return;
    writeFileSync(goingFile, JSON.stringify(Object.fromEntries(all.filter(([id]) => going.has(id)))));
  };
  const works = ({ run, waiting }: Chat) => run?.working || waiting.length > 0;
  const answers = ({ messages }: Chat) => messages.filter((m) => m.role === 'agent' && m.doneAt !== undefined);

  // By chat, because nobody looks at all of them.
  const fileOf = (chat: string) => path.join(v.folder, `${chat.replace(/[^\w-]/g, '_')}.json`);
  const read = (chat: string): OfChat => {
    try {
      return JSON.parse(readFileSync(fileOf(chat), 'utf8'));
    } catch {
      return {};
    }
  };
  const shown = (all: OfChat): Shown => Object.fromEntries(Object.entries(all).map(([id, { files, undone }]) => [id, { files, undone }]));
  const write = (chat: string, all: OfChat) => {
    if (isOver) return;
    writeFileSync(`${fileOf(chat)}.tmp`, JSON.stringify(all));
    renameSync(`${fileOf(chat)}.tmp`, fileOf(chat));
    for (const tell of followers.get(chat) ?? []) tell(shown(all));
  };

  // Tasks work in copies of their own, and are looked at as a whole.
  const isOurs = ({ folder }: Chat) => existsSync(folder) && !`${folder}${path.sep}`.startsWith(path.dirname(v.folder) + path.sep);
  const snapshot = async (folder: string): Promise<Snapshot | null> => {
    const root = await rootOf(folder);
    if (!root || tooLarge.has(root)) return null;
    const begin = Date.now();
    const taken = await takeSnapshot(root, PATIENCE_MS);
    if (!taken && Date.now() - begin >= PATIENCE_MS) tooLarge.add(root);
    return taken;
  };

  // Whoever adds to a message is asked right before the agent gets it. The message does not wait: no agent is at the first file
  // before git has looked, and whoever loads the page again in that moment would not hear that it was sent.
  v.add(PromptContext, (chat) => {
    // What waits behind an answer begins with its end.
    if ((going.has(chat.id) && works(chat)) || !isOurs(chat)) return null;
    // Even starting git takes a moment, and the message goes first.
    const before = new Promise((r) => setTimeout(r)).then(() => snapshot(chat.folder));
    going.set(chat.id, { before, done: answers(chat).length });
    void keepGoing();
    return null;
  });

  const look = () => {
    for (const [id, { before, done }] of going) {
      if (!v.chats.has(id)) {
        going.delete(id);
        continue;
      }
      const chat = v.chats.get(id);
      const all = answers(chat);
      if (all.length === done) continue;
      // The next message may be on its way already: what is after this answer is before that one.
      const after = snapshot(chat.folder);
      if (works(chat)) going.set(id, { before: after, done: all.length });
      else going.delete(id);
      void keepGoing();
      const answer = all.at(-1)!.id;
      void Promise.all([before, after]).then(async ([a, b]) => {
        const changes = await compare(a, b);
        if (changes) write(id, { ...read(id), [answer]: changes });
      }).catch((error) => console.error('Changes of an answer:', error));
    }
  };
  try {
    for (const [id, { before, done }] of Object.entries(JSON.parse(readFileSync(goingFile, 'utf8')) as Record<string, { before: Snapshot | null; done: number }>)) going.set(id, { before: Promise.resolve(before), done });
  } catch {
    // Nobody was answering.
  }
  look();
  v.chats.list.subscribe(look);

  const find = (client: Client, chat: string, answer: string, what: 'read' | 'write') => {
    const found = v.chats.may(client, String(chat), what) ? read(chat) : {};
    if (!Object.hasOwn(found, answer)) throw new Error('There are no such changes');
    return found[answer]!;
  };
  v.stream('of', ({ chat }: { chat: string }, send: (all: Shown) => void, client) => {
    if (!v.chats.may(client, String(chat), 'read')) throw new Error('There is no such chat');
    const all = followers.get(chat) ?? new Set();
    followers.set(chat, all.add(send));
    send(shown(read(chat)));
    return () => {
      all.delete(send);
      if (all.size === 0) followers.delete(chat);
    };
  });
  v.action('diff', ({ chat, answer, file }: { chat: string; answer: string; file: string }, client) => {
    const changes = find(client, chat, answer, 'read');
    if (!changes.files.some((f) => f.path === file)) throw new Error('It was not changed');
    return diffOf(changes, file);
  });
  let turn: Promise<unknown> = Promise.resolve();
  v.action('toggle', ({ chat, answer }: { chat: string; answer: string }, client) => {
    find(client, chat, answer, 'write');
    // One after the other: two clicks would both begin with the same files.
    const work = turn.then(async () => {
      // It would count as something that the agent has done.
      if (works(v.chats.get(chat))) throw new Error('The agent is at work. Wait until it is done');
      const next = await toggle(find(client, chat, answer, 'write'));
      write(chat, { ...read(chat), [answer]: next });
    });
    turn = work.catch(() => {});
    return work;
  });
});
