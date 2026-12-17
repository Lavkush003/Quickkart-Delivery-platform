const crypto = require('crypto');
const { Types } = require('mongoose');
const config = require('../../config');
const User = require('../../models/user.model');
const Order = require('../../models/order.model');
const Payment = require('../../models/payment.model');
const LedgerEntry = require('../../models/ledger-entry.model');
const WalletTransaction = require('../../models/wallet-transaction.model');
const { withTransaction } = require('../../utils/transaction');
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
  if (order.status === 'cancelled') throw badRequest('Order is cancelled');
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

  return withTransaction(async (session) => {
    const order = await Order.findById(orderId).session(session);
    if (!order) throw notFound('Order not found');
    if (order.paymentMethod !== 'online') throw badRequest('Order is not an online payment order');

    if (event === 'payment.failed') {
      if (order.paymentStatus === 'paid') {
        return { received: true, duplicate: true };
      }
      await Payment.updateOne(
        { gatewayRef, status: 'failed' },
        { $setOnInsert: { orderId: order._id, gatewayRef, amount, status: 'failed', raw: body } },
        { upsert: true, session },
      );
      await Order.updateOne(
        { _id: order._id, paymentStatus: 'pending' },
        { $set: { paymentStatus: 'failed' } },
        { session },
      );
      return { received: true };
    }

    if (event !== 'payment.success') return { received: true, ignored: true };

    if (Math.round(amount * 100) !== Math.round(order.grandTotal * 100)) {
      throw badRequest('Payment amount mismatch');
    }

    const cashback = Math.round(order.grandTotal * config.cashbackRate);
    const updatedOrder = await Order.findOneAndUpdate(
      { _id: order._id, paymentStatus: { $in: ['pending', 'failed'] } },
      { $set: { paymentStatus: 'paid', cashbackAmount: cashback } },
      { new: true, session },
    );

    if (!updatedOrder) {
      // Order is already paid (e.g. gateway retry or concurrent duplicate webhook).
      return { received: true, duplicate: true };
    }

    await Payment.create(
      [{ orderId: order._id, gatewayRef, amount, status: 'success', raw: body }],
      { session },
    );

    // Store's share after platform commission, derived from authoritative order.grandTotal.
    const vendorShare = Math.round(order.grandTotal * (1 - config.vendorCommissionRate) * 100) / 100;
    await LedgerEntry.create(
      [
        {
          vendorId: order.vendorId,
          orderId: order._id,
          type: 'credit',
          amount: vendorShare,
          note: `Online payment ${gatewayRef}`,
        },
      ],
      { session },
    );

    if (cashback > 0) {
      await User.updateOne(
        { _id: order.userId },
        { $inc: { walletBalance: cashback } },
        { session },
      );
      await WalletTransaction.create(
        [
          {
            userId: order.userId,
            orderId: order._id,
            type: 'credit',
            amount: cashback,
            reason: 'cashback',
          },
        ],
        { session },
      );
    }

    return { received: true };
  });
}

module.exports = { initiatePayment, handleGatewayWebhook };
