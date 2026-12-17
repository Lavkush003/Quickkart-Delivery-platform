function toRad(deg) {
  return (deg * Math.PI) / 180;
}

/** Great-circle distance between two points in kilometres. */
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Delivery fee slab used across the app. */
function deliveryFeeForKm(km) {
  if (km <= 2) return 0;
  if (km <= 5) return 25;
  return 40;
}

module.exports = { haversineKm, deliveryFeeForKm };
