/**
 * API contract tests: the mobile app depends on these response shapes.
 * Your changes must keep these passing.
 *   npm start   (in one terminal, with seeded data)
 *   npm test    (in another)
 */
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

const hasKeys = (obj, keys) => {
  for (const k of keys) assert.ok(k in obj, `missing field "${k}"`);
};

let auth;
let storeId;
let product;

before(async () => {
  const r = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone: '9000000002', password: 'password123' }),
  });
  assert.equal(r.status, 200, 'login failed - is the API running and seeded?');
  auth = { authorization: `Bearer ${r.body.data.token}` };
});

test('GET /stores/nearby', async () => {
  const r = await call(`/stores/nearby?lat=${LAT}&lng=${LNG}`);
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.body.data) && r.body.data.length > 0);
  hasKeys(r.body.data[0], ['id', 'name', 'address', 'distanceKm', 'deliveryFee', 'isOpen', 'rating', 'productCount']);
  const d = r.body.data.map((s) => s.distanceKm);
  assert.deepEqual(d, [...d].sort((a, b) => a - b), 'stores must be nearest first');
  storeId = r.body.data.find((s) => s.isOpen).id;
});

test('GET /stores/nearby without lat/lng -> 400', async () => {
  const r = await call('/stores/nearby');
  assert.equal(r.status, 400);
});

test('GET /home', async () => {
  const r = await call(`/home?lat=${LAT}&lng=${LNG}`);
  assert.equal(r.status, 200);
  hasKeys(r.body.data, ['categories', 'stores', 'trendingProducts']);
  assert.ok(r.body.data.stores.length <= 10);
  assert.ok(r.body.data.stores.every((s) => s.isOpen));
});

test('GET /categories', async () => {
  const r = await call('/categories');
  assert.equal(r.status, 200);
  hasKeys(r.body.data[0], ['id', 'name', 'slug', 'image', 'productCount']);
});

test('GET /stores/:id/products', async () => {
  const r = await call(`/stores/${storeId}/products?page=1&limit=5`);
  assert.equal(r.status, 200);
  hasKeys(r.body.data, ['items', 'page', 'limit', 'total']);
  assert.ok(r.body.data.items.length <= 5);
  hasKeys(r.body.data.items[0], ['id', 'name', 'price', 'mrp', 'image', 'categoryId', 'stock', 'inStock']);
  product = r.body.data.items.find((p) => p.stock >= 2);
});

test('GET /products/:id', async () => {
  const r = await call(`/products/${product.id}`);
  assert.equal(r.status, 200);
  hasKeys(r.body.data, ['id', 'name', 'description', 'price', 'mrp', 'images', 'attributes', 'category', 'store', 'stock', 'inStock']);
  hasKeys(r.body.data.store, ['id', 'name']);
  hasKeys(r.body.data.category, ['id', 'name']);
});

test('POST /orders (cod) and read it back', async () => {
  // Placing an order calls third-party services, which can be unavailable. Retry so this test checks the response shape only.
  let r;
  for (let i = 0; i < 5; i++) {
    r = await call('/orders', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        storeId,
        items: [{ productId: product.id, quantity: 1, price: product.price }],
        paymentMethod: 'cod',
        deliveryAddress: { line1: 'Test address', lat: LAT, lng: LNG },
      }),
    });
    if (r.status === 201) break;
  }
  assert.equal(r.status, 201, JSON.stringify(r.body));
  hasKeys(r.body.data, ['id', 'orderNumber', 'status', 'paymentMethod', 'paymentStatus', 'itemTotal', 'deliveryFee', 'grandTotal', 'store', 'createdAt']);

  const d = await call(`/orders/${r.body.data.id}`, { headers: auth });
  assert.equal(d.status, 200);
  hasKeys(d.body.data, ['id', 'orderNumber', 'items', 'deliveryAddress', 'payments']);
  hasKeys(d.body.data.items[0], ['productId', 'name', 'price', 'quantity', 'lineTotal']);
});

test('GET /orders', async () => {
  const r = await call('/orders?page=1&limit=3', { headers: auth });
  assert.equal(r.status, 200);
  hasKeys(r.body.data, ['items', 'page', 'limit', 'total']);
  assert.ok(r.body.data.items.length <= 3);
  hasKeys(r.body.data.items[0], ['id', 'orderNumber', 'status', 'grandTotal', 'store', 'itemCount', 'firstItemName', 'createdAt']);
  const t = r.body.data.items.map((o) => new Date(o.createdAt).getTime());
  assert.deepEqual(t, [...t].sort((a, b) => b - a), 'orders must be newest first');
});

test('protected routes need a token', async () => {
  const r = await call('/orders');
  assert.equal(r.status, 401);
});
