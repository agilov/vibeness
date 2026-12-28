import { describe, expect, test } from 'bun:test';
import { cell, derived, through } from '../src/kernel/cell.ts';
import { Loader, type Wanted } from '../src/kernel/loader.ts';
import { point, Points } from '../src/kernel/point.ts';

describe('cells', () => {
  test('a derived value follows only what it read, and tells only of changes', () => {
    const flag = cell(true);
    const a = cell(1);
    const b = cell(10);
    let runs = 0;
    const sum = derived(() => (runs++, flag.get() ? a.get() : b.get()));
    const seen: number[] = [];
    const stop = sum.subscribe(() => seen.push(sum.get()));
    b.set(11);
    expect(runs).toBe(1);
    flag.set(false);
    a.set(2);
    b.set(12);
    expect(seen).toEqual([11, 12]);
    stop();
    b.set(13);
    expect(seen).toEqual([11, 12]);
    expect(sum.get()).toBe(13);
  });

  test('a copy of the code follows the values of another copy', async () => {
    const built = await Bun.build({ entrypoints: [`${import.meta.dir}/../src/kernel/cell.ts`] });
    const copy = (await import(URL.createObjectURL(built.outputs[0]!))) as { derived: typeof derived };
    const a = cell(1);
    const double = copy.derived(() => a.get() * 2);
    let told = 0;
    double.subscribe(() => told++);
    a.set(2);
    expect([double.get(), told]).toEqual([4, 1]);
  });

  test('the same object comes back while nothing has changed', () => {
    const a = cell(1);
    const list = derived(() => [a.get()]);
    expect(list.get()).toBe(list.get());
  });
});

describe('points', () => {
  const Items = point.list<string>('items');
  const View = point.one<string>('view');
  const May = point.decision<string>('may');

  test('the order of loading changes nothing', () => {
    const all = [
      ['b', 'B', 0],
      ['a', 'A', 0],
      ['c', 'C', -1],
    ] as const;
    const results = [
      [0, 1, 2],
      [2, 1, 0],
      [1, 2, 0],
    ].map((order) => {
      const points = new Points();
      for (const i of order) points.add(all[i]![0], Items, all[i]![1], { order: all[i]![2] });
      return points.read(Items).get().map((e) => e.value).join('');
    });
    expect(results).toEqual(['CAB', 'CAB', 'CAB']);
  });

  test('the user decides about order and about who takes the only place', () => {
    const points = new Points();
    points.add('a', Items, 'A');
    points.add('b', Items, 'B');
    points.add('a', View, 'view of a');
    points.add('b', View, 'view of b');
    expect(points.read(View).get()?.value).toBe('view of a');
    points.choices.set({ order: { items: ['b.0'] }, pick: { view: 'b' } });
    expect(points.read(Items).get().map((e) => e.value)).toEqual(['B', 'A']);
    expect(points.read(View).get()?.value).toBe('view of b');
  });

  test('the strictest answer wins, and no answer is a no', async () => {
    const points = new Points();
    const ask = () => points.read(May).get()('x');
    expect((await ask()).verdict).toBe('allow');
    points.add('a', May, () => ({ ask: 'Sure?' }));
    points.add('b', May, () => undefined);
    expect(await ask()).toEqual({ verdict: 'ask', reasons: ['Sure?'] });
    const remove = points.add('c', May, () => ({ deny: 'Busy' }));
    expect(await ask()).toEqual({ verdict: 'deny', reasons: ['Busy'] });
    remove();
    points.add('d', May, () => {
      throw new Error('oops');
    });
    expect(await ask()).toEqual({ verdict: 'deny', reasons: ['d could not say: oops'] });
  });

  test('two copies of a point are one point; two kinds are a mistake', () => {
    const points = new Points();
    points.add('a', point.list<string>('items'), 'A');
    expect(points.read(Items).get()).toHaveLength(1);
    expect(() => points.read(point.map('items'))).toThrow('is a list');
  });
});

describe('the loader', () => {
  const Items = point.list<string>('items');
  const setup = () => {
    const points = new Points();
    const loader = new Loader();
    const feature = (id: string, hash: string, fail = false): [string, Wanted] => [
      id,
      {
        hash,
        start: (scope) => {
          scope.onStop(points.add(id, Items, `${id}@${hash}`));
          if (fail) throw new Error('broken');
        },
      },
    ];
    const items = () => points.read(Items).get().map((e) => e.value);
    return { loader, feature, items };
  };

  test('changes only the difference', async () => {
    const { loader, feature, items } = setup();
    await loader.sync(new Map([feature('a', '1'), feature('b', '1')]));
    await loader.sync(new Map([feature('a', '1'), feature('b', '2'), feature('c', '1')]));
    expect(items()).toEqual(['a@1', 'b@2', 'c@1']);
    await loader.sync(new Map([feature('c', '1')]));
    expect(items()).toEqual(['c@1']);
  });

  test('a broken feature leaves nothing behind and stops nobody', async () => {
    const { loader, feature, items } = setup();
    await loader.sync(new Map([feature('a', '1', true), feature('b', '1')]));
    expect(items()).toEqual(['b@1']);
    expect(loader.status.get()).toEqual({ a: { hash: '1', error: 'broken' }, b: { hash: '1', error: null } });
  });

  test('quick clicks run one after the other', async () => {
    const { loader, feature, items } = setup();
    void loader.sync(new Map([feature('a', '1')]));
    void loader.sync(new Map());
    await loader.sync(new Map([feature('a', '1')]));
    expect(items()).toEqual(['a@1']);
  });
});

test('a value worked out from another stays with it, and begins and ends with whoever looks', () => {
  const inner = cell(0);
  const other = cell('a');
  let looks = 0;
  let lookers = 0;
  const source = through(inner, (on) => {
    looks++;
    lookers++;
    const stop = inner.subscribe(on);
    return () => {
      lookers--;
      stop();
    };
  });
  const sum = derived(() => (source.get() < 3 ? `${source.get()}${other.get()}` : 'enough'));
  const seen: string[] = [];
  const stop = sum.subscribe(() => seen.push(sum.get()));
  for (const n of [1, 2, 3]) inner.set(n);
  other.set('b');
  inner.set(0);
  other.set('c');
  expect(seen).toEqual(['1a', '2a', 'enough', '0b', '0c']);
  // While it did not need the other one, it had left it; this one it has never left.
  expect([looks, lookers]).toEqual([1, 1]);
  stop();
  inner.set(9);
  expect([seen.length, lookers]).toEqual([5, 0]);
});
