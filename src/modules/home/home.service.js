const Product = require('../../models/product.model');
const Inventory = require('../../models/inventory.model');
const storesService = require('../stores/stores.service');
const categoriesService = require('../categories/categories.service');
const { toListItem } = require('../products/products.service');

/**
 * The app's home screen: categories, nearby open stores and trending products
 * from those stores. This is the most called API in the app (every app open).
 */
async function getHomeFeed({ lat, lng }) {
  const categories = await categoriesService.listCategories();
  const stores = await storesService.getNearbyStores({ lat, lng });
  const openStores = stores.filter((s) => s.isOpen);

  const trending = await Product.find({
    vendorId: { $in: openStores.map((s) => s.id) },
    status: 'active',
  })
    .sort({ popularityScore: -1 })
    .limit(20);

  const trendingProducts = [];
  for (const p of trending) {
    const inv = await Inventory.findOne({ productId: p._id });
    trendingProducts.push(toListItem(p, inv));
  }

  return {
    categories,
    stores: openStores.slice(0, 10),
    trendingProducts,
  };
}

module.exports = { getHomeFeed };
