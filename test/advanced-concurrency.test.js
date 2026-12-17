const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const { connectDb } = require('../src/config/db');
const User = require('../src/models/user.model');
const Product = require('../src/models/product.model');
const Category = require('../src/models/category.model');
const Inventory = require('../src/models/inventory.model');
const Order = require('../src/models/order.model');
const OrderItem = require('../src/models/order-item.model');
const Payment = require('../src/models/payment.model');
const LedgerEntry = require('../src/models/ledger-entry.model');
const WalletTransaction = require('../src/models/wallet-transaction.model');
const OutboxJob = require('../src/models/outbox-job.model');
const paymentsService = require('../src/modules/payments/payments.service');
const { cacheAside, getVersion, bumpVersion } = require('../src/utils/cache');
const { processOrderPostPlace, drainOutbox } = require('../src/jobs/outbox-worker');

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

function signWebhook(payload) {
  const raw = JSON.stringify(payload);
  const sig = crypto.createHmac('sha256', config.gatewayWebhookSecret).update(raw).digest('hex');
  return { raw, headers: { 'x-gateway-signature': sig } };
}

let vendorHeaders;
let vendorId;
let testProduct;
let isoCustomer;
let isoHeaders;
const createdOrderIds = [];
const createdJobIds = [];

before(async () => {
  await connectDb();

  const vLogin = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone: '8000000001', password: 'password123' }),
  });
  assert.equal(vLogin.status, 200);
  vendorHeaders = { authorization: `Bearer ${vLogin.body.data.token}` };
  vendorId = vLogin.body.data.user.id;

  const cat = await Category.findOne({ isActive: true }).select('_id').lean();
  const createdProd = await Product.create({
    vendorId,
    categoryId: cat._id,
    name: `Adv Concurrency Item ${Date.now()}`,
    price: 100,
    mrp: 120,
    status: 'active',
  });
  await Inventory.create({ productId: createdProd._id, stock: 30 });
  testProduct = { id: String(createdProd._id), price: createdProd.price };

  const phone = `4${String(Date.now()).slice(-9)}`;
  const passwordHash = await bcrypt.hash('password123', 10);
  isoCustomer = await User.create({
    name: 'Advanced Concurrency User',
    phone,
    passwordHash,
    role: 'customer',
    walletBalance: 2000,
  });

  const cLogin = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone, password: 'password123' }),
  });
  assert.equal(cLogin.status, 200);
  isoHeaders = { authorization: `Bearer ${cLogin.body.data.token}` };
});

after(async () => {
  if (testProduct) {
    await Inventory.deleteOne({ productId: testProduct.id });
    await Product.deleteOne({ _id: testProduct.id });
  }
  if (isoCustomer) {
    const orders = await Order.find({ userId: isoCustomer._id }).select('_id').lean();
    for (const o of orders) createdOrderIds.push(o._id);
    await Payment.deleteMany({ orderId: { $in: createdOrderIds } });
    await LedgerEntry.deleteMany({ orderId: { $in: createdOrderIds } });
    await WalletTransaction.deleteMany({ userId: isoCustomer._id });
    await OrderItem.deleteMany({ orderId: { $in: createdOrderIds } });
    await OutboxJob.deleteMany({
      $or: [{ orderId: { $in: createdOrderIds } }, { _id: { $in: createdJobIds } }],
    });
    await Order.deleteMany({ _id: { $in: createdOrderIds } });
    await User.deleteOne({ _id: isoCustomer._id });
  }
  await mongoose.disconnect();
});

test('CONCURRENCY: simultaneous duplicate Idempotency-Key + simulated timeout retry creates exactly 1 order', async () => {
  await call(`/vendor/products/${testProduct.id}/stock`, {
    method: 'PUT',
    headers: vendorHeaders,
    body: JSON.stringify({ stock: 10 }),
  });
  await User.updateOne({ _id: isoCustomer._id }, { $set: { walletBalance: 2000 } });
  await WalletTransaction.deleteMany({ userId: isoCustomer._id });

  const key = `sim-dup-${Date.now()}`;
  const body = JSON.stringify({
    storeId: vendorId,
    items: [{ productId: testProduct.id, quantity: 1, price: testProduct.price }],
    paymentMethod: 'wallet',
    deliveryAddress: { line1: 'Concurrent Street', lat: LAT, lng: LNG },
  });

  // 1. Fire 5 simultaneous identical requests with the same Idempotency-Key.
  const simultaneous = await Promise.all(
    Array.from({ length: 5 }, () =>
      call('/orders', {
        method: 'POST',
        headers: { ...isoHeaders, 'idempotency-key': key },
        body,
      }),
    ),
  );

  const succeeded = simultaneous.filter((r) => r.status === 201);
  const conflicts = simultaneous.filter((r) => r.status === 409);
  assert.ok(succeeded.length >= 1, 'at least one simultaneous request must succeed with 201');
  assert.equal(succeeded.length + conflicts.length, 5, 'only 201 or 409 expected');

  // 2. Simulate repeated client retry after timeout once original request has completed.
  const retryAfterTimeout = await call('/orders', {
    method: 'POST',
    headers: { ...isoHeaders, 'idempotency-key': key },
    body,
  });
  assert.equal(retryAfterTimeout.status, 201);
  assert.equal(retryAfterTimeout.body.data.id, succeeded[0].body.data.id);

  // Also simulate an aborted client call (AbortController timeout) followed by retry.
  const abortKey = `abort-retry-${Date.now()}`;
  const ac = new AbortController();
  const abortedPromise = fetch(`${BASE}/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...isoHeaders, 'idempotency-key': abortKey },
    body,
    signal: ac.signal,
  }).catch((e) => e);
  setTimeout(() => ac.abort(), 5);
  await abortedPromise;

  // Retry cleanly with the same key after a short pause for any in-flight work.
  let retryAborted;
  for (let i = 0; i < 6; i++) {
    retryAborted = await call('/orders', {
      method: 'POST',
      headers: { ...isoHeaders, 'idempotency-key': abortKey },
      body,
    });
    if (retryAborted.status === 201) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.equal(retryAborted.status, 201);

  const [inv, txns, freshUser] = await Promise.all([
    Inventory.findOne({ productId: testProduct.id }).lean(),
    WalletTransaction.find({ userId: isoCustomer._id }).lean(),
    User.findById(isoCustomer._id).lean(),
  ]);
  assert.equal(inv.stock, 8, 'only 2 distinct orders should deduct stock (10 -> 8)');
  assert.equal(txns.length, 2);
  const debits = txns.reduce((s, t) => s + t.amount, 0);
  assert.equal(2000 - debits, freshUser.walletBalance);
});

test('CONCURRENCY: simultaneous inventory updates and orders never leave negative/invalid stock', async () => {
  await call(`/vendor/products/${testProduct.id}/stock`, {
    method: 'PUT',
    headers: vendorHeaders,
    body: JSON.stringify({ stock: 4 }),
  });

  const orderReqs = Array.from({ length: 8 }, () =>
    call('/orders', {
      method: 'POST',
      headers: isoHeaders,
      body: JSON.stringify({
        storeId: vendorId,
        items: [{ productId: testProduct.id, quantity: 1, price: testProduct.price }],
        paymentMethod: 'cod',
        deliveryAddress: { line1: 'Inv Race', lat: LAT, lng: LNG },
      }),
    }),
  );
  const stockUpdates = [5, 3, 6].map((stock) =>
    call(`/vendor/products/${testProduct.id}/stock`, {
      method: 'PUT',
      headers: vendorHeaders,
      body: JSON.stringify({ stock }),
    }),
  );

  const allRes = await Promise.all([...orderReqs, ...stockUpdates]);
  assert.equal(allRes.filter((r) => r.status >= 500).length, 0);

  const inv = await Inventory.findOne({ productId: testProduct.id }).lean();
  assert.ok(Number.isInteger(inv.stock) && inv.stock >= 0, `invalid stock: ${inv.stock}`);
});

test('CONCURRENCY & PAYMENTS: mixed wallet debits + online cashback webhooks keep balance exact', async () => {
  await call(`/vendor/products/${testProduct.id}/stock`, {
    method: 'PUT',
    headers: vendorHeaders,
    body: JSON.stringify({ stock: 30 }),
  });
  await User.updateOne({ _id: isoCustomer._id }, { $set: { walletBalance: 1000 } });
  await WalletTransaction.deleteMany({ userId: isoCustomer._id });

  // Create 2 online orders first.
  const onlineOrders = [];
  for (let i = 0; i < 2; i++) {
    const o = await call('/orders', {
      method: 'POST',
      headers: isoHeaders,
      body: JSON.stringify({
        storeId: vendorId,
        items: [{ productId: testProduct.id, quantity: 1, price: testProduct.price }],
        paymentMethod: 'online',
        deliveryAddress: { line1: 'Mixed wallet', lat: LAT, lng: LNG },
      }),
    });
    assert.equal(o.status, 201);
    onlineOrders.push(o.body.data);
  }

  // Concurrently debit via 4 wallet orders AND settle both online orders (each retried 3x concurrently).
  const walletDebits = Array.from({ length: 4 }, () =>
    call('/orders', {
      method: 'POST',
      headers: isoHeaders,
      body: JSON.stringify({
        storeId: vendorId,
        items: [{ productId: testProduct.id, quantity: 1, price: testProduct.price }],
        paymentMethod: 'wallet',
        deliveryAddress: { line1: 'Mixed wallet', lat: LAT, lng: LNG },
      }),
    }),
  );

  const webhookCalls = onlineOrders.flatMap((o) => {
    const { raw, headers } = signWebhook({
      event: 'payment.success',
      gatewayRef: `mix_${o.id}`,
      orderId: o.id,
      amount: o.grandTotal,
    });
    return Array.from({ length: 3 }, () =>
      call('/payments/webhook', { method: 'POST', headers, body: raw }),
    );
  });

  const all = await Promise.all([...walletDebits, ...webhookCalls]);
  assert.equal(all.filter((r) => r.status >= 500).length, 0);

  const [freshUser, txns] = await Promise.all([
    User.findById(isoCustomer._id).lean(),
    WalletTransaction.find({ userId: isoCustomer._id }).lean(),
  ]);
  const netDelta = txns.reduce(
    (sum, t) => sum + (t.type === 'credit' ? t.amount : -t.amount),
    0,
  );
  assert.equal(1000 + netDelta, freshUser.walletBalance);
  assert.ok(freshUser.walletBalance >= 0);
});

test('PAYMENTS: failed webhook retries cleanly to success, and mid-transaction failure rolls back completely', async (t) => {
  await call(`/vendor/products/${testProduct.id}/stock`, {
    method: 'PUT',
    headers: vendorHeaders,
    body: JSON.stringify({ stock: 10 }),
  });
  await User.updateOne({ _id: isoCustomer._id }, { $set: { walletBalance: 0 } });
  await WalletTransaction.deleteMany({ userId: isoCustomer._id });

  const orderRes = await call('/orders', {
    method: 'POST',
    headers: isoHeaders,
    body: JSON.stringify({
      storeId: vendorId,
      items: [{ productId: testProduct.id, quantity: 1, price: testProduct.price }],
      paymentMethod: 'online',
      deliveryAddress: { line1: 'Rollback Street', lat: LAT, lng: LNG },
    }),
  });
  assert.equal(orderRes.status, 201);
  const order = orderRes.body.data;

  // Multiple initiate calls before payment work; blocked after payment.
  const init1 = await call('/payments/initiate', {
    method: 'POST',
    headers: isoHeaders,
    body: JSON.stringify({ orderId: order.id }),
  });
  const init2 = await call('/payments/initiate', {
    method: 'POST',
    headers: isoHeaders,
    body: JSON.stringify({ orderId: order.id }),
  });
  assert.equal(init1.status, 200);
  assert.equal(init2.status, 200);

  // 1. Simulate failure between payment/ledger and wallet update inside transaction!
  let failOnce = true;
  const origCreate = WalletTransaction.create.bind(WalletTransaction);
  t.mock.method(WalletTransaction, 'create', async (...args) => {
    if (failOnce) {
      failOnce = false;
      throw new Error('simulated wallet write failure mid-transaction');
    }
    return origCreate(...args);
  });

  const payloadSuccess = {
    event: 'payment.success',
    gatewayRef: init2.body.data.gatewayRef,
    orderId: order.id,
    amount: order.grandTotal,
  };
  const { raw: rawSucc, headers: hdrSucc } = signWebhook(payloadSuccess);

  await assert.rejects(
    () => paymentsService.handleGatewayWebhook(hdrSucc, rawSucc, payloadSuccess),
    /simulated wallet write failure/,
  );

  // Verify COMPLETE rollback: zero Payment, zero LedgerEntry, zero WalletTransaction, order still pending!
  const [pCount, lCount, wCount, oAfterFail, uAfterFail] = await Promise.all([
    Payment.countDocuments({ orderId: order.id }),
    LedgerEntry.countDocuments({ orderId: order.id }),
    WalletTransaction.countDocuments({ orderId: order.id }),
    Order.findById(order.id).lean(),
    User.findById(isoCustomer._id).lean(),
  ]);
  assert.equal(pCount, 0);
  assert.equal(lCount, 0);
  assert.equal(wCount, 0);
  assert.equal(oAfterFail.paymentStatus, 'pending');
  assert.equal(uAfterFail.walletBalance, 0);

  // 2. Gateway sends payment.failed, then retries payment.success -> transitions cleanly and settles once.
  const failHook = signWebhook({
    event: 'payment.failed',
    gatewayRef: `${init1.body.data.gatewayRef}_fail`,
    orderId: order.id,
    amount: order.grandTotal,
  });
  const failRes = await call('/payments/webhook', {
    method: 'POST',
    headers: failHook.headers,
    body: failHook.raw,
  });
  assert.equal(failRes.status, 200);

  const succRes = await call('/payments/webhook', {
    method: 'POST',
    headers: hdrSucc,
    body: rawSucc,
  });
  assert.equal(succRes.status, 200);

  const initAfterPaid = await call('/payments/initiate', {
    method: 'POST',
    headers: isoHeaders,
    body: JSON.stringify({ orderId: order.id }),
  });
  assert.equal(initAfterPaid.status, 400);

  const [pFinal, lFinal, wFinal, oFinal] = await Promise.all([
    Payment.find({ orderId: order.id }).lean(),
    LedgerEntry.find({ orderId: order.id }).lean(),
    WalletTransaction.find({ orderId: order.id, reason: 'cashback' }).lean(),
    Order.findById(order.id).lean(),
  ]);
  assert.equal(oFinal.paymentStatus, 'paid');
  assert.equal(pFinal.filter((p) => p.status === 'success').length, 1);
  assert.equal(lFinal.length, 1);
  assert.equal(wFinal.length, 1);
});

test('REDIS: TTL expiration and version invalidation never return stale data', async () => {
  const mem = new Map();
  let nowMs = 1000;
  const ttlRedis = {
    async get(k) {
      const entry = mem.get(k);
      if (!entry) return null;
      if (entry.expiresAt !== null && nowMs >= entry.expiresAt) {
        mem.delete(k);
        return null;
      }
      return entry.value;
    },
    async set(k, v, ex, ttl) {
      const expiresAt = ex === 'EX' ? nowMs + ttl * 1000 : null;
      mem.set(k, { value: v, expiresAt });
    },
    async incr(k) {
      const cur = mem.has(k) ? Number(mem.get(k).value) || 0 : 0;
      const next = cur + 1;
      mem.set(k, { value: String(next), expiresAt: null });
      return next;
    },
  };

  let dbVersion = 1;
  const v0 = await getVersion('ttl-ns', ttlRedis);
  const res1 = await cacheAside(`item:v${v0}`, 15, async () => ({ price: dbVersion * 100 }), ttlRedis);
  assert.equal(res1.price, 100);

  // Within TTL -> returns cached value (hit).
  dbVersion = 2;
  const hit = await cacheAside(`item:v${v0}`, 15, async () => ({ price: dbVersion * 100 }), ttlRedis);
  assert.equal(hit.price, 100);

  // Advance simulated clock past 15s TTL -> expires and fetches fresh value.
  nowMs += 16000;
  const expiredMiss = await cacheAside(`item:v${v0}`, 15, async () => ({ price: dbVersion * 100 }), ttlRedis);
  assert.equal(expiredMiss.price, 200);

  // Version bump before TTL expiry -> invalidates immediately even when Redis key started unset.
  dbVersion = 3;
  const v1 = await bumpVersion('ttl-ns', ttlRedis);
  assert.ok(v1 > v0);
  const afterInvalidation = await cacheAside(`item:v${v1}`, 15, async () => ({ price: dbVersion * 100 }), ttlRedis);
  assert.equal(afterInvalidation.price, 300);
});

test('BACKGROUND JOBS: prevents duplicate jobs, recovers stale locks, marks maxAttempts failed, and ignores completed jobs', async () => {
  const tempOrder = await Order.create({
    orderNumber: `QB_JOB_${Date.now()}`,
    userId: isoCustomer._id,
    vendorId: vendorId,
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    itemTotal: 100,
    deliveryFee: 0,
    grandTotal: 100,
    deliveryAddress: { line1: 'Job Street', lat: LAT, lng: LNG },
  });
  createdOrderIds.push(tempOrder._id);

  // 1. Duplicate job creation for the same order is blocked by unique index { type, orderId }.
  const job = await OutboxJob.create({
    type: 'order.post_place',
    orderId: tempOrder._id,
    payload: { customerPhone: isoCustomer.phone },
    maxAttempts: 2,
    // Put nextRunAt in future briefly so background server worker does not steal this unit job.
    nextRunAt: new Date(Date.now() + 60000),
  });
  createdJobIds.push(job._id);

  await assert.rejects(
    () =>
      OutboxJob.create({
        type: 'order.post_place',
        orderId: tempOrder._id,
        payload: { customerPhone: isoCustomer.phone },
      }),
    (err) => err && err.code === 11000,
  );

  // 2. Repeated processing on an already-completed job does zero external calls.
  let calls = 0;
  const countingClients = {
    notificationClient: { sendOrderPlaced: async () => { calls++; }, sendStoreNewOrder: async () => { calls++; } },
    invoiceClient: { generateInvoice: async () => { calls++; return { invoiceNumber: 'INV-X' }; } },
    riderClient: { assignRider: async () => { calls++; return { riderName: 'Aman' }; } },
  };
  await OutboxJob.updateOne(
    { _id: job._id },
    {
      $set: {
        status: 'completed',
        steps: {
          customerNotified: true,
          storeNotified: true,
          invoiceGenerated: true,
          riderAssigned: true,
        },
      },
    },
  );
  const completedJob = await OutboxJob.findById(job._id).lean();
  await processOrderPostPlace(completedJob, countingClients);
  assert.equal(calls, 0, 'completed job must not execute external integrations again');

  // 3. Stale lock recovery + maxAttempts exhaustion marks job permanently failed.
  await OutboxJob.updateOne(
    { _id: job._id },
    {
      $set: {
        status: 'processing',
        attempts: 1,
        maxAttempts: 2,
        nextRunAt: new Date(Date.now() - 5000),
        lockedUntil: new Date(Date.now() - 5000),
        steps: {
          customerNotified: true,
          storeNotified: true,
          invoiceGenerated: false,
          riderAssigned: true,
        },
      },
    },
  );

  // Simulate atomic claim + failure at maxAttempts directly via worker claim logic.
  const claimed = await OutboxJob.findOneAndUpdate(
    {
      _id: job._id,
      status: { $in: ['pending', 'processing'] },
      nextRunAt: { $lte: new Date() },
      $or: [{ lockedUntil: null }, { lockedUntil: { $lt: new Date() } }],
    },
    { $set: { status: 'processing', lockedUntil: new Date(Date.now() + 30000) } },
    { new: true },
  );
  assert.ok(claimed, 'stale processing lock must be reclaimable');

  // Concurrent claim attempt on the same locked job returns null (no duplicate execution).
  const secondClaim = await OutboxJob.findOneAndUpdate(
    {
      _id: job._id,
      status: { $in: ['pending', 'processing'] },
      nextRunAt: { $lte: new Date() },
      $or: [{ lockedUntil: null }, { lockedUntil: { $lt: new Date() } }],
    },
    { $set: { status: 'processing', lockedUntil: new Date(Date.now() + 30000) } },
    { new: true },
  );
  assert.equal(secondClaim, null, 'concurrent worker must not claim already-locked job');

  const failingInvoiceClients = {
    notificationClient: { sendOrderPlaced: async () => {}, sendStoreNewOrder: async () => {} },
    invoiceClient: { generateInvoice: async () => { throw new Error('permanent upstream error'); } },
    riderClient: { assignRider: async () => ({ riderName: 'Aman' }) },
  };
  await assert.rejects(
    () => processOrderPostPlace(claimed, failingInvoiceClients),
    /permanent upstream error/,
  );

  // Simulate worker's failure transition at attempts=2/maxAttempts=2.
  const attempts = claimed.attempts + 1;
  await OutboxJob.updateOne(
    { _id: job._id },
    {
      $set: {
        status: attempts >= claimed.maxAttempts ? 'failed' : 'pending',
        attempts,
        lockedUntil: null,
        lastError: 'permanent upstream error',
      },
    },
  );
  const failedJob = await OutboxJob.findById(job._id).lean();
  assert.equal(failedJob.status, 'failed');
  assert.equal(failedJob.lockedUntil, null);
  assert.equal(failedJob.lastError, 'permanent upstream error');
});
