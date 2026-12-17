const { Types } = require('mongoose');
const Product = require('../../models/product.model');
const Inventory = require('../../models/inventory.model');
const { bumpVersion } = require('../../utils/cache');
const { badRequest, notFound } = require('../../utils/http-error');

/** Store owner opens or closes their store (e.g. lunch break, out of stock, end of day). */
async function setStoreOpen(vendor, { isOpen }) {
  if (typeof isOpen !== 'boolean') throw badRequest('isOpen must be true or false');
  vendor.isOpen = isOpen;
  await vendor.save();
  await bumpVersion('stores');
  return { id: String(vendor._id), isOpen: vendor.isOpen };
}

/** Store owner updates price / status of one of their products. */
async function updateProduct(vendor, productId, body) {
  if (!Types.ObjectId.isValid(productId)) throw notFound('Product not found');
  const product = await Product.findOne({ _id: productId, vendorId: vendor._id });
  if (!product) throw notFound('Product not found');

  if (body.price !== undefined) {
    if (typeof body.price !== 'number' || body.price <= 0) throw badRequest('invalid price');
    product.price = body.price;
  }
  if (body.mrp !== undefined) {
    if (typeof body.mrp !== 'number' || body.mrp <= 0) throw badRequest('invalid mrp');
    product.mrp = body.mrp;
  }
  if (body.status !== undefined) {
    if (!['active', 'inactive'].includes(body.status)) throw badRequest('invalid status');
    product.status = body.status;
  }
  await product.save();
  await bumpVersion('catalog');
  return { id: String(product._id), price: product.price, mrp: product.mrp, status: product.status };
}

/** Store owner sets the stock count after a physical count / new delivery. */
async function setStock(vendor, productId, { stock }) {
  if (!Types.ObjectId.isValid(productId)) throw notFound('Product not found');
  if (!Number.isInteger(stock) || stock < 0) throw badRequest('stock must be a non-negative integer');
  const product = await Product.findOne({ _id: productId, vendorId: vendor._id });
  if (!product) throw notFound('Product not found');
  await Inventory.updateOne({ productId: product._id }, { $set: { stock } }, { upsert: true });
  await bumpVersion('catalog');
  return { productId: String(product._id), stock };
}

module.exports = { setStoreOpen, updateProduct, setStock };
