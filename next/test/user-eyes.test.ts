import { expect, test } from 'bun:test';
import { chromium } from 'playwright';
import { look } from './user/eyes.ts';

test('the artificial user sees what is on the screen, and in frames, and not what is covered', async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.setContent(`<h1>Shop</h1><button>Buy</button><button aria-label="Search"><svg width="9" height="9"></svg></button><button style="display:none">Hidden</button>
    <div style="position:relative;width:200px;height:40px"><button>Below</button><div style="position:absolute;inset:0;background:white">On top</div></div>
    <input placeholder="Name" value="Ada"><iframe width="300" height="100" srcdoc="<button>Inside</button>"></iframe>`);
  await page.frames()[1]!.getByText('Inside').waitFor();
  const { text, things } = await look(page);
  for (const part of ['# Shop', '[0] button “Buy”', '[1] button only an icon (its tooltip: Search)', 'On top', 'has “Ada”', '“Inside”']) expect(text).toContain(part);
  for (const part of ['Hidden', 'Below']) expect(text).not.toContain(part);
  const inside = things.findIndex((t) => t.label === 'Inside');
  expect(await things[inside]!.frame.locator(`[data-eye="${inside}"]`).innerText()).toBe('Inside');
  await browser.close();
});
