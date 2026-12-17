const { Schema, model, Types } = require('mongoose');

const productSchema = new Schema(
  {
    vendorId: { type: Types.ObjectId, ref: 'User', required: true },
    categoryId: { type: Types.ObjectId, ref: 'Category', required: true },
    name: { type: String, required: true },
    slug: { type: String },
    description: { type: String },
    price: { type: Number, required: true },
    mrp: { type: Number, required: true },
    images: [{ type: String }],
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
    popularityScore: { type: Number, default: 0 },
    attributes: { type: Schema.Types.Mixed },
    tags: [{ type: String }],
  },
  { timestamps: true },
);

productSchema.index({ vendorId: 1, status: 1, popularityScore: -1 });
productSchema.index({ vendorId: 1, status: 1, price: 1 });
productSchema.index({ vendorId: 1, status: 1, categoryId: 1, popularityScore: -1 });
productSchema.index({ vendorId: 1, status: 1, categoryId: 1, price: 1 });
productSchema.index({ status: 1, categoryId: 1 });

module.exports = model('Product', productSchema);
