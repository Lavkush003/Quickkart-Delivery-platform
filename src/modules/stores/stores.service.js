const { Types } = require('mongoose');
const config = require('../../config');
const User = require('../../models/user.model');
const Product = require('../../models/product.model');
const { haversineKm, deliveryFeeForKm } = require('../../utils/geo');
const { badRequest, notFound } = require('../../utils/http-error');

function parseLatLng(query) {
  const lat = Number(query.lat);
  const lng = Number(query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw badRequest('lat and lng are required');
  return { lat, lng };
}

/**
 * Stores that deliver to the given location, nearest first.
 * A store delivers to a customer if the customer is inside the store's own storeRadiusKm.
 */
async function getNearbyStores({ lat, lng }) {
  const vendors = await User.find({ role: 'vendor' });

  const result = [];
  for (const v of vendors) {
    if (!v.isActive) continue;

    const distanceKm = haversineKm(lat, lng, v.storeLat, v.storeLng);
    const radius = v.storeRadiusKm || config.deliveryRadiusKm;
    if (distanceKm > radius) continue;

    const productCount = await Product.countDocuments({ vendorId: v._id, status: 'active' });

    result.push({
      id: String(v._id),
      name: v.storeName,
      address: v.storeAddress,
      distanceKm: Math.round(distanceKm * 10) / 10,
      deliveryFee: deliveryFeeForKm(distanceKm),
      isOpen: v.isOpen,
      rating: v.rating,
      productCount,
    });
  }

  result.sort((a, b) => a.distanceKm - b.distanceKm);
  return result;
}

async function getStoreProfile(storeId) {
  if (!Types.ObjectId.isValid(storeId)) throw notFound('Store not found');
  const v = await User.findById(storeId);
  if (!v || v.role !== 'vendor' || !v.isActive) throw notFound('Store not found');
  return {
    id: String(v._id),
    name: v.storeName,
    address: v.storeAddress,
    lat: v.storeLat,
    lng: v.storeLng,
    isOpen: v.isOpen,
    rating: v.rating,
    ratingCount: v.ratingCount,
    description: v.storeDescription,
    gallery: v.storeGallery,
    openingHours: v.openingHours.map((h) => ({ day: h.day, open: h.open, close: h.close })),
  };
}

module.exports = { parseLatLng, getNearbyStores, getStoreProfile };
