/**
 * Loads a realistic amount of fake data. Same data every run (fixed random seed).
 *   npm run seed          -> full size (~3,000 stores, ~80k products, ~150k orders). Takes 1-3 minutes.
 *   npm run seed:small    -> small size for quick checks.
 * WARNING: drops the database in MONGO_URI first.
 */
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const config = require('../src/config');

const User = require('../src/models/user.model');
const Category = require('../src/models/category.model');
const Product = require('../src/models/product.model');
const Inventory = require('../src/models/inventory.model');
const Order = require('../src/models/order.model');
const OrderItem = require('../src/models/order-item.model');

const SCALE = process.env.SEED_SCALE === 'small' ? 'small' : 'full';
const SIZE = {
  full: { stores: 3000, customers: 5000, orders: 150000, heavyCustomers: 5, heavyOrders: 1200 },
  small: { stores: 300, customers: 500, orders: 10000, heavyCustomers: 2, heavyOrders: 300 },
}[SCALE];

// ---------- deterministic random ----------
let seed = 20261215;
function rand() {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (min, max) => min + Math.floor(rand() * (max - min + 1));
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const oid = () => new mongoose.Types.ObjectId();

const CITIES = [
  { name: 'Bengaluru', lat: 12.9716, lng: 77.5946 },
  { name: 'Delhi', lat: 28.6139, lng: 77.209 },
  { name: 'Pune', lat: 18.5204, lng: 73.8567 },
  { name: 'Hyderabad', lat: 17.385, lng: 78.4867 },
];

const CATEGORY_NAMES = [
  'Fruits', 'Vegetables', 'Dairy', 'Bread & Bakery', 'Eggs', 'Meat', 'Fish', 'Rice', 'Atta & Flour',
  'Dals & Pulses', 'Oil & Ghee', 'Masala & Spices', 'Dry Fruits', 'Breakfast Cereals', 'Biscuits',
  'Chips & Namkeen', 'Chocolates', 'Ice Cream', 'Cold Drinks', 'Juices', 'Tea', 'Coffee',
  'Instant Food', 'Sauces & Spreads', 'Frozen Food', 'Baby Care', 'Personal Care', 'Skin Care',
  'Hair Care', 'Oral Care', 'Cleaning', 'Detergents', 'Kitchen Needs', 'Pet Care', 'Stationery',
  'Pharmacy', 'Electronics Accessories', 'Home Decor', 'Pooja Needs', 'Paan Corner',
];
const ADJ = ['Fresh', 'Organic', 'Premium', 'Classic', 'Daily', 'Farm', 'Family Pack', 'Value', 'Select', 'Gold'];
const UNITS = ['250 g', '500 g', '1 kg', '2 kg', '200 ml', '500 ml', '1 L', 'Pack of 6', '1 pc', '100 g'];
const LOREM =
  'Locally sourced and quality checked before it reaches you. Store in a cool, dry place away from direct sunlight. ' +
  'Best before 6 months from packaging. Delivered in under 30 minutes. ';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const now = Date.now();
const DAY = 24 * 60 * 60 * 1000;

async function insertInBatches(model, docs, batch = 5000) {
  for (let i = 0; i < docs.length; i += batch) {
    await model.collection.insertMany(docs.slice(i, i + batch), { ordered: false });
  }
}

async function main() {
  await mongoose.connect(config.mongoUri);
  const dbName = mongoose.connection.db.databaseName;
  console.log(`Seeding "${dbName}" at scale=${SCALE}. Dropping database first...`);
  await mongoose.connection.db.dropDatabase();

  const passwordHash = await bcrypt.hash('password123', 10);

  // ---------- categories ----------
  const categories = CATEGORY_NAMES.map((name, i) => ({
    _id: oid(),
    name,
    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    image: `https://cdn.example.com/categories/${i + 1}.png`,
    sortOrder: i,
    isActive: true,
    createdAt: new Date(now - 400 * DAY),
    updatedAt: new Date(now - 400 * DAY),
  }));
  await insertInBatches(Category, categories);
  console.log(`categories: ${categories.length}`);

  // ---------- stores (vendors) ----------
  const stores = [];
  for (let i = 0; i < SIZE.stores; i++) {
    const city = i === 0 ? CITIES[0] : CITIES[i % CITIES.length];
    const isTestStore = i === 0;
    stores.push({
      _id: oid(),
      name: `Store Owner ${i + 1}`,
      phone: String(8000000001 + i),
      passwordHash,
      role: 'vendor',
      isActive: rand() > 0.03,
      walletBalance: 0,
      fcmToken: `fcm_vendor_${i + 1}`,
      storeName: `${pick(ADJ)} Mart ${i + 1}`,
      storeAddress: `${int(1, 300)}, Main Road, ${city.name}`,
      storeLat: isTestStore ? city.lat + 0.005 : city.lat + (rand() - 0.5) * 0.3,
      storeLng: isTestStore ? city.lng + 0.005 : city.lng + (rand() - 0.5) * 0.3,
      storeRadiusKm: isTestStore ? 8 : int(3, 10),
      isOpen: isTestStore ? true : rand() > 0.2,
      rating: Math.round((3 + rand() * 2) * 10) / 10,
      ratingCount: int(0, 5000),
      storeDescription: LOREM.repeat(12),
      storeGallery: Array.from({ length: 10 }, (_, g) => `https://cdn.example.com/stores/${i + 1}/${g + 1}.jpg`),
      openingHours: DAYS.map((day) => ({ day, open: '07:00', close: '23:00' })),
      city: city.name,
      createdAt: new Date(now - int(30, 700) * DAY),
      updatedAt: new Date(now - int(0, 30) * DAY),
    });
  }

  // ---------- customers ----------
  const customers = [];
  for (let i = 0; i < SIZE.customers; i++) {
    const city = i < 3 ? CITIES[0] : pick(CITIES);
    customers.push({
      _id: oid(),
      name: `Customer ${i + 1}`,
      phone: String(9000000001 + i),
      passwordHash,
      role: 'customer',
      isActive: true,
      walletBalance: i < 3 ? 5000 : int(0, 500),
      fcmToken: `fcm_customer_${i + 1}`,
      city: city.name,
      createdAt: new Date(now - int(30, 700) * DAY),
      updatedAt: new Date(now - int(0, 30) * DAY),
    });
  }
  await insertInBatches(User, [...stores, ...customers].map(({ city, ...u }) => u));
  console.log(`stores: ${stores.length}, customers: ${customers.length}`);

  // ---------- products + inventory ----------
  const products = [];
  const inventory = [];
  const productsByStore = new Map();
  for (const s of stores) {
    const n = int(15, 40);
    const list = [];
    for (let k = 0; k < n; k++) {
      const cat = pick(categories);
      const mrp = int(20, 900);
      const p = {
        _id: oid(),
        vendorId: s._id,
        categoryId: cat._id,
        name: `${pick(ADJ)} ${cat.name} ${pick(UNITS)}`,
        slug: `p-${products.length + 1}`,
        description: LOREM.repeat(4),
        price: Math.max(10, mrp - int(0, Math.floor(mrp * 0.3))),
        mrp,
        images: [1, 2, 3, 4].map((x) => `https://cdn.example.com/p/${products.length + 1}/${x}.jpg`),
        status: rand() > 0.08 ? 'active' : 'inactive',
        popularityScore: int(0, 10000),
        attributes: { brand: `Brand ${int(1, 200)}`, veg: rand() > 0.3, shelfLifeDays: int(2, 365) },
        tags: [cat.slug, 'quick-delivery'],
        createdAt: new Date(now - int(10, 400) * DAY),
        updatedAt: new Date(now - int(0, 10) * DAY),
      };
      products.push(p);
      list.push(p);
      const r = rand();
      inventory.push({
        _id: oid(),
        productId: p._id,
        stock: r < 0.1 ? 0 : r < 0.15 ? 1 : int(2, 60),
        reorderLevel: 5,
        createdAt: p.createdAt,
        updatedAt: p.updatedAt,
      });
    }
    productsByStore.set(String(s._id), list.filter((p) => p.status === 'active'));
  }
  await insertInBatches(Product, products);
  await insertInBatches(Inventory, inventory);
  console.log(`products: ${products.length}, inventory: ${inventory.length}`);

  // ---------- orders ----------
  const storesByCity = new Map(CITIES.map((c) => [c.name, stores.filter((s) => s.city === c.name)]));
  const orders = [];
  const items = [];
  let orderNo = 0;

  function makeOrder(customer, store) {
    const storeProducts = productsByStore.get(String(store._id));
    if (!storeProducts || storeProducts.length === 0) return;
    const createdAt = new Date(now - Math.floor(rand() * 365 * DAY));
    const orderId = oid();
    let itemTotal = 0;
    const n = int(1, 4);
    for (let k = 0; k < n; k++) {
      const p = pick(storeProducts);
      const quantity = int(1, 3);
      itemTotal += p.price * quantity;
      items.push({
        _id: oid(),
        orderId,
        productId: p._id,
        name: p.name,
        price: p.price,
        quantity,
        lineTotal: p.price * quantity,
        createdAt,
        updatedAt: createdAt,
      });
    }
    const deliveryFee = pick([0, 25, 40]);
    const paymentMethod = pick(['wallet', 'online', 'online', 'cod']);
    orderNo++;
    orders.push({
      _id: orderId,
      orderNumber: `QB${100000 + orderNo}`,
      userId: customer._id,
      vendorId: store._id,
      status: rand() > 0.05 ? 'delivered' : 'cancelled',
      paymentMethod,
      paymentStatus: 'paid',
      itemTotal,
      deliveryFee,
      grandTotal: itemTotal + deliveryFee,
      deliveryAddress: {
        line1: `${int(1, 500)}, ${int(1, 20)}th Cross`,
        lat: store.storeLat + (rand() - 0.5) * 0.02,
        lng: store.storeLng + (rand() - 0.5) * 0.02,
      },
      cashbackAmount: 0,
      invoiceNumber: `INV-QB${100000 + orderNo}`,
      riderName: pick(['Aman', 'Ravi', 'Sunil', 'Imran', 'Deepak']),
      createdAt,
      updatedAt: createdAt,
    });
  }

  // heavy customers: 9000000001 .. (frequent buyers, many orders)
  // (indexes 1 and 2 = 9000000002 / 9000000003 are kept as light customers)
  const heavyIdx = [0, 3, 4, 5, 6].slice(0, SIZE.heavyCustomers);
  for (const h of heavyIdx) {
    const c = customers[h];
    const cityStores = storesByCity.get(c.city);
    for (let k = 0; k < SIZE.heavyOrders; k++) makeOrder(c, pick(cityStores.slice(0, 40)));
  }
  // 9000000002 and 9000000003: a handful of orders from the test store
  for (const idx of [1, 2]) for (let k = 0; k < 5; k++) makeOrder(customers[idx], stores[0]);

  while (orders.length < SIZE.orders) {
    const c = pick(customers);
    makeOrder(c, pick(storesByCity.get(c.city)));
  }
  await insertInBatches(Order, orders);
  await insertInBatches(OrderItem, items);
  console.log(`orders: ${orders.length}, order items: ${items.length}`);

  await mongoose.connection.syncIndexes();
  console.log('\nDone. Test accounts (password for all: password123):');
  console.log('  customer, many orders : 9000000001');
  console.log('  customer, few orders  : 9000000002');
  console.log('  customer, few orders  : 9000000003');
  console.log(`  store owner (vendor)  : 8000000001  (store id ${stores[0]._id})`);
  console.log(`  test location         : lat=${CITIES[0].lat} lng=${CITIES[0].lng} (Bengaluru)`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
