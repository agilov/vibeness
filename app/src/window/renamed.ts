/** Until Dec 29, 2026 the names in the storage of the window began in another way. What it remembers goes on under the new ones. */
const [BEFORE, NOW] = ['vibeness-next:', 'vibeness:'];
for (const store of [localStorage, sessionStorage])
  for (const key of Object.keys(store)) {
    if (!key.startsWith(BEFORE)) continue;
    const name = NOW + key.slice(BEFORE.length);
    if (store.getItem(name) === null) store.setItem(name, store.getItem(key)!);
    store.removeItem(key);
  }
