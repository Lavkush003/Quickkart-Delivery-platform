const { Types } = require('mongoose');
const Product = require('../../models/product.model');
const Inventory = require('../../models/inventory.model');
const { badRequest, notFound } = require('../../utils/http-error');

function escapeRegex(value) {
  return String(value).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toListItem(p, inv) {
  return {
    id: String(p._id),
    name: p.name,
    price: p.price,
    mrp: p.mrp,
    image: (p.images && p.images[0]) || null,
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
  if (!Types.ObjectId.isValid(storeId)) throw notFound('Store not found');
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));

  const filter = { vendorId: storeId, status: 'active' };
  if (query.categoryId) {
    if (!Types.ObjectId.isValid(query.categoryId)) throw badRequest('invalid categoryId');
    filter.categoryId = query.categoryId;
  }
  if (query.q) filter.name = { $regex: escapeRegex(query.q), $options: 'i' };

  let sort = { popularityScore: -1 };
  if (query.sort === 'price_asc') sort = { price: 1 };
  if (query.sort === 'price_desc') sort = { price: -1 };

  const [total, pageItems] = await Promise.all([
    Product.countDocuments(filter),
    Product.find(filter)
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(limit)
      .select('name price mrp images categoryId')
      .lean(),
  ]);

  if (pageItems.length === 0) return { items: [], page, limit, total };

  const inventories = await Inventory.find({
    productId: { $in: pageItems.map((p) => p._id) },
  })
    .select('productId stock')
    .lean();
  const invByProductId = new Map(inventories.map((inv) => [String(inv.productId), inv]));

  return {
    items: pageItems.map((p) => toListItem(p, invByProductId.get(String(p._id)))),
    page,
    limit,
    total,
  };
}

async function getProductDetails(productId) {
  if (!Types.ObjectId.isValid(productId)) throw notFound('Product not found');
  const [product, inv] = await Promise.all([
    Product.findById(productId)
      .select('name description price mrp images attributes status vendorId categoryId')
      .populate('vendorId', 'storeName storeAddress isOpen rating ratingCount')
      .populate('categoryId', 'name')
      .lean(),
    Inventory.findOne({ productId }).select('stock').lean(),
  ]);
  if (!product || product.status !== 'active' || !product.vendorId || !product.categoryId) {
    throw notFound('Product not found');
  }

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
    store: {
      id: String(vendor._id),
      name: vendor.storeName,
      address: vendor.storeAddress,
      isOpen: vendor.isOpen,
      rating: vendor.rating,
      ratingCount: vendor.ratingCount,
    },
    stock: inv ? inv.stock : 0,
    inStock: !!inv && inv.stock > 0,
  };
}

module.exports = { listStoreProducts, getProductDetails, toListItem };
