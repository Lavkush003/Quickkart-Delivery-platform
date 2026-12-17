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

async function login(phone) {
  const r = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone, password: 'password123' }),
  });
  assert.equal(r.status, 200, `login failed for ${phone}`);
  return { authorization: `Bearer ${r.body.data.token}` };
}

let customerAHeaders;
let customerBHeaders;
let customerBOrderId;

before(async () => {
  customerAHeaders = await login('9000000002');
  customerBHeaders = await login('9000000003');
  const bOrders = await call('/orders?page=1&limit=1', { headers: customerBHeaders });
  assert.equal(bOrders.status, 200);
  assert.ok(bOrders.body.data.items.length > 0, 'customer B must have at least one seeded order');
  customerBOrderId = bOrders.body.data.items[0].id;
});

test('GET /orders/:orderId allows owner and blocks another customer (IDOR)', async () => {
  const own = await call(`/orders/${customerBOrderId}`, { headers: customerBHeaders });
  assert.equal(own.status, 200);
  assert.equal(own.body.data.id, customerBOrderId);

  const other = await call(`/orders/${customerBOrderId}`, { headers: customerAHeaders });
  assert.equal(other.status, 403);
  assert.equal(other.body.success, false);
});
