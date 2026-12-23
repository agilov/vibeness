import { seedThreads } from '@vibeness/testkit';
import { expect, test as base, VibenessApp } from '../fixtures';

/** Long chats must stay cheap: what goes over the wire to another machine is counted here. */
const test = base.extend<{ long: { app: VibenessApp; received: () => Promise<number> } }>({
  long: async ({ page, world, launch }, use) => {
    const output = 'src/checkout.ts:12: export const checkout = (items) => total;\n'.repeat(150);
    seedThreads(world, [
      { title: 'Small', turns: [{ user: 'hi', assistant: 'small answer' }] },
      {
        title: 'Huge',
        turns: Array.from({ length: 150 }, (_, i) => ({
          user: `question ${i}.`,
          tool: { name: 'Bash', args: { command: `step ${i}` }, result: output },
          assistant: `answer ${i}.`,
        })),
      },
    ]);
    await page.addInitScript(() => {
      const w = window as typeof window & { received: number };
      w.received = 0;
      const Original = window.EventSource;
      window.EventSource = class extends Original {
        constructor(url: string | URL, init?: EventSourceInit) {
          super(url, init);
          this.addEventListener('message', (e) => (w.received += (e as MessageEvent<string>).data.length));
        }
      };
    });
    const app = new VibenessApp(page);
    await app.open((await launch()).url);
    await expect(app.replies.last()).toContainText('small answer');
    await use({
      app,
      received: () =>
        page.evaluate(() => {
          const w = window as typeof window & { received: number };
          const n = w.received;
          w.received = 0;
          return n;
        }),
    });
  },
});

test('opens a long chat at its end and loads the rest on demand', async ({ long: { app, received }, page }) => {
  await page.waitForTimeout(500);
  await received();
  await app.thread('Huge').click();
  await expect(app.replies.last()).toContainText('answer 149.');
  expect(await received()).toBeLessThan(400_000); // the whole chat is 1.6 MB

  const users = page.locator('.dt-msg-user');
  const more = page.getByRole('button', { name: /Show earlier messages/ });
  await expect(more).toContainText('282 hidden');
  while (await more.isVisible()) {
    const before = await users.count();
    await more.click();
    await expect.poll(() => users.count()).toBeGreaterThan(before);
  }
  await expect(users).toHaveCount(150);
  await expect(users.first()).toContainText('question 0.');

  // New messages go to the end, and nothing that was loaded gets lost.
  await app.send('One more');
  await expect(app.replies.last()).toContainText('One more');
  await expect(users).toHaveCount(151);
  await app.thread('Small').click();
  await expect(app.replies.last()).toContainText('small answer');
  await app.thread('Huge').click();
  await expect(app.replies.last()).toContainText('One more');
});

test('a long answer is sent once, not again with every word', async ({ long: { app, received } }) => {
  await received();
  await app.send('[work 60 400]');
  await expect(app.replies.last()).toContainText('Finished.', { timeout: 20_000 });
  await expect(app.replies.last()).toContainText('word0 word1');
  await expect(app.replies.last()).toContainText('word398 word399');
  // 60 outputs of 3.6 KB and the text; it was over 60 MB.
  expect(await received()).toBeLessThan(900_000);
});
