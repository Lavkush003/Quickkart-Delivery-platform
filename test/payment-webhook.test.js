const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const config = require('../src/config');
const { connectDb } = require('../src/config/db');
const User = require('../src/models/user.model');
const Order = require('../src/models/order.model');
const OrderItem = require('../src/models/order-item.model');
const Payment = require('../src/models/payment.model');
const LedgerEntry = require('../src/models/ledger-entry.model');
const WalletTransaction = require('../src/models/wallet-transaction.model');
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

function sendSignedWebhook(payload) {
  const raw = JSON.stringify(payload);
  const sig = crypto.createHmac('sha256', config.gatewayWebhookSecret).update(raw).digest('hex');
  return call('/payments/webhook', {
    method: 'POST',
    headers: { 'x-gateway-signature': sig },
    body: raw,
  });
}

let testCustomer;
let customerHeaders;
let vendorHeaders;
let vendorStoreId;
let product;
let originalStock;
let createdOrderId;

before(async () => {
  await connectDb();
  const phone = `6${String(Date.now()).slice(-9)}`;
  const passwordHash = await bcrypt.hash('password123', 10);
  testCustomer = await User.create({
    name: 'Webhook Test User',
    phone,
    passwordHash,
    role: 'customer',
    walletBalance: 0,
  });

  const [login, vLogin] = await Promise.all([
    call('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone, password: 'password123' }),
    }),
    call('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone: '8000000001', password: 'password123' }),
    }),
  ]);
  assert.equal(login.status, 200);
  assert.equal(vLogin.status, 200);
  customerHeaders = { authorization: `Bearer ${login.body.data.token}` };
  vendorHeaders = { authorization: `Bearer ${vLogin.body.data.token}` };
  vendorStoreId = vLogin.body.data.user.id;

  const list = await call(`/stores/${vendorStoreId}/products?limit=20`);
  product = list.body.data.items.find((p) => p.stock >= 5 && p.price >= 40);
  assert.ok(product, 'expected an in-stock product with price >= 40');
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
  if (createdOrderId) {
    await Payment.deleteMany({ orderId: createdOrderId });
    await LedgerEntry.deleteMany({ orderId: createdOrderId });
    await WalletTransaction.deleteMany({ orderId: createdOrderId });
    await OrderItem.deleteMany({ orderId: createdOrderId });
    await OutboxJob.deleteMany({ orderId: createdOrderId });
    await Order.deleteOne({ _id: createdOrderId });
  }
  if (testCustomer) {
    await User.deleteOne({ _id: testCustomer._id });
  }
  await mongoose.disconnect();
});

test('payment webhook validates amount, handles concurrent retries idempotently, and prevents duplicate credits/cashback', async () => {
  const key = `pay-test-${Date.now()}`;
  let orderRes;
  for (let i = 0; i < 5; i++) {
    orderRes = await call('/orders', {
      method: 'POST',
      headers: { ...customerHeaders, 'idempotency-key': key },
      body: JSON.stringify({
        storeId: vendorStoreId,
        items: [{ productId: product.id, quantity: 1, price: product.price }],
        paymentMethod: 'online',
        deliveryAddress: { line1: 'Webhook street', lat: LAT, lng: LNG },
      }),
    });
    if (orderRes.status === 201) break;
  }
  assert.equal(orderRes.status, 201);
  createdOrderId = orderRes.body.data.id;
  const grandTotal = orderRes.body.data.grandTotal;

  const initRes = await call('/payments/initiate', {
    method: 'POST',
    headers: customerHeaders,
    body: JSON.stringify({ orderId: createdOrderId }),
  });
  assert.equal(initRes.status, 200);
  const gatewayRef = initRes.body.data.gatewayRef;

  // Amount mismatch must be rejected.
  const mismatch = await sendSignedWebhook({
    event: 'payment.success',
    gatewayRef,
    orderId: createdOrderId,
    amount: grandTotal + 50,
  });
  assert.equal(mismatch.status, 400);

  // Fire 8 concurrent retries with the same gatewayRef.
  const concurrent = await Promise.all(
    Array.from({ length: 8 }, () =>
      sendSignedWebhook({
        event: 'payment.success',
        gatewayRef,
        orderId: createdOrderId,
        amount: grandTotal,
      }),
    ),
  );
  assert.ok(concurrent.every((r) => r.status === 200), `expected all 200s: ${JSON.stringify(concurrent)}`);

  // Also test sequential retry with a second gatewayRef and a late payment.failed webhook.
  const secondRef = await sendSignedWebhook({
    event: 'payment.success',
    gatewayRef: `${gatewayRef}_retry`,
    orderId: createdOrderId,
    amount: grandTotal,
  });
  assert.equal(secondRef.status, 200);

  const lateFail = await sendSignedWebhook({
    event: 'payment.failed',
    gatewayRef: `${gatewayRef}_late_fail`,
    orderId: createdOrderId,
    amount: grandTotal,
  });
  assert.equal(lateFail.status, 200);

  const expectedVendorShare = Math.round(grandTotal * 0.9 * 100) / 100;
  const expectedCashback = Math.round(grandTotal * 0.05);

  const [orderDoc, payments, ledgerEntries, walletTxns, userDoc] = await Promise.all([
    Order.findById(createdOrderId).lean(),
    Payment.find({ orderId: createdOrderId }).lean(),
    LedgerEntry.find({ orderId: createdOrderId }).lean(),
    WalletTransaction.find({ orderId: createdOrderId, reason: 'cashback' }).lean(),
    User.findById(testCustomer._id).lean(),
  ]);

  assert.equal(orderDoc.paymentStatus, 'paid');
  assert.equal(orderDoc.cashbackAmount, expectedCashback);
  assert.equal(payments.length, 1);
  assert.equal(ledgerEntries.length, 1);
  assert.equal(ledgerEntries[0].amount, expectedVendorShare);
  assert.equal(walletTxns.length, expectedCashback > 0 ? 1 : 0);
  assert.equal(userDoc.walletBalance, expectedCashback);
});
