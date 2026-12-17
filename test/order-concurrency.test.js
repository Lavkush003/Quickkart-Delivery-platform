const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { connectDb } = require('../src/config/db');
const User = require('../src/models/user.model');
const Product = require('../src/models/product.model');
const Category = require('../src/models/category.model');
const Order = require('../src/models/order.model');
const OrderItem = require('../src/models/order-item.model');
const WalletTransaction = require('../src/models/wallet-transaction.model');
const Inventory = require('../src/models/inventory.model');
const OutboxJob = require('../src/models/outbox-job.model');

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
let testProduct;
let testCustomer;
let testCustomerHeaders;

before(async () => {
  await connectDb();

  const vLogin = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone: '8000000001', password: 'password123' }),
  });
  assert.equal(vLogin.status, 200);
  vendorHeaders = { authorization: `Bearer ${vLogin.body.data.token}` };
  vendorStoreId = vLogin.body.data.user.id;

  const cat = await Category.findOne({ isActive: true }).select('_id').lean();
  const createdProd = await Product.create({
    vendorId: vendorStoreId,
    categoryId: cat._id,
    name: `Concurrency Iso Item ${Date.now()}`,
    price: 100,
    mrp: 120,
    status: 'active',
  });
  await Inventory.create({ productId: createdProd._id, stock: 30 });
  testProduct = { id: String(createdProd._id), price: createdProd.price };

  const phone = `7${String(Date.now()).slice(-9)}`;
  const passwordHash = await bcrypt.hash('password123', 10);
  testCustomer = await User.create({
    name: 'Concurrency Test User',
    phone,
    passwordHash,
    role: 'customer',
    walletBalance: 1000,
  });

  const cLogin = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone, password: 'password123' }),
  });
  assert.equal(cLogin.status, 200);
  testCustomerHeaders = { authorization: `Bearer ${cLogin.body.data.token}` };
});

after(async () => {
  if (testProduct) {
    await Inventory.deleteOne({ productId: testProduct.id });
    await Product.deleteOne({ _id: testProduct.id });
  }
  if (testCustomer) {
    const orders = await Order.find({ userId: testCustomer._id }).select('_id').lean();
    const orderIds = orders.map((o) => o._id);
    await OrderItem.deleteMany({ orderId: { $in: orderIds } });
    await OutboxJob.deleteMany({ orderId: { $in: orderIds } });
    await WalletTransaction.deleteMany({ userId: testCustomer._id });
    await Order.deleteMany({ _id: { $in: orderIds } });
    await User.deleteOne({ _id: testCustomer._id });
  }
  await mongoose.disconnect();
});

test('prevents negative stock on duplicate productId lines and concurrent orders', async () => {
  const setRes = await call(`/vendor/products/${testProduct.id}/stock`, {
    method: 'PUT',
    headers: vendorHeaders,
    body: JSON.stringify({ stock: 3 }),
  });
  assert.equal(setRes.status, 200);

  // Single order with duplicate productId lines exceeding stock (2 + 2 > 3) must fail atomically.
  const dupLine = await call('/orders', {
    method: 'POST',
    headers: testCustomerHeaders,
    body: JSON.stringify({
      storeId: vendorStoreId,
      items: [
        { productId: testProduct.id, quantity: 2, price: testProduct.price },
        { productId: testProduct.id, quantity: 2, price: testProduct.price },
      ],
      paymentMethod: 'cod',
      deliveryAddress: { line1: 'Test', lat: LAT, lng: LNG },
    }),
  });
  assert.equal(dupLine.status, 400);

  const invBefore = await Inventory.findOne({ productId: testProduct.id }).lean();
  assert.equal(invBefore.stock, 3);

  const ordersBefore = await Order.countDocuments({ userId: testCustomer._id });

  // Fire 12 concurrent orders for quantity 1 when stock is 3.
  const results = await Promise.all(
    Array.from({ length: 12 }, () =>
      call('/orders', {
        method: 'POST',
        headers: testCustomerHeaders,
        body: JSON.stringify({
          storeId: vendorStoreId,
          items: [{ productId: testProduct.id, quantity: 1, price: testProduct.price }],
          paymentMethod: 'cod',
          deliveryAddress: { line1: 'Test', lat: LAT, lng: LNG },
        }),
      }),
    ),
  );

  // Ensure none failed with 500; at most 3 orders committed (remaining rejected with 400 out of stock).
  assert.equal(results.filter((r) => r.status === 500).length, 0);
  const invAfter = await Inventory.findOne({ productId: testProduct.id }).lean();
  const ordersAfter = await Order.countDocuments({ userId: testCustomer._id });
  const committedCount = ordersAfter - ordersBefore;

  assert.ok(invAfter.stock >= 0, `stock became negative: ${invAfter.stock}`);
  assert.ok(committedCount <= 3, `oversold! committed=${committedCount}`);
  assert.equal(3 - invAfter.stock, committedCount);
});

test('concurrent wallet orders never lose deductions and match WalletTransaction ledger', async () => {
  await call(`/vendor/products/${testProduct.id}/stock`, {
    method: 'PUT',
    headers: vendorHeaders,
    body: JSON.stringify({ stock: 30 }),
  });
  await User.updateOne({ _id: testCustomer._id }, { $set: { walletBalance: 500 } });
  await WalletTransaction.deleteMany({ userId: testCustomer._id });

  const results = await Promise.all(
    Array.from({ length: 10 }, () =>
      call('/orders', {
        method: 'POST',
        headers: testCustomerHeaders,
        body: JSON.stringify({
          storeId: vendorStoreId,
          items: [{ productId: testProduct.id, quantity: 1, price: testProduct.price }],
          paymentMethod: 'wallet',
          deliveryAddress: { line1: 'Test', lat: LAT, lng: LNG },
        }),
      }),
    ),
  );

  assert.equal(results.filter((r) => r.status === 500).length, 0);

  const freshUser = await User.findById(testCustomer._id).lean();
  const txns = await WalletTransaction.find({ userId: testCustomer._id }).lean();
  const totalDebited = txns
    .filter((t) => t.type === 'debit')
    .reduce((sum, t) => sum + t.amount, 0);

  assert.ok(freshUser.walletBalance >= 0, `wallet went negative: ${freshUser.walletBalance}`);
  assert.equal(500 - totalDebited, freshUser.walletBalance);
});

test('Idempotency-Key deduplicates retries and rejects mismatched payloads', async () => {
  await call(`/vendor/products/${testProduct.id}/stock`, {
    method: 'PUT',
    headers: vendorHeaders,
    body: JSON.stringify({ stock: 10 }),
  });
  await User.updateOne({ _id: testCustomer._id }, { $set: { walletBalance: 1000 } });
  await WalletTransaction.deleteMany({ userId: testCustomer._id });

  const key = `idem-${Date.now()}`;
  const payload = {
    storeId: vendorStoreId,
    items: [{ productId: testProduct.id, quantity: 1, price: testProduct.price }],
    paymentMethod: 'wallet',
    deliveryAddress: { line1: 'Test', lat: LAT, lng: LNG },
  };

  const first = await call('/orders', {
    method: 'POST',
    headers: { ...testCustomerHeaders, 'idempotency-key': key },
    body: JSON.stringify(payload),
  });
  // Retry with the exact same key (even if first failed with 502 on simulated client, or succeeded with 201)
  const retry = await call('/orders', {
    method: 'POST',
    headers: { ...testCustomerHeaders, 'idempotency-key': key },
    body: JSON.stringify(payload),
  });

  if (first.status === 201) {
    assert.equal(retry.status, 201);
    assert.equal(retry.body.data.id, first.body.data.id);
    assert.equal(retry.body.data.orderNumber, first.body.data.orderNumber);
  } else {
    assert.equal(retry.status, 201);
  }

  const txns = await WalletTransaction.find({ userId: testCustomer._id }).lean();
  assert.equal(txns.length, 1, 'idempotent retry must debit wallet only once');

  const invAfter = await Inventory.findOne({ productId: testProduct.id }).lean();
  assert.equal(invAfter.stock, 9, 'idempotent retry must deduct stock only once');

  const mismatch = await call('/orders', {
    method: 'POST',
    headers: { ...testCustomerHeaders, 'idempotency-key': key },
    body: JSON.stringify({ ...payload, items: [{ productId: testProduct.id, quantity: 2 }] }),
  });
  assert.equal(mismatch.status, 400);
});
