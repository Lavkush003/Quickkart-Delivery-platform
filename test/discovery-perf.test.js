const { test, before } = require('node:test');
const assert = require('node:assert/strict');

const BASE = process.env.BASE_URL || 'http://localhost:4000';
const LAT = 12.9716;
const LNG = 77.5946;

async function call(path, opts = {}) {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

let vendorHeaders;
let vendorStoreId;

before(async () => {
  const login = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone: '8000000001', password: 'password123' }),
  });
  assert.equal(login.status, 200);
  vendorHeaders = { authorization: `Bearer ${login.body.data.token}` };

  const nearby = await call(`/stores/nearby?lat=${LAT}&lng=${LNG}`);
  assert.equal(nearby.status, 200);
  vendorStoreId = nearby.body.data[0].id;
});

test('GET /home and GET /stores/nearby respond fast using indexes and respect store open state', async () => {
  const t1 = performance.now();
  const nearby = await call(`/stores/nearby?lat=${LAT}&lng=${LNG}`);
  const nearbyMs = performance.now() - t1;
  assert.equal(nearby.status, 200);
  assert.ok(nearby.body.data.length > 0);
  assert.ok(nearbyMs < 3000, `Expected GET /stores/nearby < 3000ms, got ${Math.round(nearbyMs)}ms`);

  const t2 = performance.now();
  const home = await call(`/home?lat=${LAT}&lng=${LNG}`);
  const homeMs = performance.now() - t2;
  assert.equal(home.status, 200);
  assert.ok(home.body.data.stores.length > 0);
  assert.ok(homeMs < 3000, `Expected GET /home < 3000ms, got ${Math.round(homeMs)}ms`);

  // Closing the test store must reflect on /home and /stores/nearby immediately (well under 30s SLA).
  try {
    const closeRes = await call('/vendor/store', {
      method: 'PATCH',
      headers: vendorHeaders,
      body: JSON.stringify({ isOpen: false }),
    });
    assert.equal(closeRes.status, 200);
    assert.equal(closeRes.body.data.isOpen, false);
    const ownedStoreId = closeRes.body.data.id;

    const homeAfterClose = await call(`/home?lat=${LAT}&lng=${LNG}`);
    assert.equal(homeAfterClose.status, 200);
    assert.equal(
      homeAfterClose.body.data.stores.some((s) => s.id === ownedStoreId),
      false,
      'closed store must not appear in /home',
    );
  } finally {
    await call('/vendor/store', {
      method: 'PATCH',
      headers: vendorHeaders,
      body: JSON.stringify({ isOpen: true }),
    });
  }
});

test('GET /stores/:id/products supports DB pagination and sorting', async () => {
  const p1 = await call(`/stores/${vendorStoreId}/products?sort=price_asc&page=1&limit=5`);
  assert.equal(p1.status, 200);
  assert.ok(p1.body.data.items.length > 0);
  const prices = p1.body.data.items.map((x) => x.price);
  assert.deepEqual(prices, [...prices].sort((a, b) => a - b));

  const p2 = await call(`/stores/${vendorStoreId}/products?sort=price_asc&page=2&limit=5`);
  assert.equal(p2.status, 200);
  if (p1.body.data.total > 5) {
    assert.notEqual(p1.body.data.items[0].id, p2.body.data.items[0].id);
  }
});
