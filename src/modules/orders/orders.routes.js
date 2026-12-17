const router = require('express').Router();
const asyncHandler = require('../../utils/async-handler');
const { requireAuth, requireRole } = require('../../middleware/auth');
const service = require('./orders.service');

router.use(requireAuth, requireRole('customer'));

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const idempotencyKey = req.headers['idempotency-key'];
    res.status(201).json({
      success: true,
      data: await service.placeOrder(req.user, req.body, idempotencyKey),
    });
  }),
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await service.listMyOrders(req.user, req.query) });
  }),
);

router.get(
  '/:orderId',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await service.getOrderDetails(req.user, req.params.orderId) });
  }),
);

module.exports = router;
