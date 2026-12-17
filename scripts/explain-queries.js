/**
 * Reproducible MongoDB query execution plan & Redis stats inspection.
 * Compares unindexed COLLSCAN (via hint({ $natural: 1 })) against current indexed IXSCAN plans.
 * Usage: node scripts/explain-queries.js
 */
const mongoose = require('mongoose');
const { connectDb } = require('../src/config/db');
const { initRedis, getReadyClient, closeRedis } = require('../src/config/redis');
const User = require('../src/models/user.model');
const Category = require('../src/models/category.model');
const Product = require('../src/models/product.model');
const Inventory = require('../src/models/inventory.model');
const Order = require('../src/models/order.model');

function summarizePlan(explainOut) {
  const stats = explainOut.executionStats || {};
  const stage = explainOut.queryPlanner && explainOut.queryPlanner.winningPlan;
  const findIndexName = (node) => {
    if (!node || typeof node !== 'object') return null;
    if (node.indexName) return node.indexName;
    if (node.inputStage) return findIndexName(node.inputStage);
    if (Array.isArray(node.inputStages)) {
      for (const s of node.inputStages) {
        const found = findIndexName(s);
        if (found) return found;
      }
    }
    return null;
  };
  const findStageName = (node) => {
    if (!node || typeof node !== 'object') return 'UNKNOWN';
    if (
      node.stage === 'IXSCAN' ||
      node.stage === 'COLLSCAN' ||
      node.stage === 'COUNT_SCAN' ||
      node.stage === 'EXPRESS_IXSCAN'
    ) {
      return node.stage;
    }
    if (node.inputStage) return findStageName(node.inputStage);
    if (Array.isArray(node.inputStages)) {
      for (const s of node.inputStages) {
        const found = findStageName(s);
        if (found !== 'UNKNOWN') return found;
      }
    }
    return node.stage || 'UNKNOWN';
  };
  return {
    scanStage: findStageName(stage),
    index: findIndexName(stage) || 'NONE (COLLSCAN)',
    nReturned: stats.nReturned,
    keysExamined: stats.totalKeysExamined,
    docsExamined: stats.totalDocsExamined,
    execMs: stats.executionTimeMillis,
  };
}

async function compareQuery(label, buildQuery) {
  const [unindexed, indexed] = await Promise.all([
    buildQuery().hint({ $natural: 1 }).explain('executionStats'),
    buildQuery().explain('executionStats'),
  ]);
  const b = summarizePlan(unindexed);
  const a = summarizePlan(indexed);
  return {
    query: label,
    before_stage: b.scanStage,
    before_docs: b.docsExamined,
    before_ms: b.execMs,
    after_stage: a.scanStage,
    after_index: a.index,
    after_docs: a.docsExamined,
    after_ms: a.execMs,
  };
}

async function main() {
  await connectDb();
  initRedis();
  await new Promise((r) => setTimeout(r, 900));

  const heavyUser = await User.findOne({ phone: '9000000001' }).select('_id').lean();
  const sampleStore = await User.findOne({ role: 'vendor', isActive: true }).select('_id storeLat storeLng').lean();
  const sampleCat = await Category.findOne({ isActive: true }).select('_id').lean();
  const sampleProduct = await Product.findOne({ vendorId: sampleStore._id, status: 'active' }).select('_id').lean();

  const lat = 12.9716;
  const lng = 77.5946;
  const latDelta = 10 / 110;
  const lngDelta = 10 / (110 * Math.cos((lat * Math.PI) / 180));

  const rows = [];
  rows.push(
    await compareQuery('Orders: heavy customer page 1', () =>
      Order.find({ userId: heavyUser._id }).sort({ createdAt: -1 }).limit(10),
    ),
  );
  rows.push(
    await compareQuery('Stores: nearby open bounding box', () =>
      User.find({
        role: 'vendor',
        isActive: true,
        isOpen: true,
        storeLat: { $gte: lat - latDelta, $lte: lat + latDelta },
        storeLng: { $gte: lng - lngDelta, $lte: lng + lngDelta },
      }).select('storeName storeAddress storeLat storeLng storeRadiusKm isOpen rating'),
    ),
  );
  rows.push(
    await compareQuery('Products: store category sorted by price', () =>
      Product.find({ vendorId: sampleStore._id, status: 'active', categoryId: sampleCat._id })
        .sort({ price: 1 })
        .limit(20),
    ),
  );
  rows.push(
    await compareQuery('Inventory: single product stock', () =>
      Inventory.findOne({ productId: sampleProduct._id }),
    ),
  );

  // Aggregation explain for listCategories product counts
  const catAggExplain = await Product.aggregate([
    { $match: { status: 'active' } },
    { $group: { _id: '$categoryId', count: { $sum: 1 } } },
  ]).explain('executionStats');
  const aggStats = catAggExplain.stages
    ? catAggExplain.stages[0].$cursor.executionStats
    : catAggExplain.executionStats;
  const aggPlan = catAggExplain.stages
    ? catAggExplain.stages[0].$cursor.queryPlanner.winningPlan
    : catAggExplain.queryPlanner.winningPlan;
  console.log('\n=== MongoDB explain("executionStats"): COLLSCAN (before) vs Indexed (after) ===');
  console.table(rows);
  console.log('Categories aggregation (active product count):', {
    ...summarizePlan({ executionStats: aggStats, queryPlanner: { winningPlan: aggPlan } }),
  });

  // Redis INFO check
  const redis = getReadyClient();
  if (!redis) {
    console.log('\n=== Redis INFO ===');
    console.log('Redis status: OFFLINE / UNAVAILABLE (API gracefully falls back to MongoDB + single-flight coalescing)');
  } else {
    const info = await redis.info('stats');
    const hits = Number((info.match(/keyspace_hits:(\d+)/) || [])[1] || 0);
    const misses = Number((info.match(/keyspace_misses:(\d+)/) || [])[1] || 0);
    const total = hits + misses;
    console.log('\n=== Redis INFO stats ===');
    console.log({
      keyspace_hits: hits,
      keyspace_misses: misses,
      hit_rate_pct: total > 0 ? Math.round((hits / total) * 10000) / 100 : 0,
    });
  }

  await closeRedis();
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
