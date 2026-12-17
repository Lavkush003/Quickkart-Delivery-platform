const { Schema, model, Types } = require('mongoose');

const idempotencyKeySchema = new Schema(
  {
    userId: { type: Types.ObjectId, ref: 'User', required: true },
    key: { type: String, required: true },
    requestHash: { type: String, required: true },
    status: { type: String, enum: ['in_progress', 'completed'], required: true },
    responseBody: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true },
);

idempotencyKeySchema.index({ userId: 1, key: 1 }, { unique: true });
idempotencyKeySchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 });

module.exports = model('IdempotencyKey', idempotencyKeySchema);
