import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { drop, repository, startCore, temp, until } from './help.ts';

// Files beside the chat: named in a sentence, changed, and as a PDF.
const SHOTS = process.env.SHOTS;
let folder: string;
let release: string;
beforeAll(async () => {
  folder = temp();
  release = await buildRelease(path.join(folder, 'r'), '1');
}, 60_000);
afterAll(() => drop(folder));

/** Two pages with a few words on each. */
function pdf(): string {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>'];
  for (const [i, words] of ['Hello from the first page', 'And the second'].entries()) {
    const stream = `BT /F1 24 Tf 40 700 Td (${words}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + i * 2} 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let out = '%PDF-1.4\n';
  const starts = objects.map((text, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${text}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  return `${out}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${starts.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

for (const [name, kind] of [['webkit', webkit], ['chromium', chromium]] as const) {
  test(`${name}: files of a sentence open beside the chat, are changed there, and a PDF is read`, async () => {
    const home = path.join(folder, name);
    const running = await startCore({ release, home });
    const project = repository(path.join(home, 'shop'), { 'README.md': 'hello\n', 'src/cart.ts': 'const a = 1;\nconst b = 2;\n', 'win.txt': 'one\r\ntwo\r\n' });
    mkdirSync(path.join(project, 'docs'));
    writeFileSync(path.join(project, 'docs/paper.pdf'), pdf());
    const browser: Browser = await kind.launch();
    const page: Page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
    page.setDefaultTimeout(6_000);
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    const shot = (what: string) => SHOTS && page.screenshot({ path: path.join(SHOTS, `beside-${name}-${what}.png`) });
    try {
      const chat = await running.owner.call<string>('chats.create', { folder: project, title: 'Files' });
      await running.owner.call('chats.send', { chat, text: 'show I looked at cart.ts:2, docs/paper.pdf, win.txt and README.md. Not at gone.ts, e.g. Node.js, or https://example.com/README.md.' });
      await page.goto(`${running.url}/#owner`);
      await page.locator('[data-row]').filter({ hasText: 'Files' }).first().click();
      const answer = page.getByRole('log', { name: 'Messages' }).locator('.dt-markdown').last();
      const link = (words: string) => answer.getByRole('button', { name: words, exact: true });
      await link('cart.ts:2').waitFor();
      expect(await answer.getByRole('button').allInnerTexts()).toEqual(['cart.ts:2', 'docs/paper.pdf', 'win.txt', 'README.md']);
      expect(await answer.innerText()).toContain('README.md. Not at gone.ts, e.g. Node.js, or https://example.com/README.md.');

      // It is changed where it is read, at the line that was named.
      await link('cart.ts:2').click();
      const file = page.getByRole('region', { name: 'src/cart.ts' });
      await file.getByRole('button', { name: 'Change the file' }).click();
      const field = file.getByRole('textbox');
      await page.keyboard.type('// two');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Tab');
      await page.keyboard.type('x();');
      expect(await field.inputValue()).toBe('const a = 1;\n// two\n  x();const b = 2;\n');
      await shot('editor');
      // Letter on letter: the field is as large as what is below it.
      const [typed, below] = await Promise.all([field, file.locator('.files-typed .files-lines')].map((e) => e.boundingBox()));
      expect({ ...typed, height: 0 }).toEqual({ ...below, height: 0 });
      expect(await field.evaluate((e) => e.scrollHeight <= e.clientHeight && e.scrollWidth <= e.clientWidth)).toBe(true);
      // What was typed stays while another file is looked at.
      await link('README.md').click();
      await page.getByRole('region', { name: 'README.md' }).getByText('hello').waitFor();
      await link('cart.ts:2').click();
      expect(await field.inputValue()).toContain('x();');
      await field.press('ControlOrMeta+s');
      await field.waitFor({ state: 'detached' });
      expect(readFileSync(path.join(project, 'src/cart.ts'), 'utf8')).toBe('const a = 1;\n// two\n  x();const b = 2;\n');
      await file.getByText('// two').waitFor();

      // Nobody's work is written over without a word, and the ends of lines stay as they were.
      await link('win.txt').click();
      const other = page.getByRole('region', { name: 'win.txt' });
      await other.getByRole('button', { name: 'Change the file' }).click();
      await page.keyboard.type('zero\n');
      writeFileSync(path.join(project, 'win.txt'), 'agent\r\n');
      await other.getByRole('button', { name: /^Save/ }).click();
      await other.getByRole('alert').getByText('changed on the disk').waitFor();
      expect(readFileSync(path.join(project, 'win.txt'), 'utf8')).toBe('agent\r\n');
      await other.getByRole('button', { name: 'Save over it' }).click();
      await until('it is saved', () => readFileSync(path.join(project, 'win.txt'), 'utf8') === 'zero\r\none\r\ntwo\r\n');

      await link('docs/paper.pdf').click();
      await page.getByRole('group', { name: 'Page 2' }).waitFor();
      await page.locator('.pdf-words').getByText('Hello from the first page').waitFor();
      await page.waitForTimeout(200);
      await shot('pdf');
      const dark = await page.locator('.pdf-page canvas').first().evaluate((c) => {
        const canvas = c as HTMLCanvasElement;
        const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, Math.floor(canvas.height / 4));
        return data.filter((value, i) => i % 4 === 0 && value < 100).length;
      });
      expect(dark).toBeGreaterThan(50);
      expect(problems).toEqual([]);
    } finally {
      await browser.close();
      await running.stop();
    }
  }, 60_000);
}
