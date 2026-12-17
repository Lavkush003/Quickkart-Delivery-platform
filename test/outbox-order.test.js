const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { connectDb } = require('../src/config/db');
const Order = require('../src/models/order.model');
const OutboxJob = require('../src/models/outbox-job.model');
const { processOrderPostPlace } = require('../src/jobs/outbox-worker');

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
  await connectDb();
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
  product = list.body.data.items.find((p) => p.stock >= 10);
  assert.ok(product, 'expected an in-stock product');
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
  await mongoose.disconnect();
});

test('POST /orders responds quickly without 502s and outbox populates invoice & rider asynchronously', async () => {
  let lastOrderId = null;
  const times = [];

  for (let i = 0; i < 4; i++) {
    const start = performance.now();
    const r = await call('/orders', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({
        storeId,
        items: [{ productId: product.id, quantity: 1, price: product.price }],
        paymentMethod: 'cod',
        deliveryAddress: { line1: 'Outbox street', lat: LAT, lng: LNG },
      }),
    });
    times.push(performance.now() - start);
    assert.equal(r.status, 201, `first attempt should succeed without 502, got ${r.status}: ${JSON.stringify(r.body)}`);
    lastOrderId = r.body.data.id;
  }

  const avgMs = times.reduce((a, b) => a + b, 0) / times.length;
  assert.ok(avgMs < 3500, `expected avg POST /orders < 3500ms, got ${Math.round(avgMs)}ms`);

  // Poll briefly for background worker to finish invoice + rider assignment (handles simulated retries & parallel test load).
  let details;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    const d = await call(`/orders/${lastOrderId}`, { headers: auth });
    assert.equal(d.status, 200);
    details = d.body.data;
    if (details.invoiceNumber && details.riderName) break;
    await new Promise((r) => setTimeout(r, 500));
  }

  assert.ok(details.invoiceNumber, 'expected outbox worker to populate invoiceNumber');
  assert.ok(details.riderName, 'expected outbox worker to populate riderName');
});

test('outbox worker retries failed steps without re-executing completed steps', async () => {
  const order = await Order.findOne().lean();
  assert.ok(order);

  // Create a synthetic job pointing to a cloned in-memory-like state on a temporary order.
  const tempOrder = await Order.create({
    orderNumber: `QB_UNIT_${Date.now()}`,
    userId: order.userId,
    vendorId: order.vendorId,
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    itemTotal: 100,
    deliveryFee: 0,
    grandTotal: 100,
    deliveryAddress: { line1: 'Unit test', lat: LAT, lng: LNG },
  });
  const job = await OutboxJob.create({
    type: 'order.post_place',
    orderId: tempOrder._id,
    payload: { customerPhone: '9000000002' },
  });

  const counts = { customer: 0, store: 0, invoice: 0, rider: 0 };
  let failInvoiceOnce = true;

  const mockClients = {
    notificationClient: {
      sendOrderPlaced: async () => { counts.customer++; },
      sendStoreNewOrder: async () => { counts.store++; },
    },
    invoiceClient: {
      generateInvoice: async (o) => {
        counts.invoice++;
        if (failInvoiceOnce) {
          failInvoiceOnce = false;
          throw new Error('simulated invoice 502');
        }
        return { invoiceNumber: `INV-${o.orderNumber}` };
      },
    },
    riderClient: {
      assignRider: async () => { counts.rider++; return { riderName: 'Ravi' }; },
    },
  };

  try {
    await assert.rejects(() => processOrderPostPlace(job, mockClients), /simulated invoice 502/);

    const reloadedJob = await OutboxJob.findById(job._id).lean();
    assert.equal(reloadedJob.steps.customerNotified, true);
    assert.equal(reloadedJob.steps.storeNotified, true);
    assert.equal(reloadedJob.steps.invoiceGenerated, false);

    await processOrderPostPlace(reloadedJob, mockClients);

    const doneJob = await OutboxJob.findById(job._id).lean();
    const updatedOrder = await Order.findById(tempOrder._id).lean();
    assert.equal(doneJob.status, 'completed');
    assert.equal(updatedOrder.invoiceNumber, `INV-${tempOrder.orderNumber}`);
    assert.equal(updatedOrder.riderName, 'Ravi');
    assert.deepEqual(counts, { customer: 1, store: 1, invoice: 2, rider: 1 });
  } finally {
    await OutboxJob.deleteOne({ _id: job._id });
    await Order.deleteOne({ _id: tempOrder._id });
  }
});
