const { Schema, model } = require('mongoose');

/**
 * Customers, store owners (vendors) and admins all live in this collection.
 * A "store" is a user with role = 'vendor'; its store details are on the same document.
 */
const userSchema = new Schema(
  {
    name: { type: String, required: true },
    phone: { type: String, required: true, unique: true },
    email: { type: String },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ['customer', 'vendor', 'admin'], default: 'customer' },
    isActive: { type: Boolean, default: true },
    walletBalance: { type: Number, default: 0 },
    fcmToken: { type: String, default: null },

    // ---- store (vendor) fields ----
    storeName: { type: String },
    storeAddress: { type: String },
    storeLat: { type: Number },
    storeLng: { type: Number },
    storeRadiusKm: { type: Number, default: 8 },
    isOpen: { type: Boolean, default: true },
    rating: { type: Number, default: 0 },
    ratingCount: { type: Number, default: 0 },
    storeDescription: { type: String },
    storeGallery: [{ type: String }],
    openingHours: [{ day: String, open: String, close: String }],
  },
  { timestamps: true },
);

userSchema.index({ role: 1, isActive: 1, storeLat: 1, storeLng: 1 });
userSchema.index({ role: 1, isActive: 1, isOpen: 1, storeLat: 1, storeLng: 1 });
userSchema.index({ role: 1, isActive: 1, storeRadiusKm: -1 });

module.exports = model('User', userSchema);
