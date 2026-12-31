import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import path from 'node:path';
import { feature, idThere, type Client } from '@vibeness/sdk/internal';
import { LATE_MS, nextOf, wrongWith, type Plan } from './times.ts';

const LOOK_MS = 10_000;
const MOST = 100;
type Wish = Pick<Plan, 'text' | 'folder' | 'agent' | 'chat' | 'when'> & { id?: string };

export default feature((v) => {
  const plansOf = v.stateOf<Plan[]>('all', []);
  const change = (profile: string, id: string, what: Partial<Plan>) => plansOf(profile).set(plansOf(profile).get().map((p) => (p.id === id ? { ...p, ...what } : p)));
  const owner = (client: Client) => {
    if (client.kind !== 'owner') throw new Error('Only in the window of the owner');
  };

  const begin = async (profile: string, plan: Plan): Promise<string> => {
    if (plan.chat !== null) {
      if (!v.chats.has(plan.chat)) throw new Error('The chat is not there any more');
      await v.chats.send(plan.chat, plan.text);
      return plan.chat;
    }
    if (!statSync(plan.folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`There is no folder ${plan.folder}`);
    const chat = await v.chats.create({ profile, folder: plan.folder, title: plan.title, ...(plan.agent && { agent: plan.agent }) });
    await v.chats.send(chat, plan.text);
    return chat;
  };
  const run = async (profile: string, plan: Plan, at: number) => {
    try {
      const chat = await begin(profile, plan);
      change(profile, plan.id, { last: { at, chat } });
    } catch (error) {
      change(profile, plan.id, { last: { at, chat: null, error: (error as Error).message } });
    }
  };
  const look = () => {
    const now = Date.now();
    for (const { id: profile } of v.profiles.list.get())
      for (const plan of plansOf(profile).get()) {
        if (!plan.on || plan.next === null || plan.next > now) continue;
        const isLate = now - plan.next > LATE_MS;
        const next = nextOf(plan.when, now);
        // Written down before it begins: whatever happens in between, it does not begin twice.
        change(profile, plan.id, { next, on: next !== null, ...(isLate && { last: { at: plan.next, chat: null, error: 'Vibeness was not running at that time' } }) });
        if (!isLate) void run(profile, plan, now);
      }
  };
  // Not at once: right after the start, other features that have something to say to an agent are not there yet.
  v.every(LOOK_MS, look);

  v.action('save', ({ id, text, folder, agent, chat, when }: Wish, client, profile): string => {
    owner(client);
    const now = Date.now();
    const said = String(text ?? '').trim().slice(0, 20_000);
    if (!said) throw new Error('Say what is to be done');
    const wrong = wrongWith(when, now);
    if (wrong) throw new Error(wrong);
    const own = chat === null ? null : idThere(chat);
    if (own !== null && v.chats.list.get().find((c) => c.id === own)?.profile !== profile) throw new Error('There is no such chat');
    if (own === null && (!path.isAbsolute(folder) || !statSync(folder, { throwIfNoEntry: false })?.isDirectory())) throw new Error(`There is no folder ${folder}`);
    const all = plansOf(profile);
    const known = all.get().find((p) => p.id === id);
    if (id !== undefined && !known) throw new Error('This is not there any more');
    if (!known && all.get().length >= MOST) throw new Error('There are too many already. Remove some first');
    const plan: Plan = { id: known?.id ?? randomUUID(), title: said.split('\n')[0]!.slice(0, 60), text: said, folder, agent, chat: own, when, on: true, next: nextOf(when, now), last: known?.last ?? null };
    all.set(known ? all.get().map((p) => (p === known ? plan : p)) : [...all.get(), plan]);
    return plan.id;
  });
  v.action('set', ({ id, on }: { id: string; on: boolean }, client, profile) => {
    owner(client);
    const plan = plansOf(profile).get().find((p) => p.id === id);
    if (!plan) throw new Error('This is not there any more');
    const next = on === true ? nextOf(plan.when, Date.now()) : null;
    if (on === true && next === null) throw new Error('This time is over. Choose another one');
    change(profile, id, { on: on === true, next });
  });
  v.action('remove', ({ id }: { id: string }, client, profile) => {
    owner(client);
    plansOf(profile).set(plansOf(profile).get().filter((p) => p.id !== id));
  });
  v.action('now', async ({ id }: { id: string }, client, profile) => {
    owner(client);
    const plan = plansOf(profile).get().find((p) => p.id === id);
    if (!plan) throw new Error('This is not there any more');
    await run(profile, plan, Date.now());
  });
});
