/** Takes the pictures that others show of the site: `bun run --cwd apps/site picture`. The film is `demo.ts`. */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const PUBLIC = path.join(import.meta.dir, '../public');
const browser = await chromium.launch();
const url = (type: string, bytes: Buffer) => `data:${type};base64,${bytes.toString('base64')}`;
/** What other sites show for a link to this one, and what a phone shows for it on its first screen. */
const card = async (width: number, height: number, html: string, file: string) => {
  const at = await browser.newPage({ viewport: { width, height } });
  await at.setContent(`<style>@font-face { font-family: Saira; font-weight: 100 900; src: url(${url('font/woff2', readFileSync(path.join(PUBLIC, 'saira.woff2')))}); }
    body { margin: 0; width: ${width}px; height: ${height}px; display: flex; align-items: center; justify-content: center; gap: 60px; background: linear-gradient(#fff8ec, #f3e1c7); font-family: Saira; }
    h1 { margin: 0; color: #3b0b13; font-size: 72px; font-weight: 650; line-height: 1; letter-spacing: -.025em; } s { color: #6d4038; white-space: nowrap; text-decoration: line-through #b82432 .07em; } em { display: block; color: #b82432; font-style: normal; } p { margin: 28px 0 0; color: #6d4038; font-size: 30px; } div { width: 700px; }</style>${html}`);
  await at.waitForTimeout(200);
  await at.screenshot({ path: path.join(PUBLIC, file) });
};
const logo = url('image/svg+xml', readFileSync(path.join(PUBLIC, 'logo.svg')));
await card(1200, 630, `<div><h1><s>Yet Another Harness</s> <em>Freedom</em></h1><p>One app for all the coding agents you already use. And it can vibecode itself.</p></div><img width="330" src="${logo}">`, 'og.png');
await card(180, 180, `<img width="128" src="${logo}">`, 'apple-touch-icon.png');
await browser.close();
