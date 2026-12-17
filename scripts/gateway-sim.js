/**
 * Pretends to be the payment gateway and sends a signed webhook to the API.
 *   npm run gateway:webhook -- --order <orderId> --amount <amount>
 * Options:
 *   --event payment.success | payment.failed   (default payment.success)
 *   --ref <gatewayRef>                          (default pay_<orderId>)
 *   --times <n>                                 send the same webhook n times (real gateways retry)
 */
const crypto = require('crypto');
const config = require('../src/config');

const BASE = process.env.BASE_URL || 'http://localhost:4000';
const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};

async function main() {
  const orderId = arg('order');
  const amount = Number(arg('amount'));
  if (!orderId || !Number.isFinite(amount)) {
    console.error('usage: npm run gateway:webhook -- --order <orderId> --amount <amount> [--times 2]');
    process.exit(1);
  }
  const payload = {
    event: arg('event', 'payment.success'),
    gatewayRef: arg('ref', `pay_${orderId}`),
    orderId,
    amount,
  };
  const raw = JSON.stringify(payload);
  const signature = crypto.createHmac('sha256', config.gatewayWebhookSecret).update(raw).digest('hex');

  const times = Number(arg('times', 1));
  for (let i = 0; i < times; i++) {
    const res = await fetch(`${BASE}/payments/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gateway-signature': signature },
      body: raw,
    });
    console.log(`webhook #${i + 1} -> ${res.status}`, await res.text());
  }
}

main();
