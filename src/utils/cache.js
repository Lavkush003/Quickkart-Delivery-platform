const { getReadyClient } = require('../config/redis');

const inflight = new Map();
const localVersions = new Map();

async function getVersion(namespace, redisClient = getReadyClient()) {
  const local = localVersions.get(namespace) || 1;
  if (!redisClient) return local;
  try {
    const raw = await redisClient.get(`qb:ver:${namespace}`);
    const parsed = raw ? Number(raw) : 0;
    const version = parsed > local ? parsed : local;
    localVersions.set(namespace, version);
    return version;
  } catch {
    return local;
  }
}

async function bumpVersion(namespace, redisClient = getReadyClient()) {
  const prevLocal = localVersions.get(namespace) || 1;
  const nextLocal = prevLocal + 1;
  localVersions.set(namespace, nextLocal);
  if (!redisClient) return nextLocal;
  try {
    const key = `qb:ver:${namespace}`;
    let next = await redisClient.incr(key);
    if (next <= prevLocal) {
      next = prevLocal + 1;
      await redisClient.set(key, String(next));
    }
    localVersions.set(namespace, next);
    return next;
  } catch {
    return nextLocal;
  }
}

/**
 * Cache-aside helper with single-flight stampede protection and graceful Redis fallback.
 */
async function cacheAside(key, ttlSeconds, loader, redisClient = getReadyClient()) {
  if (redisClient) {
    try {
      const cached = await redisClient.get(key);
      if (cached !== null) {
        return JSON.parse(cached);
      }
    } catch {
      // Redis errors must never fail API requests.
    }
  }

  if (inflight.has(key)) {
    return inflight.get(key);
  }

  const promise = Promise.resolve()
    .then(() => loader())
    .then(async (value) => {
      if (redisClient && ttlSeconds > 0) {
        try {
          await redisClient.set(key, JSON.stringify(value), 'EX', ttlSeconds);
        } catch {
          // Ignore Redis write failures.
        }
      }
      return value;
    })
    .finally(() => {
      inflight.delete(key);
    });

  inflight.set(key, promise);
  return promise;
}

module.exports = { cacheAside, getVersion, bumpVersion };
