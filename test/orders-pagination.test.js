const { test, before } = require('node:test');
const assert = require('node:assert/strict');

const BASE = process.env.BASE_URL || 'http://localhost:4000';

async function call(path, opts = {}) {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

let heavyHeaders;

before(async () => {
  const login = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone: '9000000001', password: 'password123' }),
  });
  assert.equal(login.status, 200);
  heavyHeaders = { authorization: `Bearer ${login.body.data.token}` };
});

test('GET /orders paginates efficiently for heavy customer (1200+ orders)', async () => {
  const start = performance.now();
  const p1 = await call('/orders?page=1&limit=10', { headers: heavyHeaders });
  const elapsedMs = performance.now() - start;

  assert.equal(p1.status, 200);
  assert.equal(p1.body.data.items.length, 10);
  assert.ok(p1.body.data.total >= 1200);
  assert.ok(p1.body.data.items[0].itemCount > 0);
  assert.ok(p1.body.data.items[0].firstItemName);
  assert.ok(p1.body.data.items[0].store && p1.body.data.items[0].store.name);
  assert.ok(elapsedMs < 3000, `Expected heavy user GET /orders < 3000ms, got ${Math.round(elapsedMs)}ms`);

  const p2 = await call('/orders?page=2&limit=10', { headers: heavyHeaders });
  assert.equal(p2.status, 200);
  assert.equal(p2.body.data.items.length, 10);
  assert.notEqual(p1.body.data.items[0].id, p2.body.data.items[0].id);

  const empty = await call('/orders?page=9999&limit=10', { headers: heavyHeaders });
  assert.equal(empty.status, 200);
  assert.equal(empty.body.data.items.length, 0);
  assert.equal(empty.body.data.total, p1.body.data.total);
});
