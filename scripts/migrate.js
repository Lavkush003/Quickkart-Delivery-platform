/**
 * Idempotent database migration script:
 * - Syncs Mongoose schema indexes across all collections.
 * Usage: node scripts/migrate.js
 */
const mongoose = require('mongoose');
const { connectDb } = require('../src/config/db');

require('../src/models/user.model');
require('../src/models/category.model');
require('../src/models/product.model');
require('../src/models/inventory.model');
require('../src/models/order.model');
require('../src/models/order-item.model');
require('../src/models/payment.model');
require('../src/models/ledger-entry.model');
require('../src/models/wallet-transaction.model');
require('../src/models/counter.model');
require('../src/models/idempotency-key.model');
require('../src/models/outbox-job.model');
const { initOrderNumberCounter } = require('../src/modules/orders/orders.service');

async function main() {
  await connectDb();
  const synced = await mongoose.connection.syncIndexes();
  await initOrderNumberCounter();
  console.log('Synced indexes:', synced);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
