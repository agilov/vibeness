import { expect, test } from 'bun:test';
import { forwardWorldEvents } from './vite-worlds';

test('reconnects after the connection drops and reports the change it missed', async () => {
  let world = { active: 'real', scenario: 'ready' };
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  const write = (text: string) => streams.at(-1)!.enqueue(new TextEncoder().encode(text));
  const gateway = Bun.serve({
    port: 0,
    idleTimeout: 0,
    fetch: (req) =>
      req.url.endsWith('/state')
        ? Response.json(world)
        : new Response(new ReadableStream({ start: (c) => (streams.push(c), c.enqueue(new TextEncoder().encode(': connected\n\n'))) })),
  });
  const events: Array<{ state: typeof world; reload: boolean }> = [];
  const abort = new AbortController();
  const done = forwardWorldEvents(gateway.url.origin, abort.signal, (e) => events.push(e as never), 10);
  const until = async (ok: () => boolean) => {
    for (let i = 0; i < 200 && !ok(); i++) await Bun.sleep(10);
    expect(ok()).toBe(true);
  };

  await until(() => streams.length === 1);
  await Bun.sleep(50);
  expect(events).toEqual([]);

  // The world changes while nobody listens.
  world = { active: 'fake', scenario: 'busy' };
  streams[0].close();
  await until(() => events.length === 1);
  expect(events[0]).toEqual({ state: world, reload: true });

  // And the new connection works.
  const next = { state: { active: 'real', scenario: 'busy' }, reload: true };
  write(`data: ${JSON.stringify(next)}\n\n`);
  await until(() => events.length === 2);
  expect(events[1]).toEqual(next);

  abort.abort();
  await done;
  await gateway.stop(true);
});
