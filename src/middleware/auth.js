const jwt = require('jsonwebtoken');
const config = require('../config');
const User = require('../models/user.model');
const { unauthorized, forbidden } = require('../utils/http-error');

/** Verifies the Bearer token and loads the logged-in user into req.user. */
async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw unauthorized();

    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret);
    } catch {
      throw unauthorized('Invalid or expired token');
    }

    const user = await User.findById(payload.sub).select('-passwordHash');
    if (!user || !user.isActive) throw unauthorized();

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) return next(forbidden());
    next();
  };
}

module.exports = { requireAuth, requireRole };
