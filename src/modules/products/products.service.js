const Product = require('../../models/product.model');
const Inventory = require('../../models/inventory.model');
const { notFound } = require('../../utils/http-error');

function toListItem(p, inv) {
  return {
    id: String(p._id),
    name: p.name,
    price: p.price,
    mrp: p.mrp,
    image: p.images[0] || null,
    categoryId: String(p.categoryId),
    stock: inv ? inv.stock : 0,
    inStock: !!inv && inv.stock > 0,
  };
}

/**
 * Products of one store, optionally filtered by category and searched by name.
 * Query: categoryId, q, sort (popular | price_asc | price_desc), page, limit
 */
async function listStoreProducts(storeId, query) {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Number(query.limit) || 20;

  const filter = { vendorId: storeId, status: 'active' };
  if (query.categoryId) filter.categoryId = query.categoryId;
  if (query.q) filter.name = { $regex: query.q, $options: 'i' };

  let sort = { popularityScore: -1 };
  if (query.sort === 'price_asc') sort = { price: 1 };
  if (query.sort === 'price_desc') sort = { price: -1 };

  const all = await Product.find(filter).sort(sort);
  const total = all.length;
  const pageItems = all.slice((page - 1) * limit, page * limit);

  const items = [];
  for (const p of pageItems) {
    const inv = await Inventory.findOne({ productId: p._id });
    items.push(toListItem(p, inv));
  }

  return { items, page, limit, total };
}

async function getProductDetails(productId) {
  const product = await Product.findById(productId).populate('vendorId').populate('categoryId');
  if (!product || product.status !== 'active') throw notFound('Product not found');

  const inv = await Inventory.findOne({ productId: product._id });
  const vendor = product.vendorId;
  const category = product.categoryId;

  return {
    id: String(product._id),
    name: product.name,
    description: product.description,
    price: product.price,
    mrp: product.mrp,
    images: product.images,
    attributes: product.attributes,
    category: { id: String(category._id), name: category.name },
    store: { ...vendor.toObject(), id: String(vendor._id), name: vendor.storeName },
    stock: inv ? inv.stock : 0,
    inStock: !!inv && inv.stock > 0,
  };
}

module.exports = { listStoreProducts, getProductDetails, toListItem };
