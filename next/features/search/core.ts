import { feature } from '@vibeness/sdk';
import { SearchSource } from './api.ts';

export default feature((v) => {
  v.add(SearchSource, (query, profile) =>
    v.chats.list.get().filter((c) => c.profile === profile).flatMap(({ id, title }) => {
      if (title.toLowerCase().includes(query)) return [{ title, detail: 'Chat', chat: id }];
      const text = v.chats.get(id).messages.flatMap((m) => m.parts.map((p) => (p.type === 'text' ? p.text : ''))).join(' ');
      const at = text.toLowerCase().indexOf(query);
      return at === -1 ? [] : [{ title, detail: `…${text.slice(Math.max(0, at - 30), at + 50)}…`, chat: id }];
    }),
  );
  v.action('find', async ({ query }: { query: string }, _, profile) => {
    const wanted = query.trim().toLowerCase();
    if (!wanted) return [];
    const sources = v.read(SearchSource).get();
    // One that fails finds nothing; the others still do.
    const found = await Promise.allSettled(sources.map(async ({ value }) => value(wanted, profile)));
    return found.flatMap((f) => (f.status === 'fulfilled' ? f.value : []));
  });
});
