/**
 * Measures response time of the main APIs. Run it before and after your changes.
 *   npm run bench                 -> 20 sequential requests per API + a concurrent burst on /home
 *   npm run bench -- --runs 50    -> more requests
 * Needs the API running (npm start) and seeded data (npm run seed).
 */
const BASE = process.env.BASE_URL || 'http://localhost:4000';
const LAT = 12.9716;
const LNG = 77.5946;

const args = process.argv.slice(2);
const runs = Number(args[args.indexOf('--runs') + 1]) || 20;
const burst = Number(args[args.indexOf('--burst') + 1]) || 50;

async function call(path, opts = {}) {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${body.message || ''}`);
  return body.data;
}

async function login(phone) {
  const d = await call('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ phone, password: 'password123' }),
  });
  return { authorization: `Bearer ${d.token}` };
}

function stats(times) {
  const s = [...times].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  const avg = s.reduce((a, b) => a + b, 0) / s.length;
  return { avg: Math.round(avg), p50: Math.round(q(0.5)), p95: Math.round(q(0.95)), max: Math.round(s[s.length - 1]) };
}

async function measure(name, fn) {
  const times = [];
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    await fn();
    times.push(performance.now() - t);
  }
  return { api: name, ...stats(times) };
}

async function main() {
  const heavy = await login('9000000001');
  const nearby = await call(`/stores/nearby?lat=${LAT}&lng=${LNG}`);
  if (!nearby.length) throw new Error('No nearby stores. Did you run npm run seed?');
  const storeId = nearby[0].id;
  const list = await call(`/stores/${storeId}/products?limit=20`);
  const productId = list.items[0].id;
  const categoryId = list.items[0].categoryId;
  const history = await call('/orders?limit=10', { headers: heavy });
  const orderId = history.items[0].id;

  const rows = [];
  rows.push(await measure('GET /stores/nearby', () => call(`/stores/nearby?lat=${LAT}&lng=${LNG}`)));
  rows.push(await measure('GET /home', () => call(`/home?lat=${LAT}&lng=${LNG}`)));
  rows.push(await measure('GET /categories', () => call('/categories')));
  rows.push(await measure('GET /stores/:id/products', () => call(`/stores/${storeId}/products?categoryId=${categoryId}&page=1&limit=20`)));
  rows.push(await measure('GET /products/:id', () => call(`/products/${productId}`)));
  rows.push(await measure('GET /orders (heavy user)', () => call('/orders?page=1&limit=10', { headers: heavy })));
  rows.push(await measure('GET /orders/:id', () => call(`/orders/${orderId}`, { headers: heavy })));

  console.log(`\nSequential, ${runs} requests each (ms)`);
  console.table(rows);

  const t = performance.now();
  const results = await Promise.allSettled(
    Array.from({ length: burst }, () => call(`/home?lat=${LAT}&lng=${LNG}`)),
  );
  const ok = results.filter((r) => r.status === 'fulfilled').length;
  console.log(`\nConcurrent burst: ${burst} x GET /home at once -> ${ok} ok, total ${Math.round(performance.now() - t)} ms`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
