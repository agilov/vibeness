import { expect, test } from 'bun:test';
import path from 'node:path';
import { chromium } from 'playwright';
import { drop, releases, startCore, temp } from './help.ts';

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
  await page.getByRole('button', { name: 'Dictate' }).click();
  await page.evaluate(() => { const { mic } = window as any; mic.stop = () => (mic.onerror({ error: 'aborted' }), mic.onend()); });
  await page.getByRole('button', { name: 'Stop dictation' }).click();
  await page.getByRole('button', { name: 'Dictate' }).waitFor();
  expect(await page.getByRole('alert').count()).toBe(0);
  expect(problems).toEqual([]);

  const without = await browser.newPage();
  await without.addInitScript(() => { delete (window as any).webkitSpeechRecognition; delete (window as any).SpeechRecognition; });
  await without.goto(`${running.url}/#owner`);
  await without.getByRole('textbox', { name: 'Message' }).waitFor();
  expect(await without.getByRole('button', { name: 'Dictate' }).count()).toBe(0);
  await browser.close();
  await running.stop();
  drop(folder);
}, 40_000);
