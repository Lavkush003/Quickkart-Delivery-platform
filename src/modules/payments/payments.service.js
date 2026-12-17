const crypto = require('crypto');
const { Types } = require('mongoose');
const config = require('../../config');
const User = require('../../models/user.model');
const Order = require('../../models/order.model');
const Payment = require('../../models/payment.model');
const LedgerEntry = require('../../models/ledger-entry.model');
const WalletTransaction = require('../../models/wallet-transaction.model');
const { badRequest, unauthorized, notFound, forbidden } = require('../../utils/http-error');

/**
 * Customer starts an online payment. In production this creates an order at the
 * gateway; here it just returns what the app would pass to the gateway SDK.
 */
async function initiatePayment(customer, { orderId }) {
  if (!orderId || !Types.ObjectId.isValid(orderId)) throw badRequest('valid orderId is required');
  const order = await Order.findById(orderId);
  if (!order) throw notFound('Order not found');
  if (String(order.userId) !== String(customer._id)) throw forbidden();
  if (order.paymentMethod !== 'online') throw badRequest('Order is not an online payment order');
  if (order.paymentStatus === 'paid') throw badRequest('Order is already paid');

  return {
    orderId: String(order._id),
    amount: order.grandTotal,
    gatewayRef: `pay_${order._id}_${Date.now()}`,
  };
}

function verifyWebhookSignature(headers, rawBody) {
  const sig = headers && headers['x-gateway-signature'];
  if (typeof sig !== 'string' || !/^[0-9a-f]{64}$/i.test(sig)) {
    throw unauthorized('Invalid webhook signature');
  }
  const expected = crypto
    .createHmac('sha256', config.gatewayWebhookSecret)
    .update(rawBody || '')
    .digest();
  const actual = Buffer.from(sig, 'hex');
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
    throw unauthorized('Invalid webhook signature');
  }
}

/**
 * Called by the payment gateway when a payment succeeds or fails.
 * Body: { event: 'payment.success' | 'payment.failed', gatewayRef, orderId, amount }
 * The gateway signs the raw body with HMAC-SHA256 using GATEWAY_WEBHOOK_SECRET
 * and sends it in the `x-gateway-signature` header (hex).
 * The gateway retries a webhook until it gets a 2xx response.
 */
async function handleGatewayWebhook(headers, rawBody, body) {
  verifyWebhookSignature(headers, rawBody);

  const { event, gatewayRef, orderId, amount } = body || {};
  if (!event || !gatewayRef || !orderId || !Types.ObjectId.isValid(orderId)) {
    throw badRequest('invalid webhook payload');
  }
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
    throw badRequest('invalid webhook amount');
  }

  const order = await Order.findById(orderId);
  if (!order) throw notFound('Order not found');

  if (event === 'payment.failed') {
    await Payment.create({ orderId: order._id, gatewayRef, amount, status: 'failed', raw: body });
    order.paymentStatus = 'failed';
    await order.save();
    return { received: true };
  }

  if (event !== 'payment.success') return { received: true, ignored: true };

  await Payment.create({ orderId: order._id, gatewayRef, amount, status: 'success', raw: body });

  order.paymentStatus = 'paid';

  // store's share after the platform commission
  const vendorShare = Math.round(amount * (1 - config.vendorCommissionRate) * 100) / 100;
  await LedgerEntry.create({
    vendorId: order.vendorId,
    orderId: order._id,
    type: 'credit',
    amount: vendorShare,
    note: `Online payment ${gatewayRef}`,
  });

  // cashback for paying online
  const cashback = Math.round(order.grandTotal * config.cashbackRate);
  await User.updateOne({ _id: order.userId }, { $inc: { walletBalance: cashback } });
  await WalletTransaction.create({
    userId: order.userId,
    orderId: order._id,
    type: 'credit',
    amount: cashback,
    reason: 'cashback',
  });
  order.cashbackAmount = (order.cashbackAmount || 0) + cashback;
  await order.save();

  return { received: true };
}

module.exports = { initiatePayment, handleGatewayWebhook };
