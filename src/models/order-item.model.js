const { Schema, model, Types } = require('mongoose');

const orderItemSchema = new Schema(
  {
    orderId: { type: Types.ObjectId, ref: 'Order', required: true, index: true },
    productId: { type: Types.ObjectId, ref: 'Product', required: true },
    name: { type: String, required: true },
    price: { type: Number, required: true },
    quantity: { type: Number, required: true },
    lineTotal: { type: Number, required: true },
  },
  { timestamps: true },
);

module.exports = model('OrderItem', orderItemSchema);
