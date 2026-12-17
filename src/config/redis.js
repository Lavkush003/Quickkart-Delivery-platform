const Redis = require('ioredis');
const config = require('./index');

let client = null;
let warned = false;

function initRedis() {
  if (!config.redisUrl || client) return client;
  client = new Redis(config.redisUrl, {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 800,
    commandTimeout: 250,
    retryStrategy: (times) => Math.min(times * 5000, 30000),
  });
  client.on('connect', () => {
    warned = false;
    console.log('Redis connected');
  });
  client.on('error', (err) => {
    if (!warned) {
      warned = true;
      console.warn('[redis] unavailable, falling back to MongoDB:', err.message || err.code);
    }
  });
  client.connect().catch(() => {});
  return client;
}

function getReadyClient() {
  if (client && client.status === 'ready') return client;
  return null;
}

async function closeRedis() {
  if (client) {
    const c = client;
    client = null;
    await c.quit().catch(() => c.disconnect());
  }
}

module.exports = { initRedis, getReadyClient, closeRedis };
