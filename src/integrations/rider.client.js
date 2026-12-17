const { simulateCall } = require('./simulate');

const RIDERS = ['Aman', 'Ravi', 'Sunil', 'Imran', 'Deepak', 'Karan', 'Vikas', 'Rohit'];

/** Asks the rider dispatch service to assign a delivery partner. You don't control this service. */
async function assignRider(order) {
  await simulateCall({ name: 'rider-dispatch', minMs: 900, maxMs: 1500, failureRate: 0.05 });
  return { riderName: RIDERS[Math.floor(Math.random() * RIDERS.length)] };
}

module.exports = { assignRider };
