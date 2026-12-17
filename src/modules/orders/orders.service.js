const { Types } = require('mongoose');
const User = require('../../models/user.model');
const Product = require('../../models/product.model');
const Inventory = require('../../models/inventory.model');
const Order = require('../../models/order.model');
const OrderItem = require('../../models/order-item.model');
const Payment = require('../../models/payment.model');
const WalletTransaction = require('../../models/wallet-transaction.model');
const Counter = require('../../models/counter.model');
const notificationClient = require('../../integrations/notification.client');
const invoiceClient = require('../../integrations/invoice.client');
const riderClient = require('../../integrations/rider.client');
const { haversineKm, deliveryFeeForKm } = require('../../utils/geo');
const { badRequest, notFound, forbidden } = require('../../utils/http-error');

async function initOrderNumberCounter() {
  const existing = await Counter.findById('orderNumber').lean();
  if (existing) return;

  // Derive safe starting sequence above any pre-existing seeded QBxxxxxx numbers.
  const agg = await Order.aggregate([
    { $match: { orderNumber: /^QB\d+$/ } },
    { $project: { num: { $toInt: { $substrBytes: ['$orderNumber', 2, 20] } } } },
    { $group: { _id: null, maxNum: { $max: '$num' } } },
  ]);
  const maxNum = (agg[0] && agg[0].maxNum) || 100000;
  const baseSeq = Math.max(0, maxNum - 100000);
  await Counter.updateOne(
    { _id: 'orderNumber' },
    { $setOnInsert: { seq: baseSeq } },
    { upsert: true },
  );
}

async function nextOrderNumber() {
  let doc = await Counter.findOneAndUpdate(
    { _id: 'orderNumber' },
    { $inc: { seq: 1 } },
    { new: true },
  ).lean();

  if (!doc) {
    await initOrderNumberCounter();
    doc = await Counter.findOneAndUpdate(
      { _id: 'orderNumber' },
      { $inc: { seq: 1 } },
      { new: true },
    ).lean();
  }
  return `QB${100000 + doc.seq}`;
}

function validatePlaceOrder(body) {
  const { storeId, items, paymentMethod, deliveryAddress } = body || {};
  if (!storeId || !Types.ObjectId.isValid(storeId)) throw badRequest('valid storeId is required');
  if (!Array.isArray(items) || items.length === 0) throw badRequest('items are required');
  for (const it of items) {
    if (!it.productId || !Types.ObjectId.isValid(it.productId)) throw badRequest('invalid productId');
    if (!Number.isInteger(it.quantity) || it.quantity < 1) throw badRequest('invalid quantity');
    if (it.price !== undefined && (typeof it.price !== 'number' || !Number.isFinite(it.price) || it.price < 0)) {
      throw badRequest('invalid item price');
    }
  }
  if (!['wallet', 'online', 'cod'].includes(paymentMethod)) throw badRequest('invalid paymentMethod');
  if (
    !deliveryAddress ||
    !deliveryAddress.line1 ||
    !Number.isFinite(deliveryAddress.lat) ||
    !Number.isFinite(deliveryAddress.lng)
  ) {
    throw badRequest('deliveryAddress with line1, lat, lng is required');
  }
}

/**
 * Places an order.
 * Body: { storeId, items: [{ productId, quantity, price }], paymentMethod, deliveryAddress: { line1, lat, lng } }
 * `price` is the price the app showed the customer on the product screen.
 */
async function placeOrder(customer, body) {
  validatePlaceOrder(body);
  const { storeId, items, paymentMethod, deliveryAddress } = body;

  const store = await User.findById(storeId);
  if (!store || store.role !== 'vendor' || !store.isActive) throw notFound('Store not found');
  if (!store.isOpen) throw badRequest('Store is closed');

  const distanceKm = haversineKm(deliveryAddress.lat, deliveryAddress.lng, store.storeLat, store.storeLng);
  if (distanceKm > (store.storeRadiusKm || 8)) throw badRequest('Store does not deliver to this address');

  // 1. check products and stock
  const lines = [];
  let itemTotal = 0;
  for (const it of items) {
    const product = await Product.findById(it.productId);
    if (!product || product.status !== 'active' || String(product.vendorId) !== String(store._id)) {
      throw badRequest(`Product ${it.productId} is not available in this store`);
    }
    const inv = await Inventory.findOne({ productId: product._id });
    if (!inv || inv.stock < it.quantity) throw badRequest(`${product.name} is out of stock`);

    // Always compute pricing from the authoritative database product price, never client input.
    const unitPrice = product.price;
    lines.push({ product, quantity: it.quantity, unitPrice });
    itemTotal += unitPrice * it.quantity;
  }

  const deliveryFee = deliveryFeeForKm(distanceKm);
  const grandTotal = itemTotal + deliveryFee;

  // 2. take payment from wallet if chosen
  let paymentStatus = 'pending';
  if (paymentMethod === 'wallet') {
    const fresh = await User.findById(customer._id);
    if (fresh.walletBalance < grandTotal) throw badRequest('Insufficient wallet balance');
    fresh.walletBalance = fresh.walletBalance - grandTotal;
    await fresh.save();
    paymentStatus = 'paid';
  }

  // 3. reduce stock
  for (const l of lines) {
    await Inventory.updateOne({ productId: l.product._id }, { $inc: { stock: -l.quantity } });
  }

  // 4. create the order
  const order = await Order.create({
    orderNumber: await nextOrderNumber(),
    userId: customer._id,
    vendorId: store._id,
    paymentMethod,
    paymentStatus,
    itemTotal,
    deliveryFee,
    grandTotal,
    deliveryAddress,
  });

  for (const l of lines) {
    await OrderItem.create({
      orderId: order._id,
      productId: l.product._id,
      name: l.product.name,
      price: l.unitPrice,
      quantity: l.quantity,
      lineTotal: l.unitPrice * l.quantity,
    });
  }

  if (paymentMethod === 'wallet') {
    await WalletTransaction.create({
      userId: customer._id,
      orderId: order._id,
      type: 'debit',
      amount: grandTotal,
      reason: 'order_payment',
    });
  }

  // 5. notify, invoice, rider
  await notificationClient.sendOrderPlaced(order, customer);
  await notificationClient.sendStoreNewOrder(order);
  const invoice = await invoiceClient.generateInvoice(order);
  const rider = await riderClient.assignRider(order);

  order.invoiceNumber = invoice.invoiceNumber;
  order.riderName = rider.riderName;
  await order.save();

  return formatOrderSummary(order, store);
}

function formatOrderSummary(order, store) {
  return {
    id: String(order._id),
    orderNumber: order.orderNumber,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    itemTotal: order.itemTotal,
    deliveryFee: order.deliveryFee,
    grandTotal: order.grandTotal,
    store: store ? { id: String(store._id), name: store.storeName } : null,
    invoiceNumber: order.invoiceNumber,
    riderName: order.riderName,
    createdAt: order.createdAt,
  };
}

/** Logged-in customer's order history, newest first. Query: page, limit */
async function listMyOrders(customer, query) {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(query.limit) || 10));
  const filter = { userId: customer._id };

  const [total, orders] = await Promise.all([
    Order.countDocuments(filter),
    Order.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
  ]);

  if (orders.length === 0) {
    return { items: [], page, limit, total };
  }

  const orderIds = orders.map((o) => o._id);
  const vendorIds = [...new Set(orders.map((o) => String(o.vendorId)))].map(
    (id) => new Types.ObjectId(id),
  );

  const [itemSummaries, stores] = await Promise.all([
    OrderItem.aggregate([
      { $match: { orderId: { $in: orderIds } } },
      { $sort: { _id: 1 } },
      {
        $group: {
          _id: '$orderId',
          itemCount: { $sum: '$quantity' },
          firstItemName: { $first: '$name' },
        },
      },
    ]),
    User.find({ _id: { $in: vendorIds } }).select('storeName').lean(),
  ]);

  const itemSummaryByOrderId = new Map(itemSummaries.map((s) => [String(s._id), s]));
  const storeById = new Map(stores.map((s) => [String(s._id), s]));

  return {
    items: orders.map((o) => {
      const summary = itemSummaryByOrderId.get(String(o._id));
      const store = storeById.get(String(o.vendorId));
      return {
        ...formatOrderSummary(o, store),
        itemCount: summary ? summary.itemCount : 0,
        firstItemName: summary ? summary.firstItemName : null,
      };
    }),
    page,
    limit,
    total,
  };
}

async function getOrderDetails(customer, orderId) {
  if (!Types.ObjectId.isValid(orderId)) throw notFound('Order not found');
  const order = await Order.findById(orderId).lean();
  if (!order) throw notFound('Order not found');
  if (String(order.userId) !== String(customer._id)) throw forbidden();

  const [items, store, payments] = await Promise.all([
    OrderItem.find({ orderId: order._id }).select('productId name price quantity lineTotal').lean(),
    User.findById(order.vendorId).select('storeName').lean(),
    Payment.find({ orderId: order._id }).select('gatewayRef amount status').lean(),
  ]);

  return {
    ...formatOrderSummary(order, store),
    deliveryAddress: order.deliveryAddress,
    items: items.map((i) => ({
      productId: String(i.productId),
      name: i.name,
      price: i.price,
      quantity: i.quantity,
      lineTotal: i.lineTotal,
    })),
    payments: payments.map((p) => ({ gatewayRef: p.gatewayRef, amount: p.amount, status: p.status })),
  };
}

module.exports = {
  placeOrder,
  listMyOrders,
  getOrderDetails,
  formatOrderSummary,
  nextOrderNumber,
  initOrderNumberCounter,
};
