const router = require('express').Router();
const asyncHandler = require('../../utils/async-handler');
const service = require('./categories.service');

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await service.listCategories() });
  }),
);

module.exports = router;
