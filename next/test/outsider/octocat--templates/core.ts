import { randomUUID } from 'node:crypto';
import { feature, PromptContext, SearchSource } from '@vibeness/sdk';
import { read, slashOf, type Template } from './template.ts';

const FIRST: Template[] = [
  { id: 'review', name: 'Review', text: 'Review {{what}} for mistakes. Name the worst ones first, with the file and the line.' },
  { id: 'explain', name: 'Explain', text: 'Explain how this project works, in ten sentences.' },
];

export default feature((v) => {
  const templatesOf = v.stateOf<Template[]>('all', FIRST);

  v.action('save', ({ id = randomUUID(), name, text }: Partial<Template>, _, profile) => {
    const all = templatesOf(profile);
    const next = { id, name: String(name ?? '').trim(), text: String(text ?? '') };
    if (!slashOf(next.name)) throw new Error('A template needs a name');
    if (!next.text.trim()) throw new Error('A template needs a text');
    if (all.get().some((t) => t.id !== id && slashOf(t.name) === slashOf(next.name))) throw new Error(`There is another one called /${slashOf(next.name)}`);
    all.set(all.get().some((t) => t.id === id) ? all.get().map((t) => (t.id === id ? next : t)) : [...all.get(), next]);
    return id;
  });
  v.action('remove', ({ id }: { id: string }, _, profile) => templatesOf(profile).set(templatesOf(profile).get().filter((t) => t.id !== id)));
  /** One with the name of one that is there takes its place. */
  v.action('import', ({ json }: { json: string }, _, profile) => {
    const all = templatesOf(profile);
    const found = new Map(read(json).map((t) => [slashOf(t.name), t]));
    const rest = all.get().filter((t) => !found.has(slashOf(t.name)));
    all.set([...rest, ...[...found.values()].map((t) => ({ id: randomUUID(), ...t }))]);
    return found.size;
  });

  // The names are found as commands, which can be run. This is for what is in them.
  v.add(SearchSource, (query, profile) =>
    templatesOf(profile).get().filter((t) => t.text.toLowerCase().includes(query)).map((t) => ({ title: `/${slashOf(t.name)}: ${t.text}`.slice(0, 120), detail: 'Template' })),
  );

  // Whoever sends `/review` without waiting for the field to be filled still gets what they mean.
  v.add(PromptContext, (chat, message, { isTyped }) => {
    const [, name, rest] = /^\/(\S+)\s*([^]*)$/.exec(message) ?? [];
    const template = isTyped && name && templatesOf(chat.profile).get().find((t) => slashOf(t.name) === name);
    return template ? `/${name} is a template of the user. It means:\n${template.text}${rest ? `\nWhat is to be filled in: ${rest}` : ''}` : null;
  });
});
