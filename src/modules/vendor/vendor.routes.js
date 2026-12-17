const router = require('express').Router();
const asyncHandler = require('../../utils/async-handler');
const { requireAuth, requireRole } = require('../../middleware/auth');
const service = require('./vendor.service');

router.use(requireAuth, requireRole('vendor'));

router.patch(
  '/store',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await service.setStoreOpen(req.user, req.body) });
  }),
);

router.patch(
  '/products/:productId',
  asyncHandler(async (req, res) => {
    res.json({
      success: true,
      data: await service.updateProduct(req.user, req.params.productId, req.body),
    });
  }),
);

router.put(
  '/products/:productId/stock',
  asyncHandler(async (req, res) => {
    res.json({
      success: true,
      data: await service.setStock(req.user, req.params.productId, req.body),
    });
  }),
);

module.exports = router;
