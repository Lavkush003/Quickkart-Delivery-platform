const { simulateCall } = require('./simulate');

/** Generates a GST invoice PDF through the invoicing provider. You don't control this service. */
async function generateInvoice(order) {
  await simulateCall({ name: 'invoice', minMs: 800, maxMs: 1300, failureRate: 0.05 });
  return { invoiceNumber: `INV-${order.orderNumber}` };
}

module.exports = { generateInvoice };
