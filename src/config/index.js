require('dotenv').config();

module.exports = {
  port: Number(process.env.PORT || 4000),
  mongoUri:
    process.env.MONGO_URI ||
    'mongodb://localhost:27017/quickbasket?replicaSet=rs0&directConnection=true',
  redisUrl: process.env.REDIS_URL || '',
  jwtSecret: process.env.JWT_SECRET || 'quickbasket-secret',
  jwtExpiresIn: '7d',
  gatewayWebhookSecret: process.env.GATEWAY_WEBHOOK_SECRET || 'whsec_local_dev',
  deliveryRadiusKm: Number(process.env.DELIVERY_RADIUS_KM || 8),
  vendorCommissionRate: 0.1,
  cashbackRate: 0.05,
};
