import { expect, test as base, type Locator, type Page } from '@playwright/test';
import {
  createWorld,
  DESKTOP_ROOT,
  startWorldCore,
  type RunningCore,
  type ScenarioName,
  type World,
} from '@vibeness/testkit';
import path from 'node:path';

export { expect };

/** The app as a user sees it. Keep selectors here, not in the specs. */
export class VibenessApp {
  readonly page: Page;
  readonly composer: Locator;
  readonly replies: Locator;
  readonly threads: Locator;
  readonly error: Locator;
  readonly permission: Locator;
  readonly terminal: Locator;

  constructor(page: Page) {
    this.page = page;
    this.composer = page.getByRole('textbox', { name: 'Chat message input' });
    this.replies = page.locator('.dt-msg-assistant');
    this.threads = page.locator('.vn-thread-item');
    this.error = page.getByRole('alert');
    this.permission = page.getByRole('region', { name: 'Permission request' });
    this.terminal = page.getByRole('region', { name: 'Integrated terminal' });
  }

  async open(url: string): Promise<void> {
    await this.page.goto(url);
    await expect(this.page.getByRole('button', { name: 'New chat' })).toBeVisible();
  }

  async newChat(): Promise<void> {
    await this.page.getByRole('button', { name: 'New chat' }).click();
    await expect(this.replies).toHaveCount(0);
  }

  async send(text: string): Promise<void> {
    await this.composer.click();
    await this.composer.fill(text);
    await this.composer.press('Enter');
  }

  thread(title: string): Locator {
    return this.threads.filter({ hasText: title });
  }

  async customize(section: string): Promise<void> {
    await this.page.getByRole('button', { name: 'Customize' }).click();
    await this.page.getByRole('button', { name: section }).click();
  }
}

interface Options {
  /** Set with `test.use({ scenario: 'first-run' })`. */
  scenario: ScenarioName;
}

interface Fixtures {
  world: World;
  core: RunningCore;
  /** Starts another core of the same world, e.g. to test what survives a restart. */
  launch: () => Promise<RunningCore>;
  app: VibenessApp;
}

const BINARY = path.join(DESKTOP_ROOT, 'src-tauri/binaries/vibeness-server');

export const test = base.extend<Options & Fixtures>({
  scenario: ['ready', { option: true }],

  world: async ({ scenario }, use) => {
    const world = createWorld({ scenario });
    await use(world);
    world.destroy();
  },

  launch: async ({ world }, use, testInfo) => {
    const cores: RunningCore[] = [];
    let log = '';
    await use(async () => {
      const core = await startWorldCore(world, {
        binary: process.env.VIBENESS_E2E_BINARY ? BINARY : undefined,
        env: { VIBENESS_UI_DIR: path.join(DESKTOP_ROOT, 'dist/ui') },
        onOutput: (text) => {
          log += text;
        },
      });
      cores.push(core);
      return core;
    });
    await Promise.all(cores.map((core) => core.stop()));
    if (testInfo.status !== testInfo.expectedStatus) {
      await testInfo.attach('core.log', { body: log, contentType: 'text/plain' });
    }
  },

  core: async ({ launch }, use) => {
    await use(await launch());
  },

  app: async ({ page, core }, use) => {
    const crashes: string[] = [];
    page.on('pageerror', (err) => crashes.push(err.stack ?? err.message));
    const app = new VibenessApp(page);
    await app.open(core.url);
    await use(app);
    expect(crashes, 'uncaught errors in the page').toEqual([]);
  },
});
