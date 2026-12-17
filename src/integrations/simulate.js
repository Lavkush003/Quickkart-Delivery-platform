/**
 * Helpers that make the fake third-party clients behave like real ones:
 * they take time and they sometimes fail. Do not change this file — treat the
 * clients that use it as services you do not control.
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function simulateCall({ name, minMs, maxMs, failureRate }) {
  const ms = minMs + Math.floor(Math.random() * (maxMs - minMs));
  await sleep(ms);
  if (Math.random() < failureRate) {
    const err = new Error(`${name}: upstream service unavailable`);
    err.status = 502;
    throw err;
  }
}

module.exports = { simulateCall };
