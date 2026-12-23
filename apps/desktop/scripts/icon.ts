/**
 * Draws the icon of the application from the logo of the site:
 *
 *   bun run scripts/icon.ts
 *
 * `icons/icon.png` is what `tauri dev` shows in the Dock and what `bundle.ts` makes the other sizes from.
 */
import { chromium } from '@playwright/test';
import path from 'node:path';

const root = path.resolve(import.meta.dir, '..');
const logo = await Bun.file(path.join(root, '../site/public/logo.svg')).text();
// The drawing without the outer <svg>. Lines a bit bolder than on the site: in the Dock it is small.
const cap = logo.replace(/^<svg[^>]*>|<\/svg>\s*$/g, '').replace('stroke-width="11"', 'stroke-width="15"').replace('stroke-width="7.7"', 'stroke-width="10.5"');

// The grid of macOS: a tile of 824 in a canvas of 1024.
const icon = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<defs>
<linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#2a3644"/><stop offset="1" stop-color="#161d25"/></linearGradient>
<filter id="shadow" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="10" stdDeviation="10" flood-color="#000" flood-opacity=".3"/></filter>
</defs>
<rect x="100" y="100" width="824" height="824" rx="186" fill="url(#tile)" filter="url(#shadow)"/>
<rect x="102" y="102" width="820" height="820" rx="184" fill="none" stroke="#d6ecf7" stroke-opacity=".12" stroke-width="4"/>
<svg x="222" y="208" width="580" height="607" viewBox="140 116 554 580">${cap}</svg>
</svg>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
await page.setContent(`<style>body{margin:0}svg{display:block}</style>${icon}`);
await page.screenshot({ path: path.join(root, 'src-tauri/icons/icon.png'), omitBackground: true });
await browser.close();
