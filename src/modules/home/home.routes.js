const router = require('express').Router();
const asyncHandler = require('../../utils/async-handler');
const { parseLatLng } = require('../stores/stores.service');
const service = require('./home.service');

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { lat, lng } = parseLatLng(req.query);
    res.json({ success: true, data: await service.getHomeFeed({ lat, lng }) });
  }),
);

module.exports = router;
