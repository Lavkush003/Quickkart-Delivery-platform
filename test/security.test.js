const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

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
let vendorHeaders;
let storeId;
let product;
let originalStock;

before(async () => {
  const [login, vLogin] = await Promise.all([
    call('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '9000000002', password: 'password123' }),
    }),
    call('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '8000000001', password: 'password123' }),
    }),
  ]);
  assert.equal(login.status, 200);
  assert.equal(vLogin.status, 200);
  auth = { authorization: `Bearer ${login.body.data.token}` };
  vendorHeaders = { authorization: `Bearer ${vLogin.body.data.token}` };
  storeId = vLogin.body.data.user.id;

  const list = await call(`/stores/${storeId}/products?limit=20`);
  assert.equal(list.status, 200);
  product = list.body.data.items.find((p) => p.stock >= 2 && p.price > 1);
  assert.ok(product, 'expected an in-stock product with price > 1');
  originalStock = product.stock;
});

after(async () => {
  if (product && Number.isInteger(originalStock)) {
    await call(`/vendor/products/${product.id}/stock`, {
      method: 'PUT',
      headers: vendorHeaders,
      body: JSON.stringify({ stock: originalStock }),
    });
  }
});

test('GET /products/:id does not expose vendor secrets or PII', async () => {
  const r = await call(`/products/${product.id}`);
  assert.equal(r.status, 200);
  const store = r.body.data.store;
  assert.equal('passwordHash' in store, false);
  assert.equal('phone' in store, false);
  assert.equal('walletBalance' in store, false);
  assert.equal('fcmToken' in store, false);
  assert.equal('email' in store, false);
});

test('POST /payments/webhook rejects missing or invalid HMAC signature', async () => {
  const payload = JSON.stringify({
    event: 'payment.success',
    gatewayRef: `forged_${Date.now()}`,
    orderId: '6b23a1960da9bac9e49d467f',
    amount: 100,
  });

  const missing = await call('/payments/webhook', { method: 'POST', body: payload });
  assert.equal(missing.status, 401);

  const wrongSig = crypto.createHmac('sha256', 'wrong-secret').update(payload).digest('hex');
  const forged = await call('/payments/webhook', {
    method: 'POST',
    headers: { 'x-gateway-signature': wrongSig },
    body: payload,
  });
  assert.equal(forged.status, 401);
});

test('POST /orders ignores tampered client price and rejects negative price', async () => {
  const bad = await call('/orders', {
    method: 'POST',
    headers: auth,
    body: JSON.stringify({
      storeId,
      items: [{ productId: product.id, quantity: 1, price: -50 }],
      paymentMethod: 'cod',
      deliveryAddress: { line1: 'Test address', lat: LAT, lng: LNG },
    }),
  });
  assert.equal(bad.status, 400);
  assert.equal('stack' in bad.body, false);

  let r;
  for (let i = 0; i < 5; i++) {
    r = await call('/orders', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        storeId,
        items: [{ productId: product.id, quantity: 1, price: 1 }],
        paymentMethod: 'cod',
        deliveryAddress: { line1: 'Test address', lat: LAT, lng: LNG },
      }),
    });
    if (r.status === 201) break;
  }
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.data.itemTotal, product.price);
});

test('error responses do not leak stack traces and invalid IDs / regex queries do not 500', async () => {
  const badStore = await call('/stores/not-an-object-id');
  assert.equal(badStore.status, 404);
  assert.equal('stack' in badStore.body, false);

  const badProduct = await call('/products/not-an-object-id');
  assert.equal(badProduct.status, 404);
  assert.equal('stack' in badProduct.body, false);

  const regexSearch = await call(`/stores/${storeId}/products?q=${encodeURIComponent('((((a+)+)+)+')}`);
  assert.equal(regexSearch.status, 200);
});
