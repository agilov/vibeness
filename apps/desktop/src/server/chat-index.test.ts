import { expect, test } from 'bun:test';
import { ChatIndex, excerpt, parseQuery, type ChatSource } from './chat-index';
import { stemRussian } from './stem';
import type { ChatMessage } from './types';

test('forms of a Russian word share a stem', () => {
  for (const forms of ['тема темы темой темами темах', 'деплой деплоя деплою деплоем', 'оплата оплату оплаты', 'кнопка кнопки кнопку', 'секрет секреты секретов', 'настройка настройки настройками', 'поиск поиска поиском', 'чёрточка черточку', 'проверить проверил проверила']) {
    expect(new Set(forms.split(' ').map(stemRussian)).size, forms).toBe(1);
  }
  expect(stemRussian('темный')).not.toBe(stemRussian('темп'));
  expect(stemRussian('relay')).toBe('relay');
});

test('reads queries as people write them', () => {
  expect(parseQuery('где мы решили про "цветную метку" в thread-registry.ts?')).toEqual(['цветную метку', 'решили', 'про', 'thread-registry.ts']);
  expect(parseQuery('что где')).toEqual(['что', 'где']);
  expect(parseQuery('?! ""')).toEqual([]);
});

let n = 0;
const say = (role: 'user' | 'assistant', text: string): ChatMessage => ({ id: `m${n++}`, role, createdAt: 0, parts: [{ type: 'text', text }] });
const chat = (key: string, title: string, messages: ChatMessage[], over: Partial<ChatSource> = {}): ChatSource => ({
  key, title, harness: 'claude', cwd: '/work/shop', updatedAt: Date.now(), running: false, threadId: null, stamp: `${title}${messages.length}`, load: () => messages, ...over,
});
const index = (...sources: ChatSource[]) => {
  const i = new ChatIndex(':memory:');
  i.update(sources);
  return i;
};
const titles = (hits: Array<{ title: string }>) => hits.map((h) => h.title);

test('finds other forms, parts of names and commands', () => {
  const i = index(
    chat('a', 'Payments', [say('user', 'Почини оплату картой'), say('assistant', 'Готово, оплата работает.')]),
    chat('b', 'Sidebar', [say('user', 'move it'), { ...say('assistant', 'Changed AcpSessionManager.'), parts: [
      { type: 'tool-call', toolCallId: '1', toolName: 'Edit', args: { file_path: 'src/thread-registry.ts' }, argsText: '', result: 'secret output' },
      { type: 'text', text: 'Changed AcpSessionManager.' },
    ] }]),
  );
  expect(titles(i.search('оплаты'))).toEqual(['Payments']);
  expect(titles(i.search('SessionManager'))).toEqual(['Sidebar']);
  expect(titles(i.search('thread-registry'))).toEqual(['Sidebar']);
  expect(titles(i.search('payment'))).toEqual(['Payments']);
  expect(i.search('secret output')).toEqual([]);
  expect(i.search('" OR 1 NEAR(')).toEqual([]);
});

test('ranks by meaning, then by time and project', () => {
  const old = { updatedAt: Date.now() - 200 * 86_400_000 };
  const i = index(
    chat('a', 'Old talk', [say('user', 'the relay drops connections')], old),
    chat('b', 'New talk', [say('user', 'the relay drops connections')]),
    chat('c', 'Mentions', [say('user', 'something else'), say('assistant', 'the relay is fine')]),
    chat('d', 'Relay drops connections', [say('user', 'look at it')], { cwd: '/work/other' }),
  );
  expect(titles(i.search('relay drops connections'))).toEqual(['Relay drops connections', 'New talk', 'Old talk', 'Mentions']);
  expect(titles(i.search('relay', { project: 'other' }))).toEqual(['Relay drops connections']);
  expect(titles(i.search('relay', { after: Date.now() - 86_400_000 }))).not.toContain('Old talk');
});

test('follows changes and forgets deleted chats', () => {
  const i = index(chat('a', 'One', [say('user', 'alpha')]), chat('b', 'Two', [say('user', 'beta')]));
  const id = i.list().find((c) => c.title === 'One')!.id;
  let loads = 0;
  const same = chat('b', 'Two', [say('user', 'beta')]);
  i.update([chat('a', 'One', [say('user', 'alpha'), say('assistant', 'gamma')]), { ...same, load: () => (loads++, same.load()) }]);
  expect(loads).toBe(0);
  expect(i.search('gamma')[0]).toMatchObject({ id, excerpts: [{ message: 2, role: 'assistant', text: 'gamma' }] });
  i.update([same]);
  expect(i.search('alpha')).toEqual([]);
  expect(i.search('alph')).toEqual([]);
  expect(i.read(id)).toBeNull();
  // Its number is never given to another chat.
  i.update([same, chat('z', 'Three', [say('user', 'delta')])]);
  expect(i.search('delta')[0].id).not.toBe(id);
});

test('cuts the excerpt where the words are', () => {
  const text = `${'lorem ipsum '.repeat(60)}the discount field accepts codes ${'dolor sit '.repeat(60)}`;
  const cut = excerpt(text, ['discount', 'codes']);
  expect(cut).toContain('discount field accepts codes');
  expect(cut.length).toBeLessThan(260);
});
