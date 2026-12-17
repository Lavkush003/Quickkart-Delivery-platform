const { Schema, model, Types } = require('mongoose');

const outboxJobSchema = new Schema(
  {
    type: { type: String, enum: ['order.post_place'], required: true },
    orderId: { type: Types.ObjectId, ref: 'Order', required: true },
    payload: { type: Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: ['pending', 'processing', 'completed', 'failed'],
      default: 'pending',
    },
    steps: {
      customerNotified: { type: Boolean, default: false },
      storeNotified: { type: Boolean, default: false },
      invoiceGenerated: { type: Boolean, default: false },
      riderAssigned: { type: Boolean, default: false },
    },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 8 },
    nextRunAt: { type: Date, default: () => new Date() },
    lockedUntil: { type: Date, default: null },
    lastError: { type: String, default: null },
  },
  { timestamps: true },
);

outboxJobSchema.index({ type: 1, orderId: 1 }, { unique: true });
outboxJobSchema.index({ status: 1, nextRunAt: 1 });

module.exports = model('OutboxJob', outboxJobSchema);
