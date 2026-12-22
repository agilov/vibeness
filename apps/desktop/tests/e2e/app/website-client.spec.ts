import { spawn } from 'node:child_process';
import path from 'node:path';
import type { ChatState, VibenessChat } from '../../../../../packages/cli/src/client';
import { createWorld, REPO_ROOT, startRelay, startSite } from '@vibeness/testkit';
import { expect, test } from '@playwright/test';

declare const window: Window & { chat: VibenessChat; states: ChatState[] };

test('a page chats through npx vibeness with the published client', async ({ page }) => {
  test.setTimeout(60_000);
  const relay = await startRelay();
  const site = await startSite(relay.url);
  const world = createWorld({ scenario: 'ready' });
  const command = spawn(process.execPath, [path.join(REPO_ROOT, 'packages/cli/dist/cli.js'), site.address], {
    env: world.env,
    cwd: world.workspace,
  });
  try {
    const open = (link: string | null) =>
      page.evaluate(async (value) => {
        const { VibenessChat: Chat } = (await import('/client.js' as string)) as typeof import('../../../../../packages/cli/src/client');
        window.states = [];
        const options = { onChange: (state: ChatState) => window.states.push(state) };
        const chat = value ? Chat.connect(value, options) : Chat.resume(options);
        if (chat) window.chat = chat;
        return Boolean(chat);
      }, link);
    const state = () => page.evaluate(() => window.chat.state);
    const texts = async () =>
      (await state()).messages.map((m) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join(''));

    await page.goto(site.origin);
    expect(await open(null)).toBe(false);
    await open(await site.link);
    await expect.poll(async () => (await state()).connection).toBe('online');
    await page.evaluate(() => window.chat.send('Hello from the page'));
    await expect.poll(texts).toEqual(['Hello from the page', expect.stringContaining('Hello from the page')]);
    await expect.poll(async () => (await state()).status).toBe('idle');
    await expect(page.evaluate(() => window.chat.send('/help'))).rejects.toThrow('not available');

    // The chat is still there after a reload, without a new link.
    await page.reload();
    expect(await open(null)).toBe(true);
    await expect.poll(async () => (await texts())[0]).toBe('Hello from the page');
    await page.evaluate(() => window.chat.reset());
    await expect.poll(async () => (await state()).messages).toEqual([]);

    command.kill('SIGINT');
    await expect.poll(async () => (await state()).connection).toBe('ended');
    expect((await state()).error).toContain('Access was ended');
    await page.reload();
    expect(await open(null)).toBe(false);
  } finally {
    command.kill('SIGKILL');
    site.stop();
    world.destroy();
    await relay.stop();
  }
});
