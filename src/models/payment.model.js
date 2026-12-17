const { Schema, model, Types } = require('mongoose');

/** One record per payment event received from the payment gateway. */
const paymentSchema = new Schema(
  {
    orderId: { type: Types.ObjectId, ref: 'Order', required: true },
    gatewayRef: { type: String, required: true },
    amount: { type: Number, required: true },
    status: { type: String, enum: ['success', 'failed'], required: true },
    raw: { type: Schema.Types.Mixed },
  },
  { timestamps: true },
);

paymentSchema.index({ orderId: 1 });

module.exports = model('Payment', paymentSchema);
