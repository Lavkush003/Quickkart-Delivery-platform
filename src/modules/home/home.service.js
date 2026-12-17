const { Types } = require('mongoose');
const Product = require('../../models/product.model');
const storesService = require('../stores/stores.service');
const categoriesService = require('../categories/categories.service');
const { toListItem } = require('../products/products.service');
const { cacheAside, getVersion } = require('../../utils/cache');

/**
 * The app's home screen: categories, nearby open stores and trending products
 * from those stores. This is the most called API in the app (every app open).
 */
async function getHomeFeed({ lat, lng }) {
  const [storeVer, catalogVer] = await Promise.all([
    getVersion('stores'),
    getVersion('catalog'),
  ]);
  const key = `qb:home:v${storeVer}:${catalogVer}:${lat.toFixed(4)}:${lng.toFixed(4)}`;

  return cacheAside(key, 15, async () => {
    const [categories, openStores] = await Promise.all([
      categoriesService.listCategories(),
      storesService.getNearbyStores({ lat, lng, openOnly: true }),
    ]);

    if (openStores.length === 0) {
      return { categories, stores: [], trendingProducts: [] };
    }

    const trending = await Product.aggregate([
      {
        $match: {
          vendorId: { $in: openStores.map((s) => new Types.ObjectId(s.id)) },
          status: 'active',
        },
      },
      { $sort: { popularityScore: -1 } },
      { $limit: 20 },
      {
        $lookup: {
          from: 'inventories',
          localField: '_id',
          foreignField: 'productId',
          pipeline: [{ $project: { stock: 1 } }],
          as: 'inv',
        },
      },
      {
        $project: {
          name: 1,
          price: 1,
          mrp: 1,
          images: 1,
          categoryId: 1,
          stock: { $ifNull: [{ $first: '$inv.stock' }, 0] },
        },
      },
    ]);

    const trendingProducts = trending.map((p) => toListItem(p, { stock: p.stock }));

    return {
      categories,
      stores: openStores.slice(0, 10),
      trendingProducts,
    };
  });
}

module.exports = { getHomeFeed };
