/**
 * Pictures of the app in a given state, in a fake world and a browser of its own: nothing of a running
 * `bun run dev` is touched, and the code on disk is what you see.
 *
 *   bun run shot                                      list screens and scenarios
 *   bun run shot --screen tasks                       every step of a screen from tests/e2e/screens.ts
 *   bun run shot --scenario mixed --click "Discount code field"
 *   options: --theme claude|codex|antigravity|vibeness  --light  --size 1280x720  --out <folder>
 */
import { chromium } from '@playwright/test';
import { createWorld, DESKTOP_ROOT, isScenarioName, SCENARIOS, startWorldCore, type ScenarioName } from '@vibeness/testkit';
import { THEMES } from '@vibeness/ui/theme';
import { $ } from 'bun';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { VibenessApp } from '../tests/e2e/fixtures.ts';
import { WALKS } from '../tests/e2e/screens.ts';

const { values } = parseArgs({
  options: {
    screen: { type: 'string' },
    scenario: { type: 'string' },
    click: { type: 'string', multiple: true, default: [] },
    theme: { type: 'string' },
    light: { type: 'boolean', default: false },
    size: { type: 'string', default: '1280x720' },
    out: { type: 'string' },
  },
});

const walk = values.screen ? WALKS[values.screen] : undefined;
const scenario = walk?.scenario ?? values.scenario;
if (!scenario || !isScenarioName(scenario)) {
  console.log(`Screens: ${Object.keys(WALKS).join(', ')}\nScenarios: ${Object.keys(SCENARIOS).join(', ')}`);
  process.exit(values.screen || values.scenario ? 1 : 0);
}

if (values.theme && !THEMES.some((t) => t.id === values.theme)) {
  console.error(`Themes: ${THEMES.map((t) => t.id).join(', ')}`);
  process.exit(1);
}

const [width, height] = values.size.split('x').map(Number);
const out = path.resolve(values.out ?? mkdtempSync(path.join(tmpdir(), 'vibeness-shots-')));
mkdirSync(out, { recursive: true });
const ui = mkdtempSync(path.join(tmpdir(), 'vibeness-ui-'));
const world = createWorld({ scenario: scenario as ScenarioName });
const browser = await chromium.launch();
let failed = false;
const core = await $`bun x vite build --outDir ${ui} --emptyOutDir --logLevel error`
  .cwd(DESKTOP_ROOT)
  .quiet()
  .then(() => startWorldCore(world, { env: { VIBENESS_UI_DIR: ui } }));
try {
  const page = await browser.newPage({ viewport: { width, height }, colorScheme: values.light ? 'light' : 'dark' });
  const look = JSON.stringify({ mode: values.light ? 'light' : 'dark', theme: values.theme });
  await page.addInitScript((saved) => localStorage.setItem('vibeness:appearance:v3', saved), look);
  const app = new VibenessApp(page);
  let count = 0;
  const shoot = async (name: string) => {
    await page.waitForTimeout(250); // Fades and fonts.
    const file = path.join(out, `${String(++count).padStart(2, '0')}-${name.replace(/[^\p{L}\p{N}]+/gu, '-')}.png`);
    await page.screenshot({ path: file });
    console.log(file);
  };
  try {
    await page.goto(core.url);
    if (walk) await walk.walk({ app, core, world }, shoot);
    else {
      for (const text of values.click) await page.getByText(text).first().click({ timeout: 8_000 });
      await shoot(scenario);
    }
  } catch (err) {
    failed = true;
    console.error(err instanceof Error ? err.message : err);
    await shoot('failed-here');
  }
  for (const crash of app.crashes) console.error(`Error in the page: ${crash}`);
} finally {
  await browser.close();
  await core.stop();
  world.destroy();
  rmSync(ui, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
