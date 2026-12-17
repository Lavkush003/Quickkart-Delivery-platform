const { Schema, model, Types } = require('mongoose');

const orderSchema = new Schema(
  {
    orderNumber: { type: String, required: true },
    userId: { type: Types.ObjectId, ref: 'User', required: true },
    vendorId: { type: Types.ObjectId, ref: 'User', required: true },
    status: {
      type: String,
      enum: ['placed', 'accepted', 'picked_up', 'delivered', 'cancelled'],
      default: 'placed',
    },
    paymentMethod: { type: String, enum: ['wallet', 'online', 'cod'], required: true },
    paymentStatus: {
      type: String,
      enum: ['pending', 'paid', 'failed', 'refunded'],
      default: 'pending',
    },
    itemTotal: { type: Number, required: true },
    deliveryFee: { type: Number, default: 0 },
    grandTotal: { type: Number, required: true },
    deliveryAddress: {
      line1: String,
      lat: Number,
      lng: Number,
    },
    cashbackAmount: { type: Number, default: 0 },
    invoiceNumber: { type: String, default: null },
    riderName: { type: String, default: null },
  },
  { timestamps: true },
);

orderSchema.index({ orderNumber: 1 }, { unique: true });
orderSchema.index({ userId: 1, createdAt: -1 });
orderSchema.index({ vendorId: 1, createdAt: -1 });

module.exports = model('Order', orderSchema);
