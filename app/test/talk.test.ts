/** What can be done with what was said: copying, finding, quoting, running, going back, going on elsewhere. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { languageOf, linesOf as colored, tokensOf } from '../src/window/syntax.ts';
import { asTyped, plain, typedLines, withoutTyped } from '../features/terminal/plain.ts';
import { AGENT, chatOf, drop, linesOf, PLAIN_SHELL, releases, repository, startCore, statusIn, temp, textOf, until } from './help.ts';

const SHOTS = process.env.SHOTS;
const FENCE = '```';
const usual = process.env.SHELL;
let folder: string;
let release: string;
let project: string;
beforeAll(async () => {
  folder = temp();
  process.env.SHELL = PLAIN_SHELL;
  ({ one: release } = await releases(folder));
  project = repository(path.join(folder, 'shop'), { 'src/cart.ts': `// The cart\nexport const total = 1;\n${'const more = 2;\n'.repeat(80)}`, 'README.md': '# A shop\n\nIt sells things.\n' });
}, 30_000);
afterAll(() => {
  process.env.SHELL = usual;
  drop(folder);
});

test('colours of a language, also of a piece that is not finished', () => {
  const kinds = (text: string, language: string) => tokensOf(text, language).filter((t) => t.kind).map((t) => `${t.kind}:${t.text}`);
  expect(kinds('const a = "x"; // no', 'ts')).toEqual(['keyword:const', 'string:"x"', 'comment:// no']);
  expect(kinds('SELECT id FROM t -- all', 'sql')).toEqual(['keyword:SELECT', 'keyword:FROM', 'comment:-- all']);
  expect(kinds('{"a": 1, "b": "c"}', 'json')).toEqual(['name:"a"', 'number:1', 'name:"b"', 'string:"c"']);
  expect(kinds('fn a<\'b>() {}', 'rust')).toContain('keyword:fn');
  expect(languageOf('nonsense')).toBeNull();
  // Whatever it is, nothing of it is lost.
  for (const [text, language] of [['`${a', 'js'], ['"""open', 'python'], ['<a href="', 'html'], ['/* open', 'css'], ['# x\r\n', 'sh'], ['a\n\n/* b\nc */', 'ts']] as const) {
    expect(tokensOf(text, language).map((t) => t.text).join('')).toBe(text);
    expect(colored(text, language).map((l) => l.map((t) => t.text).join('')).join('\n')).toBe(text);
  }
});

test('commands go into a shell as one, and what it says comes back as text', () => {
  expect(asTyped('npm test')).toBe('npm test; exit');
  expect(asTyped('$ npm i\nadded 3 packages\n$ npm test')).toBe('{\rnpm i\rnpm test\r}; exit');
  expect(asTyped('# first\nnpm i')).toBe('npm i; exit');
  expect(asTyped('npm i # all')).toBe('npm i; exit');
  expect(asTyped('git commit -m "Title\n\n# x\nBody"')).toBe('{\rgit commit -m "Title\r\r# x\rBody"\r}; exit');
  expect(asTyped('npm run dev &')).toBe('{\rnpm run dev &\r}; exit');
  expect(plain('\x1b[1m$\x1b[0m npm test; exit\r\n\x1b[32mok\x1b[0m\r\n10%\r50%\r100%\r\nlogout\r\n', 'npm test')).toBe('ok\n100%');
  expect(plain('$ x; exit\r\n', 'x')).toBe('');
  expect(plain('$ cat a; ex \rit\r\nok\r\nfail; exit 1\r\nend\r\n', 'cat a')).toBe('ok\nfail; exit 1\nend');
  const several = 'a; exit 2\nb';
  expect(plain(`$ {\r\n> a; exit 2\r\n> b\r\n> }; exit\r\none\r\n`, several)).toBe('one');
  expect(typedLines('se\x7fcret\r\x1b[Ay\r')).toEqual(['scret', 'y']);
  expect(withoutTyped('Code: 123456\nSure? y\nyes, y is it', ['123456', 'y'])).toBe('Code: [typed by the user]\nSure? [typed by the user]\nyes, y is it');
});

test('a fork, a question beside a chat, the way back and the archive, in the journal', async () => {
  const home = path.join(folder, 'journal');
  const memory = path.join(folder, 'memory.json');
  const running = await startCore({ release, home, agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config', '--memory', memory, '--can', 'resume,fork'] } });
  const { owner, say } = running;
  const { id } = await say('one');
  await say('two', id);
  const [, first] = chatOf(home, id).messages;

  // At the end, the agent knows everything; from the middle, it is told.
  const whole = await owner.call<string>('chats.fork', { chat: id });
  expect((await say('remember', whole)).answer).toBe('one|two|remember');
  const early = await owner.call<string>('chats.fork', { chat: id, message: first!.id });
  expect(chatOf(home, early).messages).toHaveLength(2);
  expect((await say('context', early)).answer).toMatch(/User: one[\s\S]*You: one/);
  expect(textOf(chatOf(home, early))).not.toContain('two');
  expect((await say('remember', id)).answer).toBe('one|two|remember');

  const aside = await owner.call<string>('chats.fork', { chat: id, aside: true });
  expect((await say('context', aside)).answer).toContain('on the side');
  const listed = ((await owner.states())['base.chats'] as Array<{ id: string; aside: string | null }>).find((c) => c.id === aside);
  expect(listed!.aside).toBe(id);
  expect(JSON.stringify((await owner.states())['sidebar.layout'])).not.toContain(aside);
  expect(chatOf(home, id).messages).toHaveLength(6);

  // Back to before “two”, and forth again; with something said since, there is only forward.
  const second = chatOf(home, id).messages[2]!;
  await owner.call('chats.back', { chat: id, message: second.id });
  expect(chatOf(home, id).messages).toHaveLength(2);
  await owner.call('chats.forth', { chat: id });
  expect(chatOf(home, id).messages).toHaveLength(6);
  expect((await say('remember', id)).answer).toBe('one|two|remember|remember');
  await owner.call('chats.back', { chat: id, message: second.id });
  expect((await say('context', id)).answer).not.toContain('two');
  expect(chatOf(home, id).messages.map((m) => m.role)).toEqual(['user', 'agent', 'user', 'agent']);
  await expect(owner.call('chats.forth', { chat: id })).rejects.toThrow('cannot be undone');
  expect(linesOf(home, id).some((l) => l.v === 3)).toBe(true);
  await owner.call('chats.send', { chat: id, text: 'count 200 20' });
  await until('work', () => statusIn(home, id) === 'working');
  await expect(owner.call('chats.back', { chat: id, message: second.id })).rejects.toThrow();
  await expect(owner.call('chats.archive', { chat: id, on: true })).rejects.toThrow('at work');
  await owner.call('chats.stop', { chat: id });
  await until('rest', () => statusIn(home, id) === 'idle');

  await owner.call('chats.archive', { chat: id, on: true });
  expect(chatOf(home, id).isArchived).toBe(true);
  await say('three', id);
  expect(chatOf(home, id).isArchived).toBe(false);

  await owner.call('chats.own', { chat: aside });
  expect(chatOf(home, aside).aside).toBeNull();
  const other = await owner.call<string>('chats.fork', { chat: id, aside: true });
  await owner.call('chats.remove', { chat: id, sure: true });
  expect(((await owner.states())['base.chats'] as Array<{ id: string }>).map((c) => c.id)).not.toContain(other);
  await running.stop();
}, 40_000);

test('the system is told once, and not of what somebody sees; files are for the owner', async () => {
  const bin = path.join(folder, 'bin');
  const said = path.join(folder, 'said.txt');
  mkdirSync(bin);
  for (const name of ['osascript', 'notify-send']) writeFileSync(path.join(bin, name), `#!/bin/sh\nprintf '%s|' "$@" >> '${said}'\necho >> '${said}'\n`, { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${before}`;
  const running = await startCore({ release, home: path.join(folder, 'told') });
  try {
    const { owner } = running;
    const tell = (chat: string, what = 'tell') => owner.call(`vibeness--notify.${what}`, { chat, title: `Title "${chat}"`, kind: 'done' });
    await Promise.all([tell('a'), tell('a'), tell('b')]);
    await tell('b', 'seen');
    await until('it is told', () => existsSync(said));
    await Bun.sleep(700);
    const lines = readFileSync(said, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('--|Title "a"|The answer is done');
    await owner.call('settings.set', { feature: 'vibeness--notify', name: 'done', value: false });
    await owner.call('settings.set', { feature: 'vibeness--notify', name: 'asks', value: true });
    // A window of the application shows it itself, unless it cannot.
    const own = { title: 'Own', text: 'The agent waits for your answer', sound: null };
    expect(await owner.call('vibeness--notify.tell', { chat: 'd', title: 'Own', kind: 'asks', canShow: true })).toEqual(own);
    expect(readFileSync(said, 'utf8')).not.toContain('Own');
    await owner.call('vibeness--notify.instead', own);
    await until('it is told in its place', () => readFileSync(said, 'utf8').includes('--|Own|'));
    writeFileSync(said, `${lines[0]}\n`);
    await tell('c');
    await Bun.sleep(700);
    expect(readFileSync(said, 'utf8').trim().split('\n')).toHaveLength(1);

    const files = (action: string, args: object) => owner.call(`vibeness--files.${action}`, { folder: project, ...args });
    expect(await files('known', { names: ['cart.ts:3', 'src/cart.ts', './README.md', 'gone.ts', '.', '/etc/hosts', 'src'] })).toEqual({
      'cart.ts:3': { path: 'src/cart.ts', line: 3 }, 'src/cart.ts': { path: 'src/cart.ts' }, './README.md': { path: 'README.md' }, 'gone.ts': null, '.': null, '/etc/hosts': { path: '/etc/hosts' }, src: { path: 'src' },
    });
    const { at, kind } = await files('read', { file: 'README.md' });
    expect(kind).toBe('text');
    expect(await files('read', { file: 'README.md', at })).toBeNull();
    await expect(files('read', { file: 'gone.ts' })).rejects.toThrow('not there any more');
    writeFileSync(path.join(project, 'data.bin'), Buffer.from([0, 1, 2]));
    expect((await files('read', { file: 'data.bin' })).kind).toBe('other');
  } finally {
    process.env.PATH = before;
    await running.stop();
  }
}, 20_000);

for (const kind of [chromium, webkit].filter((k) => existsSync(k.executablePath()))) {
  const name = kind.name();
  let browser: Browser;
  let running: Awaited<ReturnType<typeof startCore>>;
  const home = () => path.join(folder, name);
  beforeAll(async () => {
    running = await startCore({ release, home: home(), agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config', '--memory', path.join(folder, `${name}.json`), '--can', 'resume,fork'] } });
    browser = await kind.launch();
  }, 20_000);
  afterAll(async () => {
    await browser.close();
    await running.stop();
  });
  const chat = async (title: string, texts: string[]) => {
    const id = await running.owner.call<string>('chats.create', { folder: project, title });
    for (const text of texts) await running.say(text, id);
    return id;
  };
  const open = async (title: string) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 760 }, ...(name === 'chromium' && { permissions: ['clipboard-read', 'clipboard-write'] }) });
    const page = await context.newPage();
    page.setDefaultTimeout(4_000);
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto(`${running.url}/#owner`);
    await page.getByRole('button', { name: `idle ${title}`, exact: true }).click();
    return { page, context, problems, feed: page.getByRole('log'), field: page.getByRole('textbox', { name: 'Message' }) };
  };
  const shot = async (page: Page, what: string) => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: path.join(SHOTS, `talk-${name}-${what}.png`) });
  };
  const copied = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

  test(`${name}: code, its copy, a preview, and files that are named`, async () => {
    await chat('Say it', [`show Look at \`src/cart.ts:2\`, \`cart.ts\`, \`nothing.ts\` and [the readme](README.md):\\n\\n${FENCE}ts\\nconst a = "x";\\n${FENCE}\\n\\n${FENCE}md\\n# Title\\n\\n- one\\n${FENCE}`]);
    const { page, context, problems, feed } = await open('Say it');
    await feed.locator('.code-keyword').getByText('const').waitFor();
    if (name === 'chromium') {
      await feed.getByRole('button', { name: 'Copy', exact: true }).first().click();
      await feed.getByRole('button', { name: 'Copied' }).waitFor();
      expect(await copied(page)).toBe('const a = "x";');
      await feed.getByRole('button', { name: 'Copy the answer' }).click();
      expect(await copied(page)).toContain(`${FENCE}md\n# Title`);
    }
    await feed.locator('.code-preview h1').getByText('Title').waitFor();
    await feed.getByRole('button', { name: 'Show the source' }).click();
    await feed.locator('.code-block').getByText('# Title').waitFor();
    await feed.getByRole('button', { name: 'cart.ts', exact: true }).waitFor();
    expect(await feed.getByRole('button', { name: 'nothing.ts' }).count()).toBe(0);
    await shot(page, 'code');
    await feed.getByRole('button', { name: 'src/cart.ts:2' }).click();
    const panel = page.getByRole('region', { name: 'src/cart.ts' });
    await panel.locator('[data-line="2"][data-wanted]').getByText('total').waitFor();
    await shot(page, 'file');
    // What changes on the disk changes here, too.
    writeFileSync(path.join(project, 'src/cart.ts'), readFileSync(path.join(project, 'src/cart.ts'), 'utf8').replace('total = 1', 'total = 7'));
    await panel.getByText('7').first().waitFor();
    await feed.getByRole('button', { name: 'the readme' }).click();
    await page.getByRole('region', { name: 'README.md' }).locator('h1').getByText('A shop').waitFor();
    await feed.getByRole('button', { name: 'src/cart.ts:2' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Add to the message' }).click();
    await page.getByRole('button', { name: 'Remove @cart.ts' }).waitFor();
    expect(problems).toEqual([]);
    await context.close();
  }, 40_000);

  test(`${name}: finding, questions, a quote, and how much is shown`, async () => {
    await chat('Long talk', ['show The **needle** is here', ...Array.from({ length: 22 }, (_, i) => `word ${i}`), 'think deep thoughts', 'show another needle']);
    const { page, context, problems, feed, field } = await open('Long talk');
    await feed.getByText('another needle').last().waitFor();
    await page.keyboard.press('ControlOrMeta+f');
    const find = page.getByRole('search', { name: 'Find in this chat' });
    await find.getByRole('textbox').fill('needle');
    await find.getByText('4 of 4').waitFor();
    for (let i = 0; i < 3; i++) await page.keyboard.press('Enter');
    await find.getByText('1 of 4').waitFor();
    await until('the first one in view', () => feed.locator('article').first().evaluate((at) => at.getBoundingClientRect().top > 0));
    await shot(page, 'find');
    await page.keyboard.press('Escape');
    await find.waitFor({ state: 'detached' });

    const questions = page.getByRole('navigation', { name: 'Your messages' });
    await questions.hover();
    await questions.getByRole('button', { name: 'word 5', exact: true }).click();
    await shot(page, 'questions');
    const asked = feed.locator('article').filter({ hasText: /^word 5$/ }).first();
    await until('it is at the top', async () => Math.abs((await asked.boundingBox())!.y - (await feed.boundingBox())!.y) < 60);
    await page.mouse.move(900, 300);

    await page.keyboard.press('Control+o');
    await feed.locator('.feed-thought').getByText('deep thoughts').waitFor();
    await page.keyboard.press('Control+o');
    await feed.locator('.dt-reasoning-body').getByText('deep thoughts').waitFor();
    await page.keyboard.press('Control+o');
    expect(await feed.getByText('deep thoughts', { exact: true }).count()).toBe(0);

    await feed.getByText('another needle').last().evaluate((at) => {
      at.scrollIntoView();
      const range = document.createRange();
      range.selectNodeContents(at);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    });
    await shot(page, 'quote');
    await page.getByRole('button', { name: 'Quote', exact: true }).click();
    await field.getByText('“another needle”').waitFor();
    await field.press('End');
    await page.keyboard.type('blocks');
    await page.keyboard.press('Enter');
    await feed.getByText(/<attached name="“another needle”">/).waitFor();
    expect(problems).toEqual([]);
    await context.close();
  }, 40_000);

  test(`${name}: running a command, a question on the side, back, on elsewhere, and Escape`, async () => {
    const id = await chat('Do it', ['hello', `show Run this:\\n\\n${FENCE}sh\\necho one\\necho $((40 + 2)); exit 3\\n${FENCE}`]);
    const { page, context, problems, feed, field } = await open('Do it');
    await feed.getByRole('button', { name: 'Run in the terminal' }).click();
    await feed.getByText('Failed with exit code 3').waitFor();
    // The agent goes on by itself. What was sent can be read.
    const told = feed.locator('article[data-role=user]').last();
    await told.getByRole('button', { name: '$ echo one' }).click();
    await told.locator('.feed-note-text').getByText(/Exit code: 3\nOutput:\none\n42/).waitFor();
    await until('an answer', () => chatOf(home(), id).messages.length === 6 && statusIn(home(), id) === 'idle');
    expect(textOf(chatOf(home(), id))).toMatch(/Output:\none\n42\s/);
    await shot(page, 'ran');
    // With an exclamation mark, a command of one's own. What is typed into it stays between the two.
    await field.fill('! read -p "Code? " code; echo "got $code"');
    await page.getByText('Runs in the terminal when you send it').waitFor();
    await shot(page, 'command');
    await page.keyboard.press('Enter');
    await until('the question', async () => (await page.locator('.xterm-rows').innerText()).replaceAll('\u00a0', ' ').split('Code? ').length > 2);
    await page.keyboard.type('123456');
    await page.keyboard.press('Enter');
    await until('an answer', () => chatOf(home(), id).messages.length === 8 && statusIn(home(), id) === 'idle');
    const heard = textOf(chatOf(home(), id));
    expect(heard).toContain('Code? [typed by the user]');
    expect(heard).not.toContain('123456');

    await field.fill('count 3000 10');
    await page.keyboard.press('Enter');
    await feed.getByText(/^1 2 3 /).waitFor();
    await field.fill('/btw remember');
    await page.keyboard.press('Enter');
    const beside = page.getByRole('region', { name: 'Side question' });
    await beside.getByText('remember', { exact: true }).waitFor();
    await beside.getByText(/hello\|/).waitFor();
    await shot(page, 'aside');
    expect(await page.getByRole('button', { name: /^\w+ Beside/ }).count()).toBe(0);
    await field.click();
    await page.keyboard.press('Escape');
    await until('it stops', () => statusIn(home(), id) === 'idle');
    expect(await beside.isVisible()).toBe(true);
    await beside.getByRole('button', { name: 'Keep as a chat' }).click();
    await page.locator('.desk-title').getByText('remember').waitFor();

    await page.getByRole('button', { name: 'idle Do it', exact: true }).click();
    const own = feed.locator('article').filter({ hasText: /^count 3000 10/ });
    await own.hover();
    await own.getByRole('button', { name: 'Go back to here and change it' }).click();
    await field.getByText('count 3000 10').waitFor();
    await page.getByRole('status').getByText('2 messages taken back').waitFor();
    await shot(page, 'back');
    await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
    await own.waitFor();
    await field.fill('');

    const answer = feed.locator('article[data-role=agent]').first();
    await answer.hover();
    await answer.getByRole('button', { name: 'Fork from here' }).click();
    await page.locator('.desk-title').getByText('Do it (fork)').waitFor();
    await until('two messages', async () => (await feed.locator('article').count()) === 2);

    await page.getByRole('button', { name: 'idle Do it (fork)', exact: true }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Archive' }).click();
    await page.getByRole('button', { name: /^Archived/ }).click();
    await page.getByRole('button', { name: 'Bring back Do it (fork)' }).click();
    await page.getByRole('button', { name: 'idle Do it (fork)', exact: true }).waitFor();
    await page.keyboard.press('ControlOrMeta+.');
    await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).getByText('Find in this chat').waitFor();
    await shot(page, 'keys');
    await page.keyboard.press('Escape');
    expect(problems).toEqual([]);
    await context.close();
  }, 60_000);

  test(`${name}: comments on lines of a change go to the agent together`, async () => {
    const id = await chat('Change it', [`write ${path.join(project, `new-${name}.ts`)} const a = 1;`]);
    const { page, context, problems, feed, field } = await open('Change it');
    const card = feed.getByRole('region', { name: 'Changes of this answer' });
    await card.getByRole('button', { name: new RegExp(`new-${name}`) }).click();
    await card.getByRole('button', { name: new RegExp(`new-${name}`) }).last().click();
    await card.getByRole('button', { name: 'Comment on line 1' }).click();
    await card.getByRole('textbox', { name: 'Comment on line 1' }).fill('Call it b');
    await page.keyboard.press('Enter');
    await field.getByText(`new-${name}.ts:1`).waitFor();
    await shot(page, 'remark');
    await field.press('End');
    await page.keyboard.type('blocks');
    await page.keyboard.press('Enter');
    await until('the remark', () => /line 1:\n> const a = 1;\n\nCall it b/.test(textOf(chatOf(home(), id))));
    expect(problems).toEqual([]);
    await context.close();
  }, 30_000);
}
