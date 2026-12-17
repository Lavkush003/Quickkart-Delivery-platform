const router = require('express').Router();
const asyncHandler = require('../../utils/async-handler');
const service = require('./stores.service');
const productsService = require('../products/products.service');

router.get(
  '/nearby',
  asyncHandler(async (req, res) => {
    const { lat, lng } = service.parseLatLng(req.query);
    res.json({ success: true, data: await service.getNearbyStores({ lat, lng }) });
  }),
);

router.get(
  '/:storeId',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await service.getStoreProfile(req.params.storeId) });
  }),
);

router.get(
  '/:storeId/products',
  asyncHandler(async (req, res) => {
    res.json({
      success: true,
      data: await productsService.listStoreProducts(req.params.storeId, req.query),
    });
  }),
);

module.exports = router;
