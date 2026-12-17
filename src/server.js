const mongoose = require('mongoose');
const config = require('./config');
const { connectDb } = require('./config/db');
const { initRedis, closeRedis } = require('./config/redis');
const app = require('./app');
const { startOutboxWorker, stopOutboxWorker } = require('./jobs/outbox-worker');

async function main() {
  await connectDb();
  initRedis();
  const server = app.listen(config.port, () => {
    console.log(`QuickBasket API listening on http://localhost:${config.port}`);
  });
  startOutboxWorker();

  const shutdown = async () => {
    stopOutboxWorker();
    await closeRedis();
    server.close(async () => {
      await mongoose.disconnect().catch(() => {});
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start', err);
  process.exit(1);
});
