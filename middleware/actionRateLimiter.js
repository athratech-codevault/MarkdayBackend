const rateLimit = require("express-rate-limit");

/*
|--------------------------------------------------------------------------
| ACTION RATE LIMITS
|--------------------------------------------------------------------------
| Yahan system ke actions ki rate limits define karo.
|
| windowMs = kitne time ka window
| max      = us window me maximum requests
|--------------------------------------------------------------------------
*/

const actionLimits = {
  LOGIN: {
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 5,
    message: "Too many login attempts. Please try again later.",
  },

  MARK_ATTENDANCE: {
    windowMs: 60 * 1000, // 1 minute
    max: 5,
    message: "Too many attendance requests. Please try again later.",
  },

  APPLY_LEAVE: {
    windowMs: 60 * 60 * 1000, // 1 hour
    max: 5,
    message: "Too many leave requests. Please try again later.",
  },

  APPROVE_LEAVE: {
    windowMs: 60 * 60 * 1000,
    max: 20,
    message: "Too many leave approval requests. Please try again later.",
  },

  REJECT_LEAVE: {
    windowMs: 60 * 60 * 1000,
    max: 20,
    message: "Too many leave rejection requests. Please try again later.",
  },
};


/*
|--------------------------------------------------------------------------
| Create limiter
|--------------------------------------------------------------------------
*/

const createActionLimiter = (action) => {
  const config = actionLimits[action];

  if (!config) {
    throw new Error(`Rate limit configuration not found for: ${action}`);
  }

  return rateLimit({
    windowMs: config.windowMs,
    max: config.max,

    standardHeaders: true,
    legacyHeaders: false,

    handler: (req, res) => {
      return res.status(429).json({
        success: false,
        action,
        message: config.message,
      });
    },
  });
};


/*
|--------------------------------------------------------------------------
| Export individual action limiters
|--------------------------------------------------------------------------
*/

module.exports = {
  loginLimiter: createActionLimiter("LOGIN"),

  attendanceLimiter: createActionLimiter("MARK_ATTENDANCE"),

  applyLeaveLimiter: createActionLimiter("APPLY_LEAVE"),

  approveLeaveLimiter: createActionLimiter("APPROVE_LEAVE"),

  rejectLeaveLimiter: createActionLimiter("REJECT_LEAVE"),
};