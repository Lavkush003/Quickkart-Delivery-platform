const { Schema, model, Types } = require('mongoose');

/** Every change to a customer's wallet balance should have one of these. */
const walletTransactionSchema = new Schema(
  {
    userId: { type: Types.ObjectId, ref: 'User', required: true },
    orderId: { type: Types.ObjectId, ref: 'Order', default: null },
    type: { type: String, enum: ['credit', 'debit'], required: true },
    amount: { type: Number, required: true },
    reason: { type: String, enum: ['order_payment', 'cashback', 'refund', 'topup'], required: true },
  },
  { timestamps: true },
);

walletTransactionSchema.index({ userId: 1, createdAt: -1 });
walletTransactionSchema.index({ orderId: 1 });
walletTransactionSchema.index(
  { orderId: 1, reason: 1 },
  {
    unique: true,
    partialFilterExpression: { reason: 'cashback', orderId: { $type: 'objectId' } },
  },
);

module.exports = model('WalletTransaction', walletTransactionSchema);
