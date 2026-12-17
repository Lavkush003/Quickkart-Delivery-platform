const config = require('./config');
const { connectDb } = require('./config/db');
const app = require('./app');

async function main() {
  await connectDb();
  app.listen(config.port, () => {
    console.log(`QuickBasket API listening on http://localhost:${config.port}`);
  });
}

main().catch((err) => {
  console.error('Failed to start', err);
  process.exit(1);
});
