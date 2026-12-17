const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { connectDb } = require('../src/config/db');
const User = require('../src/models/user.model');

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

let tempVendor;
let tempVendorHeaders;
let sampleStoreId;

before(async () => {
  await connectDb();
  const nearby = await call(`/stores/nearby?lat=${LAT}&lng=${LNG}`);
  assert.equal(nearby.status, 200);
  sampleStoreId = nearby.body.data[0].id;

  // Create an isolated temporary vendor right at (LAT, LNG) so toggling isOpen never affects other parallel tests.
  const phone = `3${String(Date.now()).slice(-9)}`;
  const passwordHash = await bcrypt.hash('password123', 10);
  tempVendor = await User.create({
    name: 'Temp Perf Vendor',
    phone,
    passwordHash,
    role: 'vendor',
    isActive: true,
    storeName: 'Temp Close Test Mart',
    storeAddress: 'Test Road',
    storeLat: LAT,
    storeLng: LNG,
    storeRadiusKm: 8,
    isOpen: true,
  });

  const login = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone, password: 'password123' }),
  });
  assert.equal(login.status, 200);
  tempVendorHeaders = { authorization: `Bearer ${login.body.data.token}` };
});

after(async () => {
  if (tempVendor) {
    await User.deleteOne({ _id: tempVendor._id });
  }
  await mongoose.disconnect();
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

  // Closing our isolated store must hide it from /home immediately (well under 30s SLA).
  const ownedStoreId = String(tempVendor._id);
  assert.equal(
    home.body.data.stores.some((s) => s.id === ownedStoreId),
    true,
    'open isolated store should appear in /home',
  );

  const closeRes = await call('/vendor/store', {
    method: 'PATCH',
    headers: tempVendorHeaders,
    body: JSON.stringify({ isOpen: false }),
  });
  assert.equal(closeRes.status, 200);
  assert.equal(closeRes.body.data.isOpen, false);

  const homeAfterClose = await call(`/home?lat=${LAT}&lng=${LNG}`);
  assert.equal(homeAfterClose.status, 200);
  assert.equal(
    homeAfterClose.body.data.stores.some((s) => s.id === ownedStoreId),
    false,
    'closed store must not appear in /home',
  );
});

test('GET /stores/:id/products supports DB pagination and sorting', async () => {
  const p1 = await call(`/stores/${sampleStoreId}/products?sort=price_asc&page=1&limit=5`);
  assert.equal(p1.status, 200);
  assert.ok(p1.body.data.items.length > 0);
  const prices = p1.body.data.items.map((x) => x.price);
  assert.deepEqual(prices, [...prices].sort((a, b) => a - b));

  const p2 = await call(`/stores/${sampleStoreId}/products?sort=price_asc&page=2&limit=5`);
  assert.equal(p2.status, 200);
  if (p1.body.data.total > 5) {
    assert.notEqual(p1.body.data.items[0].id, p2.body.data.items[0].id);
  }
});
