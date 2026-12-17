const { simulateCall } = require('./simulate');

/** Sends a push notification + SMS through the messaging provider. You don't control this service. */
async function sendOrderPlaced(order, customer) {
  await simulateCall({ name: 'notification', minMs: 500, maxMs: 900, failureRate: 0.1 });
  console.log(`[notification] order ${order.orderNumber} placed -> ${customer.phone}`);
}

async function sendStoreNewOrder(order) {
  await simulateCall({ name: 'notification', minMs: 300, maxMs: 600, failureRate: 0.1 });
  console.log(`[notification] store ${order.vendorId} new order ${order.orderNumber}`);
}

module.exports = { sendOrderPlaced, sendStoreNewOrder };
