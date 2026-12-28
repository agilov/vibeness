import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  AgentTool, CanRemoveChat, CHIP, feature, point, PromptContext, SearchSource, wordsOf,
  type AddOptions, type Cell, type Chat, type ChatStart, type ChatStatus, type ChatSummary, type Client, type Entry, type Found, type MaybePromise, type Message, type Opinion, type Point, type Profile,
  type PromptInfo, type Readable, type Settings, type StateOptions, type ToolContent, type Verdict,
} from '@vibeness/sdk';
import { Greeting } from '@features/museum--lib';
import { small } from 'small';
import type { Visit } from './words.ts';

const Own: Point<number, Array<Entry<number>>> = point.list<number>('museum--everything.own');
const Named = point.map<{ title: string }>('museum--everything.named');
const Single = point.one<string>('museum--everything.single');
const May = point.decision<string>('museum--everything.may');

export default feature((v) => {
  const steps: StateOptions<{ visits: Visit[] }>['steps'] = [(old: Visit[]) => ({ visits: old })];
  const visits: Cell<{ visits: Visit[] }> = v.state('visits', { visits: [] as Visit[] }, { steps, view: (value, client: Client) => (client.kind === 'owner' ? value : { visits: value.visits.slice(-1) }) });
  const notes = v.stateOf<string[]>('notes', []);
  const settings: Readable<Settings> = v.settings();
  let ticks = 0;
  v.every(50, () => void ticks++);
  let changes = 0;
  v.onStop(settings.subscribe(() => void changes++));

  // Places of its own, in every kind.
  const first: AddOptions = { name: 'first', order: 2 };
  v.add(Own, 2, first);
  v.add(Own, 1, { name: 'second', order: 1 });
  v.add(Named, { title: 'named' }, { name: 'x' });
  v.add(Single, 'single');
  v.add(May, (what): Opinion => (what === 'no' ? { deny: 'Not that' } : what === 'maybe' ? { ask: 'Really?' } : undefined));
  const gone = v.add(Own, 3);
  gone();

  v.add(Greeting, (name) => `Welcome, ${name}`);
  v.add(PromptContext, async (chat: Chat, message: string, info: PromptInfo): Promise<string | null> => (message.includes('museum') ? `museum ${chat.profile} ${info.isTyped}` : null));
  v.add(CanRemoveChat, (chat: ChatSummary) => (chat.title === 'Exhibit' ? { deny: 'It belongs to the museum' } : undefined));
  v.add(SearchSource, async (query, profile): Promise<Found[]> => [{ title: `Museum of ${query}`, detail: profile }]);

  v.add(AgentTool, {
    description: 'What the museum knows',
    input: { what: { type: 'string', description: 'Anything', enum: ['all', 'picture'] } },
    required: ['what'],
    offered: async (chat) => chat.folder !== '/nowhere',
    run: async ({ what }: { what: string }, chat): Promise<string | ToolContent> => {
      if (what === 'picture') return { mcp: [{ type: 'text', text: 'a picture' }, { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' }] };
      return `${small('MUSEUM')} ${chat.title}`;
    },
  }, { name: 'know' });

  v.action('visit', ({ by }: { by: string }, client: Client, profile: string) => {
    visits.set({ visits: [...visits.get().visits, { by, at: Date.now() }] });
    notes(profile).set([...notes(profile).get(), by]);
    return `${client.kind} ${profile}`;
  });

  /** One of everything that the core half can do, for the test to look at. */
  v.action('all', async (_: object, client: Client, profile: string) => {
    mkdirSync(path.join(v.folder, 'kept'), { recursive: true });
    writeFileSync(path.join(v.folder, 'kept/file.txt'), 'x');
    const start: ChatStart = { folder: v.folder, title: 'Exhibit' };
    const id = await v.chats.create({ ...start, profile });
    const message: string = await v.chats.send(id, 'museum hello');
    const end = Date.now() + 10_000;
    const status = async (): Promise<ChatStatus> => (await v.chats.read(id)).status;
    while ((await status()) !== 'idle' && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    const chat = await v.chats.read(id);
    const said: Message = chat.messages[0]!;
    const may: Promise<Verdict> = v.read(May).get()('no');
    const all: MaybePromise<Profile[]> = v.profiles.list.get();
    await v.chats.stop(id);
    return {
      id: v.id,
      chat: id,
      same: said.id === message,
      words: wordsOf({ ...said, parts: [{ type: 'text', text: `${CHIP}!` }], chips: [{ kind: 'path', path: 'a/b' }] }),
      answer: wordsOf(chat.messages.at(-1)!),
      fields: Object.keys(chat).sort().join(' '),
      frozen: Object.isFrozen(chat) && Object.isFrozen(chat.messages) && !('set' in v.chats.list),
      nothing: await v.chats.read('nothing').then(() => 'there', () => 'fails'),
      listed: v.chats.list.get().some((c) => c.id === id && c.status === 'idle'),
      mayRead: await v.chats.may(client, id, 'read'),
      mayWrite: await v.chats.may({ kind: 'project', folder: '/elsewhere' }, id, 'write'),
      profiles: (await all).length > 0,
      own: v.read(Own).get().map((e) => e.value),
      named: v.read(Named).get().get('museum--everything.x')?.value.title,
      single: v.read(Single).get()?.value,
      verdict: await may,
      asked: (await v.read(May).get()('maybe')).verdict,
      ticks: ticks > 0,
      settings: { ...settings.get(), all: v.settings(profile).get().word },
      changes,
    };
  });

  v.stream('count', async ({ to }: { to: number }, send: (n: number) => void) => {
    let n = 0;
    const timer = setInterval(() => n < to && send(++n), 5);
    return () => clearInterval(timer);
  });
});
