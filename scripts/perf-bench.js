/**
 * Reproducible performance & DB-query-count benchmark for QuickBasket API.
 * Measures:
 *  - Warm-up + repeated sequential runs (avg, p50, p95, p99, max, errors)
 *  - Concurrent throughput (RPS, p50, p95, p99, errors)
 *  - Exact MongoDB command counts per endpoint (via MongoClient command monitoring)
 *  - Process memory/CPU usage & Redis INFO stats (when Redis is online)
 *
 * Usage:
 *   node scripts/perf-bench.js
 *   node scripts/perf-bench.js --base http://localhost:4001 --runs 10 --burst 30 --skip-query-count
 */
const http = require('http');
const mongoose = require('mongoose');
const config = require('../src/config');
const app = require('../src/app');
const { initRedis, getReadyClient, closeRedis } = require('../src/config/redis');

const args = process.argv.slice(2);
const getArg = (name, def) => {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : def;
};
const hasFlag = (name) => args.includes(`--${name}`);

const BASE = getArg('base', process.env.BASE_URL || 'http://localhost:4000');
const RUNS = Number(getArg('runs', 20));
const WARMUP = Number(getArg('warmup', 3));
const CONCURRENCY = Number(getArg('concurrency', 20));
const CONCURRENT_TOTAL = Number(getArg('burst', 50));
const SKIP_QUERY_COUNT = hasFlag('skip-query-count');
const WITH_ORDERS = hasFlag('with-orders');
const LAT = 12.9716;
const LNG = 77.5946;

async function call(baseUrl, path, opts = {}) {
  const res = await fetch(baseUrl + path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${body.message || ''}`);
  return body.data;
}

async function login(baseUrl, phone) {
  const d = await call(baseUrl, '/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone, password: 'password123' }),
  });
  return { authorization: `Bearer ${d.token}` };
}

function summarize(times, errors = 0, wallMs = null) {
  const s = [...times].sort((a, b) => a - b);
  const q = (p) => (s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0);
  const avg = s.length ? s.reduce((a, b) => a + b, 0) / s.length : 0;
  const rps = wallMs && wallMs > 0 ? Math.round(((times.length / wallMs) * 1000) * 10) / 10 : null;
  return {
    n: times.length,
    err: errors,
    avg: Math.round(avg),
    p50: Math.round(q(0.5)),
    p95: Math.round(q(0.95)),
    p99: Math.round(q(0.99)),
    max: Math.round(s[s.length - 1] || 0),
    ...(rps !== null ? { rps } : {}),
  };
}

async function measureSeq(name, fn, runs = RUNS, warmup = WARMUP) {
  for (let i = 0; i < warmup; i++) {
    await fn().catch(() => {});
  }
  const times = [];
  let errors = 0;
  const startWall = performance.now();
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    try {
      await fn();
      times.push(performance.now() - t);
    } catch {
      errors++;
      times.push(performance.now() - t);
    }
  }
  const wallMs = performance.now() - startWall;
  return { api: name, ...summarize(times, errors, wallMs) };
}

async function measureConcurrent(name, fn, total = CONCURRENT_TOTAL, concurrency = CONCURRENCY) {
  const times = [];
  let errors = 0;
  let nextIdx = 0;
  const startWall = performance.now();

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= total) break;
      const t = performance.now();
      try {
        await fn();
      } catch {
        errors++;
      } finally {
        times.push(performance.now() - t);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
  const wallMs = performance.now() - startWall;
  return { workload: name, wallMs: Math.round(wallMs), ...summarize(times, errors, wallMs) };
}

async function measureQueryCounts(endpoints) {
  await mongoose.connect(config.mongoUri, { monitorCommands: true });
  const client = mongoose.connection.getClient();
  let cmdCount = 0;
  const countedCmds = new Set([
    'find',
    'aggregate',
    'count',
    'countDocuments',
    'findAndModify',
    'insert',
    'update',
    'delete',
  ]);
  const onCmd = (ev) => {
    if (countedCmds.has(ev.commandName)) cmdCount++;
  };
  client.on('commandStarted', onCmd);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const localBase = `http://127.0.0.1:${port}`;

  try {
    const heavy = await login(localBase, '9000000001');
    const results = [];
    for (const ep of endpoints(localBase, heavy)) {
      cmdCount = 0;
      const cpuStart = process.cpuUsage();
      const t = performance.now();
      await ep.fn();
      const ms = Math.round(performance.now() - t);
      const cpu = process.cpuUsage(cpuStart);
      results.push({
        api: ep.name,
        dbQueries: cmdCount,
        ms,
        cpuMs: Math.round((cpu.user + cpu.system) / 1000),
      });
    }
    return results;
  } finally {
    client.off('commandStarted', onCmd);
    await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
  }
}

async function main() {
  console.log(`Target: ${BASE} | warmup=${WARMUP}, runs=${RUNS}, concurrency=${CONCURRENCY}, burst=${CONCURRENT_TOTAL}`);

  const heavy = await login(BASE, '9000000001');
  const nearby = await call(BASE, `/stores/nearby?lat=${LAT}&lng=${LNG}`);
  if (!nearby.length) throw new Error('No nearby stores found');
  const storeId = nearby[0].id;
  const list = await call(BASE, `/stores/${storeId}/products?limit=20`);
  const productId = list.items[0].id;
  const categoryId = list.items[0].categoryId;
  const history = await call(BASE, '/orders?page=1&limit=10', { headers: heavy });
  const orderId = history.items[0].id;

  const makeEndpoints = (baseUrl, heavyHeaders) => [
    { name: 'GET /stores/nearby', fn: () => call(baseUrl, `/stores/nearby?lat=${LAT}&lng=${LNG}`) },
    { name: 'GET /home', fn: () => call(baseUrl, `/home?lat=${LAT}&lng=${LNG}`) },
    { name: 'GET /categories', fn: () => call(baseUrl, '/categories') },
    {
      name: 'GET /stores/:id/products',
      fn: () => call(baseUrl, `/stores/${storeId}/products?categoryId=${categoryId}&page=1&limit=20`),
    },
    { name: 'GET /products/:id', fn: () => call(baseUrl, `/products/${productId}`) },
    {
      name: 'GET /orders (heavy user)',
      fn: () => call(baseUrl, '/orders?page=1&limit=10', { headers: heavyHeaders }),
    },
    { name: 'GET /orders/:id', fn: () => call(baseUrl, `/orders/${orderId}`, { headers: heavyHeaders }) },
  ];

  // Trial 1
  const trial1 = [];
  for (const ep of makeEndpoints(BASE, heavy)) {
    trial1.push(await measureSeq(ep.name, ep.fn));
  }
  console.log(`\n=== Sequential Latency Trial 1 (warmup=${WARMUP}, runs=${RUNS}, ms) ===`);
  console.table(trial1);

  // Trial 2 consistency check on key hot paths
  const trial2 = [];
  for (const ep of makeEndpoints(BASE, heavy).filter((e) =>
    ['GET /stores/nearby', 'GET /home', 'GET /orders (heavy user)'].includes(e.name),
  )) {
    trial2.push(await measureSeq(ep.name, ep.fn, Math.min(RUNS, 10), 1));
  }
  console.log('\n=== Consistency Check Trial 2 (ms) ===');
  console.table(trial2);

  // Concurrent throughput
  const burstRows = [];
  burstRows.push(
    await measureConcurrent('GET /home', () => call(BASE, `/home?lat=${LAT}&lng=${LNG}`)),
  );
  burstRows.push(
    await measureConcurrent('GET /stores/nearby', () =>
      call(BASE, `/stores/nearby?lat=${LAT}&lng=${LNG}`),
    ),
  );
  burstRows.push(
    await measureConcurrent('GET /orders (heavy user)', () =>
      call(BASE, '/orders?page=1&limit=10', { headers: heavy }),
    ),
  );
  console.log(`\n=== Concurrent Throughput (total=${CONCURRENT_TOTAL}, concurrency=${CONCURRENCY}) ===`);
  console.table(burstRows);

  if (WITH_ORDERS) {
    const bcrypt = require('bcryptjs');
    const User = require('../src/models/user.model');
    const Order = require('../src/models/order.model');
    const OrderItem = require('../src/models/order-item.model');
    const OutboxJob = require('../src/models/outbox-job.model');
    const Inventory = require('../src/models/inventory.model');
    await mongoose.connect(config.mongoUri);
    const phone = `5${String(Date.now()).slice(-9)}`;
    const passwordHash = await bcrypt.hash('password123', 10);
    const tempUser = await User.create({ name: 'Bench Temp', phone, passwordHash, role: 'customer' });
    const openStore = nearby.find((s) => s.isOpen);
    const storeProds = await call(BASE, `/stores/${openStore.id}/products?limit=20`);
    const prod = storeProds.items.find((p) => p.stock >= 15);
    const origStock = prod.stock;
    const tempHeaders = await login(BASE, phone);
    try {
      const orderRow = await measureSeq(
        'POST /orders (cod)',
        () =>
          call(BASE, '/orders', {
            method: 'POST',
            headers: tempHeaders,
            body: JSON.stringify({
              storeId: openStore.id,
              items: [{ productId: prod.id, quantity: 1, price: prod.price }],
              paymentMethod: 'cod',
              deliveryAddress: { line1: 'Bench address', lat: LAT, lng: LNG },
            }),
          }),
        5,
        1,
      );
      console.log('\n=== Order Creation Latency (non-destructive COD, cleaned up after) ===');
      console.table([orderRow]);
    } finally {
      const createdOrders = await Order.find({ userId: tempUser._id }).select('_id').lean();
      const ids = createdOrders.map((o) => o._id);
      await OrderItem.deleteMany({ orderId: { $in: ids } });
      await OutboxJob.deleteMany({ orderId: { $in: ids } });
      await Order.deleteMany({ _id: { $in: ids } });
      await Inventory.updateOne({ productId: prod.id }, { $set: { stock: origStock } });
      await User.deleteOne({ _id: tempUser._id });
      await mongoose.disconnect();
    }
  }

  if (!SKIP_QUERY_COUNT) {
    const qCounts = await measureQueryCounts(makeEndpoints);
    console.log('\n=== MongoDB Query Counts & CPU per Single Request ===');
    console.table(qCounts);
  }

  initRedis();
  await new Promise((r) => setTimeout(r, 900));
  const redis = getReadyClient();
  console.log('\n=== Resource & Cache Status ===');
  const mem = process.memoryUsage();
  console.log('Benchmark client memory (MB):', {
    rss: Math.round(mem.rss / 1024 / 1024),
    heapUsed: Math.round(mem.heapUsed / 1024 / 1024),
  });
  if (!redis) {
    console.log('Redis: OFFLINE (benchmark reflects uncached MongoDB + in-process single-flight)');
  } else {
    const info = await redis.info('stats');
    const hits = Number((info.match(/keyspace_hits:(\d+)/) || [])[1] || 0);
    const misses = Number((info.match(/keyspace_misses:(\d+)/) || [])[1] || 0);
    console.log('Redis INFO stats:', {
      hits,
      misses,
      hitRatePct: hits + misses > 0 ? Math.round((hits / (hits + misses)) * 10000) / 100 : 0,
    });
  }
  await closeRedis();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
