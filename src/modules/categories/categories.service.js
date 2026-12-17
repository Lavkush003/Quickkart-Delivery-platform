const Category = require('../../models/category.model');
const Product = require('../../models/product.model');
const { cacheAside, getVersion } = require('../../utils/cache');

/** All active categories with how many active products each has. Shown on the app's home screen. */
async function listCategories() {
  const ver = await getVersion('catalog');
  return cacheAside(`qb:categories:v${ver}`, 60, async () => {
    const [categories, counts] = await Promise.all([
      Category.find({ isActive: true }).sort({ sortOrder: 1 }).select('name slug image').lean(),
      Product.aggregate([
        { $match: { status: 'active' } },
        { $group: { _id: '$categoryId', count: { $sum: 1 } } },
      ]),
    ]);
    const countById = new Map(counts.map((c) => [String(c._id), c.count]));

    return categories.map((c) => ({
      id: String(c._id),
      name: c.name,
      slug: c.slug,
      image: c.image,
      productCount: countById.get(String(c._id)) || 0,
    }));
  });
}

module.exports = { listCategories };
