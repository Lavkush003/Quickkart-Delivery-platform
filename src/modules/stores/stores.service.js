const { Types } = require('mongoose');
const config = require('../../config');
const User = require('../../models/user.model');
const Product = require('../../models/product.model');
const { haversineKm, deliveryFeeForKm } = require('../../utils/geo');
const { cacheAside, getVersion } = require('../../utils/cache');
const { badRequest, notFound } = require('../../utils/http-error');

let cachedMaxRadius = null;
let cachedMaxRadiusAt = 0;

async function getMaxStoreRadiusKm() {
  if (cachedMaxRadius !== null && Date.now() - cachedMaxRadiusAt < 30000) {
    return cachedMaxRadius;
  }
  const value = await cacheAside('qb:stores:max_radius', 60, async () => {
    const doc = await User.findOne({ role: 'vendor', isActive: true })
      .sort({ storeRadiusKm: -1 })
      .select('storeRadiusKm')
      .lean();
    return Math.max(config.deliveryRadiusKm, (doc && doc.storeRadiusKm) || 0);
  });
  cachedMaxRadius = value;
  cachedMaxRadiusAt = Date.now();
  return value;
}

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
async function getNearbyStores({ lat, lng, openOnly = false }) {
  const storeVer = await getVersion('stores');
  const key = `qb:stores:nearby:v${storeVer}:${openOnly ? 'open' : 'all'}:${lat.toFixed(4)}:${lng.toFixed(4)}`;
  return cacheAside(key, 20, async () => {
    const maxRadiusKm = await getMaxStoreRadiusKm();

    // Conservative degree bounding box (~110 km/deg) pre-filters via index before exact haversine check.
    const latDelta = maxRadiusKm / 110.0;
    const cosLat = Math.max(0.1, Math.cos((lat * Math.PI) / 180));
    const lngDelta = maxRadiusKm / (110.0 * cosLat);

    const filter = {
      role: 'vendor',
      isActive: true,
      storeLat: { $gte: lat - latDelta, $lte: lat + latDelta },
      storeLng: { $gte: lng - lngDelta, $lte: lng + lngDelta },
    };
    if (openOnly) filter.isOpen = true;

    const candidates = await User.find(filter)
      .select('storeName storeAddress storeLat storeLng storeRadiusKm isOpen rating')
      .lean();

    const matched = [];
    for (const v of candidates) {
      const distanceKm = haversineKm(lat, lng, v.storeLat, v.storeLng);
      const radius = v.storeRadiusKm || config.deliveryRadiusKm;
      if (distanceKm > radius) continue;
      matched.push({ v, distanceKm });
    }

    if (matched.length === 0) return [];

    const counts = await Product.aggregate([
      { $match: { vendorId: { $in: matched.map((m) => m.v._id) }, status: 'active' } },
      { $group: { _id: '$vendorId', count: { $sum: 1 } } },
    ]);
    const countByVendor = new Map(counts.map((c) => [String(c._id), c.count]));

    const result = matched.map(({ v, distanceKm }) => ({
      id: String(v._id),
      name: v.storeName,
      address: v.storeAddress,
      distanceKm: Math.round(distanceKm * 10) / 10,
      deliveryFee: deliveryFeeForKm(distanceKm),
      isOpen: v.isOpen,
      rating: v.rating,
      productCount: countByVendor.get(String(v._id)) || 0,
    }));

    result.sort((a, b) => a.distanceKm - b.distanceKm);
    return result;
  });
}

async function getStoreProfile(storeId) {
  if (!Types.ObjectId.isValid(storeId)) throw notFound('Store not found');
  const v = await User.findById(storeId)
    .select(
      'role isActive storeName storeAddress storeLat storeLng isOpen rating ratingCount storeDescription storeGallery openingHours',
    )
    .lean();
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
    openingHours: (v.openingHours || []).map((h) => ({ day: h.day, open: h.open, close: h.close })),
  };
}

module.exports = { parseLatLng, getNearbyStores, getStoreProfile };
