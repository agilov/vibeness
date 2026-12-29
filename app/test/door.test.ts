import { expect, test } from 'bun:test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Door } from '../src/program/door.ts';
import { freePort } from './help.ts';

const BIG = 'x'.repeat(300_000);

/** Clients on Node, as agents are: a client and a server in one process would hide each other's timing. */
const CLIENT = `
  const [url, count, close] = process.argv.slice(1); let failed = 0;
  await Promise.all(Array.from({ length: 8 }, async (_, w) => {
    for (let i = 0; i < Number(count); i++) {
      const text = w + ':' + i + ':' + 'y'.repeat(i % 3 ? 10 : 100000);
      try {
        const r = await fetch(url, { method: 'POST', body: text, headers: close === 'close' ? { 'x-close': '1' } : {}, signal: AbortSignal.timeout(3000) });
        if ((await r.text()) !== text.length + '${'x'}'.repeat(1) + 'z'.repeat(300000)) failed++;
      } catch (e) { failed++; console.error(w, i, e.name, e.cause?.code); }
    }
  }));
  console.log(failed);`;

for (const close of ['close', 'keep'])
  test(`nothing is lost on the way through the door (${close})`, async () => {
    const server = http.createServer(async (req, res) => {
      let length = 0;
      for await (const chunk of req) length += (chunk as Buffer).length;
      if (req.headers['x-close']) res.setHeader('connection', 'close');
      res.end(`${length}x${'z'.repeat(BIG.length)}`);
    });
    server.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const { port } = server.address() as AddressInfo;
    const door = new Door();
    const outside = await freePort();
    await door.listen(outside);
    const child = Bun.spawn(['node', '--input-type=module', '-e', CLIENT, `http://127.0.0.1:${outside}`, '60', close], { stdout: 'pipe', stderr: 'pipe', cwd: path.dirname(import.meta.dir) });
    // The first ones have to wait.
    await Bun.sleep(150);
    door.open(port);
    for (let i = 0; i < 10; i++) {
      await Bun.sleep(15);
      await door.shut();
      await Bun.sleep(5);
      door.open(port);
    }
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    door.close();
    server.close();
    expect([out.trim(), err.trim()]).toEqual(['0', '']);
  }, 20_000);
