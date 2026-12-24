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
  private readonly pageErrors: string[] = [];
  private reloaded = false;
  readonly composer: Locator;
  readonly replies: Locator;
  readonly threads: Locator;
  readonly error: Locator;
  readonly permission: Locator;
  readonly terminal: Locator;

  constructor(page: Page) {
    this.page = page;
    page.on('pageerror', (err) => this.pageErrors.push(err.stack || err.message));
    this.composer = page.getByRole('textbox', { name: 'Chat message input' });
    this.replies = page.locator('.dt-msg-assistant');
    this.threads = page.locator('.vn-thread-item');
    this.error = page.getByRole('alert');
    this.permission = page.getByRole('region', { name: 'Permission request' });
    this.terminal = page.getByRole('region', { name: 'Integrated terminal' });
  }

  async open(url: string): Promise<void> {
    await this.page.goto(url);
    await expect(this.page.getByRole('button', { name: 'Toggle sidebar' })).toBeVisible();
  }

  async reload(): Promise<void> {
    this.reloaded = true;
    await this.page.reload();
  }

  /** Uncaught errors, without the requests a reload cut off: WebKit reports those late, as errors. */
  get crashes(): string[] {
    return this.pageErrors.filter((err) => !(this.reloaded && err.includes('Load failed')));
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

  async openPanel(name: 'Tasks' | 'Tools' | 'Terminal'): Promise<void> {
    await this.page.getByRole('button', { name: 'Toggle right sidebar' }).click();
    await this.page.getByRole('complementary', { name: 'Right sidebar' })
      .getByRole('button', { name, exact: true }).click();
  }

  async openHarnesses(): Promise<void> {
    await this.newChat();
    await this.page.getByTitle(/^Harness: /).click();
    await this.page.getByRole('menu', { name: 'Select harness' }).getByRole('button').last().click();
  }

  /** The permission mode, at the bottom of the model menu. */
  async chooseMode(name: string): Promise<void> {
    await this.page.getByTitle(/^Model: /).click();
    await this.page.getByRole('button', { name: /^Permission mode/ }).click();
    await this.page.getByRole('menuitemradio', { name: new RegExp(`^${name}`) }).click();
  }

  /** Opens and closes the row of a harness in the settings. */
  harness(name: string): Locator {
    return this.page.getByRole('table', { name: 'Harnesses' }).getByRole('button', { name, exact: true });
  }

  /** One line of the open row, such as "Config folder". */
  harnessSetting(name: string): Locator {
    return this.page.getByRole('table', { name: 'Harnesses' }).getByRole('group', { name });
  }

  async customize(section: string): Promise<void> {
    await this.page.getByRole('button', { name: 'Settings', exact: true }).click();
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
    const app = new VibenessApp(page);
    await app.open(core.url);
    await use(app);
    expect(app.crashes, 'uncaught errors in the page').toEqual([]);
  },
});
