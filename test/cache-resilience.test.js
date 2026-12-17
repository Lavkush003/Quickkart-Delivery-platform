const { test } = require('node:test');
const assert = require('node:assert/strict');
const { cacheAside, getVersion, bumpVersion } = require('../src/utils/cache');

const BASE = process.env.BASE_URL || 'http://localhost:4000';

test('cacheAside caches in Redis, coalesces concurrent misses (stampede protection), and invalidates via version bump', async () => {
  const store = new Map();
  let getCount = 0;
  let setCount = 0;
  let loaderCalls = 0;

  const mockRedis = {
    async get(k) {
      getCount++;
      return store.has(k) ? store.get(k) : null;
    },
    async set(k, v, exFlag, ttl) {
      assert.equal(exFlag, 'EX');
      assert.ok(ttl > 0);
      setCount++;
      store.set(k, v);
    },
    async incr(k) {
      const next = (Number(store.get(k)) || 1) + 1;
      store.set(k, String(next));
      return next;
    },
  };

  const v1 = await getVersion('test-ns', mockRedis);
  const key1 = `test:v${v1}`;

  // 20 concurrent callers on cold cache must trigger loader only once.
  const results = await Promise.all(
    Array.from({ length: 20 }, () =>
      cacheAside(
        key1,
        30,
        async () => {
          loaderCalls++;
          await new Promise((r) => setTimeout(r, 20));
          return { items: [1, 2, 3] };
        },
        mockRedis,
      ),
    ),
  );
  assert.equal(loaderCalls, 1);
  assert.equal(setCount, 1);
  assert.ok(results.every((r) => r.items.length === 3));

  // Subsequent read hits Redis without invoking loader.
  const hit = await cacheAside(
    key1,
    30,
    async () => {
      loaderCalls++;
      return { items: [99] };
    },
    mockRedis,
  );
  assert.equal(loaderCalls, 1);
  assert.deepEqual(hit, { items: [1, 2, 3] });
  assert.ok(getCount >= 21);

  // Version bump moves callers to a fresh key immediately.
  const v2 = await bumpVersion('test-ns', mockRedis);
  assert.ok(v2 > v1);
  const fresh = await cacheAside(
    `test:v${v2}`,
    30,
    async () => {
      loaderCalls++;
      return { items: [4, 5] };
    },
    mockRedis,
  );
  assert.equal(loaderCalls, 2);
  assert.deepEqual(fresh, { items: [4, 5] });
});

test('cacheAside falls back cleanly to loader when Redis throws errors (Redis down)', async () => {
  const brokenRedis = {
    async get() {
      throw new Error('ECONNREFUSED');
    },
    async set() {
      throw new Error('ECONNREFUSED');
    },
    async incr() {
      throw new Error('ECONNREFUSED');
    },
  };

  let loaderCalls = 0;
  const brokenKey = `broken:${Date.now()}`;
  const results = await Promise.all(
    Array.from({ length: 10 }, () =>
      cacheAside(
        brokenKey,
        15,
        async () => {
          loaderCalls++;
          await new Promise((r) => setTimeout(r, 10));
          return { ok: true };
        },
        brokenRedis,
      ),
    ),
  );

  assert.equal(loaderCalls, 1);
  assert.ok(results.every((r) => r.ok === true));

  const nextVer = await bumpVersion('broken-ns', brokenRedis);
  assert.ok(nextVer >= 2);
});

test('GET /home and GET /categories succeed cleanly when Redis service is offline', async () => {
  const [homeRes, catRes] = await Promise.all([
    fetch(`${BASE}/home?lat=12.9716&lng=77.5946`),
    fetch(`${BASE}/categories`),
  ]);
  assert.equal(homeRes.status, 200);
  assert.equal(catRes.status, 200);
});
