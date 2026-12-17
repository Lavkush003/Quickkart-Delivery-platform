const router = require('express').Router();
const asyncHandler = require('../../utils/async-handler');
const service = require('./products.service');

router.get(
  '/:productId',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await service.getProductDetails(req.params.productId) });
  }),
);

module.exports = router;
