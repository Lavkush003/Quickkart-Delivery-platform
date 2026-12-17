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

let auth;
let storeId;
let product;

before(async () => {
  const login = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone: '9000000002', password: 'password123' }),
  });
  assert.equal(login.status, 200);
  auth = { authorization: `Bearer ${login.body.data.token}` };

  const nearby = await call(`/stores/nearby?lat=${LAT}&lng=${LNG}`);
  storeId = nearby.body.data.find((s) => s.isOpen).id;

  const list = await call(`/stores/${storeId}/products?limit=20`);
  product = list.body.data.items.find((p) => p.stock >= 20);
  assert.ok(product, 'expected a product with stock >= 20');
});

test('concurrent POST /orders calls produce strictly unique orderNumbers', async () => {
  const results = await Promise.all(
    Array.from({ length: 10 }, () =>
      call('/orders', {
        method: 'POST',
        headers: auth,
        body: JSON.stringify({
          storeId,
          items: [{ productId: product.id, quantity: 1, price: product.price }],
          paymentMethod: 'cod',
          deliveryAddress: { line1: 'Concurrency test', lat: LAT, lng: LNG },
        }),
      }),
    ),
  );

  // Note: before async queue fix, some calls may still 502 on simulated third-party calls,
  // so verify every created order (201) has a unique orderNumber and none fail with duplicate key (500).
  const created = results.filter((r) => r.status === 201);
  const dup500 = results.filter((r) => r.status === 500);
  assert.equal(dup500.length, 0, `unexpected 500 errors: ${JSON.stringify(dup500)}`);
  assert.ok(created.length > 0, 'at least one order should succeed');

  const numbers = created.map((r) => r.body.data.orderNumber);
  assert.equal(new Set(numbers).size, numbers.length, `duplicate order numbers: ${numbers}`);
});
