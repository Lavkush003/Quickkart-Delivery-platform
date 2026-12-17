const OutboxJob = require('../models/outbox-job.model');
const Order = require('../models/order.model');
const notificationClient = require('../integrations/notification.client');
const invoiceClient = require('../integrations/invoice.client');
const riderClient = require('../integrations/rider.client');

const POLL_INTERVAL_MS = 750;
const LOCK_DURATION_MS = 30000;
const WORKER_CONCURRENCY = 15;

let timer = null;
let draining = false;
let pendingWake = false;
let stopped = false;

async function processOrderPostPlace(job, clients = { notificationClient, invoiceClient, riderClient }) {
  const order = await Order.findById(job.orderId);
  if (!order) {
    await OutboxJob.updateOne(
      { _id: job._id },
      { $set: { status: 'failed', lockedUntil: null, lastError: 'Order not found' } },
    );
    return;
  }

  const steps = job.steps || {};
  const tasks = [];

  if (!steps.customerNotified) {
    tasks.push(
      clients.notificationClient
        .sendOrderPlaced(order, { phone: job.payload && job.payload.customerPhone })
        .then(() => OutboxJob.updateOne({ _id: job._id }, { $set: { 'steps.customerNotified': true } })),
    );
  }

  if (!steps.storeNotified) {
    tasks.push(
      clients.notificationClient
        .sendStoreNewOrder(order)
        .then(() => OutboxJob.updateOne({ _id: job._id }, { $set: { 'steps.storeNotified': true } })),
    );
  }

  if (!steps.invoiceGenerated && !order.invoiceNumber) {
    tasks.push(
      clients.invoiceClient.generateInvoice(order).then(async (invoice) => {
        await Order.updateOne(
          { _id: order._id, invoiceNumber: null },
          { $set: { invoiceNumber: invoice.invoiceNumber } },
        );
        await OutboxJob.updateOne({ _id: job._id }, { $set: { 'steps.invoiceGenerated': true } });
      }),
    );
  } else if (!steps.invoiceGenerated) {
    tasks.push(
      OutboxJob.updateOne({ _id: job._id }, { $set: { 'steps.invoiceGenerated': true } }),
    );
  }

  if (!steps.riderAssigned && !order.riderName) {
    tasks.push(
      clients.riderClient.assignRider(order).then(async (rider) => {
        await Order.updateOne(
          { _id: order._id, riderName: null },
          { $set: { riderName: rider.riderName } },
        );
        await OutboxJob.updateOne({ _id: job._id }, { $set: { 'steps.riderAssigned': true } });
      }),
    );
  } else if (!steps.riderAssigned) {
    tasks.push(
      OutboxJob.updateOne({ _id: job._id }, { $set: { 'steps.riderAssigned': true } }),
    );
  }

  const results = await Promise.allSettled(tasks);
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) {
    throw failed.reason;
  }

  await OutboxJob.updateOne(
    { _id: job._id },
    { $set: { status: 'completed', lockedUntil: null, lastError: null } },
  );
}

async function claimNextJob() {
  const now = new Date();
  return OutboxJob.findOneAndUpdate(
    {
      status: { $in: ['pending', 'processing'] },
      nextRunAt: { $lte: now },
      $or: [{ lockedUntil: null }, { lockedUntil: { $lt: now } }],
    },
    {
      $set: {
        status: 'processing',
        lockedUntil: new Date(now.getTime() + LOCK_DURATION_MS),
      },
    },
    { sort: { nextRunAt: 1 }, new: true },
  );
}

async function runJobSafely(job) {
  try {
    if (job.type === 'order.post_place') {
      await processOrderPostPlace(job);
    }
  } catch (err) {
    const attempts = (job.attempts || 0) + 1;
    const exhausted = attempts >= (job.maxAttempts || 8);
    const delayMs = Math.min(30000, 300 * 2 ** (attempts - 1));
    await OutboxJob.updateOne(
      { _id: job._id },
      {
        $set: {
          status: exhausted ? 'failed' : 'pending',
          attempts,
          nextRunAt: new Date(Date.now() + delayMs),
          lockedUntil: null,
          lastError: err.message || 'Unknown worker error',
        },
      },
    ).catch(() => {});
  }
}

async function drainWorkerLoop() {
  while (!stopped) {
    const job = await claimNextJob();
    if (!job) break;
    await runJobSafely(job);
  }
}

async function drainOutbox() {
  if (stopped) return;
  if (draining) {
    pendingWake = true;
    return;
  }
  draining = true;
  try {
    do {
      pendingWake = false;
      await Promise.all(Array.from({ length: WORKER_CONCURRENCY }, () => drainWorkerLoop()));
    } while (pendingWake && !stopped);
  } catch (err) {
    console.error('[outbox-worker] error:', err.message);
  } finally {
    draining = false;
  }
}

function triggerOutbox() {
  if (stopped) return;
  setImmediate(() => {
    drainOutbox().catch(() => {});
  });
}

function startOutboxWorker() {
  stopped = false;
  if (timer) return;
  timer = setInterval(() => {
    drainOutbox().catch(() => {});
  }, POLL_INTERVAL_MS);
  timer.unref();
  triggerOutbox();
}

function stopOutboxWorker() {
  stopped = true;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

module.exports = {
  startOutboxWorker,
  stopOutboxWorker,
  triggerOutbox,
  drainOutbox,
  processOrderPostPlace,
};
