const express = require('express');
const { errorHandler, notFoundHandler } = require('./middleware/error-handler');

const app = express();

// Raw body is kept for the payment webhook (gateways sign the raw body).
app.use(
  express.json({
    limit: '1mb',
    verify: (req, res, buf) => {
      req.rawBody = buf.toString('utf8');
    },
  }),
);

app.get('/health', (req, res) => res.json({ ok: true }));

app.use('/auth', require('./modules/auth/auth.routes'));
app.use('/stores', require('./modules/stores/stores.routes'));
app.use('/categories', require('./modules/categories/categories.routes'));
app.use('/products', require('./modules/products/products.routes'));
app.use('/home', require('./modules/home/home.routes'));
app.use('/vendor', require('./modules/vendor/vendor.routes'));
app.use('/orders', require('./modules/orders/orders.routes'));
app.use('/payments', require('./modules/payments/payments.routes'));

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
