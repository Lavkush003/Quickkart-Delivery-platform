const mongoose = require('mongoose');

/**
 * Runs an async callback inside a MongoDB ACID transaction.
 * MongoDB's driver automatically retries transient transaction errors.
 */
async function withTransaction(fn) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(
      async () => {
        result = await fn(session);
      },
      {
        readPreference: 'primary',
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
      },
    );
    return result;
  } finally {
    await session.endSession();
  }
}

module.exports = { withTransaction };
