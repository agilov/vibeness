import { expect, test } from 'bun:test';
import path from 'node:path';
import { chromium } from 'playwright';
import { languageOfText, sentencesOf, speakable } from '../features/voice/speak.ts';
import { chatOf, drop, releases, startCore, temp, until } from './help.ts';

test('what is dictated goes into the message of the chat it was begun in', async () => {
  const folder = temp();
  const { one: release } = await releases(folder);
  const running = await startCore({ release, home: path.join(folder, 'home') });
  await running.say('AAA');
  await running.say('BBB');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
  page.setDefaultTimeout(4_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.addInitScript(() => {
    const w = window as any;
    delete w.webkitSpeechRecognition;
    w.SpeechRecognition = class {
      start() { w.mic = this; }
      stop() { (this as any).onend?.(); }
      abort() { w.aborted = (w.aborted ?? 0) + 1; (this as any).onend?.(); }
    };
    w.hear = (text: string, isFinal: boolean) => w.mic.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal })] });
  });
  await page.goto(`${running.url}/#owner`);
  const open = (title: string) => page.getByRole('button', { name: `idle ${title}`, exact: true }).click();
  const field = page.getByRole('textbox', { name: 'Message' });
  const hear = (text: string, isFinal = true) => page.evaluate(([t, f]) => (window as any).hear(t, f), [text, isFinal] as const);
  await open('AAA');
  await field.fill('Hello');
  await page.getByRole('button', { name: 'Dictate' }).click();
  await hear('my wor', false);
  await page.getByRole('status').getByText('my wor').waitFor();
  expect((await field.innerText()).trim()).toBe('Hello');
  await hear(' my world ');
  await field.getByText('Hello my world').waitFor();
  // Another chat: it ends, and nothing goes there.
  await open('BBB');
  await page.getByRole('button', { name: 'Dictate' }).waitFor();
  await hear('late words');
  expect((await field.innerText()).trim()).toBe('');
  expect(await page.evaluate(() => (window as any).aborted)).toBe(1);
  await page.getByRole('button', { name: 'Dictate' }).click();
  await page.evaluate(() => { const { mic } = window as any; mic.onerror({ error: 'not-allowed' }); mic.onend(); });
  await page.getByRole('alert').getByText('The microphone is not allowed').waitFor();
  // As WebKit says that nobody writes the words down. The microphone was allowed.
  await page.getByRole('button', { name: 'Dictate' }).click();
  await page.evaluate(() => { const { mic } = window as any; mic.onerror({ error: 'aborted', message: 'Siri and Dictation are disabled' }); mic.onend(); });
  await page.getByRole('alert').getByText('System Settings → Keyboard → Dictation').waitFor();
  // Whoever ends it hears of no error.
  // From now on it is recorded, and loading the window again tries the other way once more.
  await page.getByRole('button', { name: 'Record a voice message' }).waitFor();
  await page.reload();
  await page.getByRole('button', { name: 'Dictate' }).click();
  await page.evaluate(() => { const { mic } = window as any; mic.stop = () => (mic.onerror({ error: 'aborted' }), mic.onend()); });
  await page.getByRole('button', { name: 'Stop dictation' }).click();
  await page.getByRole('button', { name: 'Dictate' }).waitFor();
  expect(await page.getByRole('alert').count()).toBe(0);
  expect(problems).toEqual([]);

  const without = await browser.newPage();
  await without.addInitScript(() => { delete (window as any).webkitSpeechRecognition; delete (window as any).SpeechRecognition; delete (window as any).MediaRecorder; });
  await without.goto(`${running.url}/#owner`);
  await without.getByRole('textbox', { name: 'Message' }).waitFor();
  expect(await without.getByRole('button', { name: /Dictate|Record/ }).count()).toBe(0);
  await browser.close();
  await running.stop();
  drop(folder);
}, 40_000);

test('what of an answer is said aloud', () => {
  expect(speakable('## Done\n\nI have changed **two** files, [cart.ts](src/a/cart.ts) and `src/shop/list.ts`:\n\n- one\n1. two\n\n```ts\nconst a = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nSee https://example.com/x for snake_case_names.')).toBe('Done\nI have changed two files, cart.ts and list.ts:\none\ntwo\nSee for snake_case_names.');
  // Only what is over, and the same again when there is more.
  expect(sentencesOf('It works. Version 1.5 is', false)).toEqual(['It works.']);
  expect(sentencesOf('It works. Version 1.5 is out! And', false)).toEqual(['It works.', 'Version 1.5 is out!']);
  expect(sentencesOf('It works. Version 1.5 is out! And', true)).toEqual(['It works.', 'Version 1.5 is out!', 'And']);
  expect(sentencesOf('Look: this.\n```sh\nnpm test. Really.\n', false)).toEqual(['Look: this.']);
  expect(sentencesOf('Look: this.\n```sh\nnpm test. Really.\n```\nDone. ', false)).toEqual(['Look: this.', 'Done.']);
  expect([languageOfText('Готово, всё работает.', 'en-US'), languageOfText('Готово.', 'uk-UA'), languageOfText('It works.', 'ru-RU'), languageOfText('Es geht.', 'de-DE')]).toEqual(['ru-RU', 'uk-UA', 'en-US', 'de-DE']);
});

test('a conversation: it listens, sends after a pause, says the answer, and listens again', async () => {
  const folder = temp();
  const { one: release } = await releases(folder);
  const home = path.join(folder, 'home');
  const running = await startCore({ release, home });
  await running.owner.call('settings.set', { feature: 'voice', name: 'language', value: 'ru-RU' });
  await running.owner.call('settings.set', { feature: 'voice', name: 'pause', value: 0.6 });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
    page.setDefaultTimeout(5_000);
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    // Ears and a mouth that a test can move.
    await page.addInitScript(() => {
      const w = window as any;
      delete w.webkitSpeechRecognition;
      w.said = [];
      w.SpeechRecognition = class {
        start() { w.mic = this; w.listens = true; w.lang = (this as any).lang; }
        stop() { (this as any).onend?.(); }
        abort() { w.listens = false; }
      };
      w.SpeechSynthesisUtterance = class { constructor(public text: string) {} };
      const queue: any[] = [];
      const next = () => queue[0]?.onstart?.();
      Object.defineProperty(w, 'speechSynthesis', { value: {
        getVoices: () => [], cancel: () => queue.splice(0),
        speak: (words: any) => { if (!words.text.trim()) return; w.said.push(`${words.lang}: ${words.text}${w.listens ? ' (while it listens)' : ''}`); if (queue.push(words) === 1) next(); },
      } });
      // One sentence is over.
      w.spoken = () => { queue.shift()?.onend?.(); next(); };
      w.hear = (text: string) => w.mic.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: false })] });
    });
    await page.goto(`${running.url}/#owner`);
    const hear = (text: string) => page.evaluate((t) => (window as any).hear(t), text);
    const said = () => page.evaluate(() => (window as any).said as string[]);
    const talk = page.getByRole('group', { name: 'Conversation' });
    // In a new chat.
    await page.getByRole('button', { name: 'Talk with the agent' }).click();
    await talk.getByText('Listening').waitFor();
    expect(await page.evaluate(() => (window as any).lang)).toBe('ru-RU');
    await hear('show One');
    await page.waitForTimeout(300);
    await hear('show One is done. Два готово. The end');
    await talk.getByText('Speaking').waitFor();
    expect(await said()).toEqual(['en-US: One is done.', 'ru-RU: Два готово.', 'en-US: The end']);
    if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, 'talk.png') });
    const id = (await running.owner.states())['base.chats'][0].id as string;
    const context = (at: number) => chatOf(home, id).messages.filter((m) => m.role === 'user')[at]!.context!.filter((c) => c.feature === 'voice').map((c) => c.text.slice(0, 30));
    expect(context(0)).toEqual(['The user is talking with you n']);
    for (let i = 0; i < 3; i++) await page.evaluate(() => (window as any).spoken());
    await talk.getByText('Listening').waitFor();

    // The agent asks something: that is for the eyes, and the conversation waits.
    await hear('ask');
    await talk.getByText('The agent waits for your answer above').waitFor();
    await page.locator('.dt-perm-card').getByRole('button', { name: 'Allow' }).click();
    await talk.getByText('Speaking').waitFor();
    // Whoever takes the word is heard at once.
    await page.keyboard.press('Escape');
    await talk.getByText('Listening').waitFor();
    // What ends by itself goes on, and nothing of it is lost.
    await page.evaluate(() => { const { mic } = window as any; mic.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: 'hello' }], { isFinal: true })] }); mic.onend(); });
    await until('it is sent', () => chatOf(home, id).messages.at(-1)?.role === 'agent' && chatOf(home, id).messages.at(-2)?.parts.some((p) => p.type === 'text' && p.text === 'hello'));
    expect(context(2)).toEqual([]);
    await talk.getByRole('button', { name: 'End the conversation' }).click();
    await talk.waitFor({ state: 'detached' });
    await page.getByRole('textbox', { name: 'Message' }).fill('typed');
    await page.keyboard.press('Enter');
    await until('it is known that it is over', () => context(3)[0] === 'The user reads your answers ag');
    expect((await said()).some((s) => s.includes('while it listens'))).toBe(false);
    // Another chat ends it, too.
    await page.getByRole('button', { name: 'Talk with the agent' }).click();
    await talk.waitFor();
    await page.keyboard.press('ControlOrMeta+n');
    await talk.waitFor({ state: 'detached' });
    expect(problems).toEqual([]);
  } finally {
    await browser.close();
    await running.stop();
    drop(folder);
  }
}, 60_000);

test('where nothing writes it down, a recording goes to the agent as a file', async () => {
  const folder = temp();
  const { one: release } = await releases(folder);
  const home = path.join(folder, 'home');
  const running = await startCore({ release, home });
  const { id } = await running.say('AAA');
  await running.say('BBB');
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
    page.setDefaultTimeout(5_000);
    await page.addInitScript(() => { delete (window as any).webkitSpeechRecognition; delete (window as any).SpeechRecognition; });
    await page.goto(`${running.url}/#owner`);
    const open = (title: string) => page.getByRole('button', { name: `idle ${title}`, exact: true }).click();
    const field = page.getByRole('textbox', { name: 'Message' });
    const record = page.getByRole('button', { name: 'Record a voice message' });
    await open('AAA');
    // Whoever goes elsewhere in the middle has recorded nothing.
    await record.click();
    await page.getByRole('status').getByText('0:01').waitFor();
    await open('BBB');
    await record.waitFor();
    await open('AAA');
    expect((await field.innerText()).trim()).toBe('');
    await record.click();
    await page.getByRole('status').getByText('0:01').waitFor();
    await page.getByRole('button', { name: 'Stop recording' }).click();
    await field.getByText(/Voice message 0\.0\d\.\w+/).waitFor();
    await field.press('Enter');
    const message = await until('the message', () => chatOf(home, id).messages.filter((m) => m.role === 'user')[1]);
    expect(message.chips).toMatchObject([{ kind: 'file', name: expect.stringMatching(/^Voice message/) }]);
    expect(message.context).toMatchObject([{ feature: 'voice', text: expect.stringContaining('recordings of the user speaking') }]);
    const { bytes } = running.core.chats.file(id, (message.chips![0] as { id: string }).id)!;
    expect(bytes.length).toBeGreaterThan(500);
  } finally {
    await browser.close();
    await running.stop();
    drop(folder);
  }
}, 40_000);
