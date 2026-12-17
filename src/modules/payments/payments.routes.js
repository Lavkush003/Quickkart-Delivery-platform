const router = require('express').Router();
const asyncHandler = require('../../utils/async-handler');
const { requireAuth, requireRole } = require('../../middleware/auth');
const service = require('./payments.service');

router.post(
  '/initiate',
  requireAuth,
  requireRole('customer'),
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await service.initiatePayment(req.user, req.body) });
  }),
);

// Called by the payment gateway, not by the app.
router.post(
  '/webhook',
  asyncHandler(async (req, res) => {
    res.json({
      success: true,
      data: await service.handleGatewayWebhook(req.headers, req.rawBody, req.body),
    });
  }),
);

module.exports = router;
