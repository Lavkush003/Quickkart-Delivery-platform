const { Schema, model, Types } = require('mongoose');

/** One stock record per product. */
const inventorySchema = new Schema(
  {
    productId: { type: Types.ObjectId, ref: 'Product', required: true },
    stock: { type: Number, required: true, default: 0 },
    reorderLevel: { type: Number, default: 5 },
  },
  { timestamps: true },
);

module.exports = model('Inventory', inventorySchema);
