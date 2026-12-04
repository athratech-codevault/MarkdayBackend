const rateLimit = require("express-rate-limit");

/*
|--------------------------------------------------------------------------
| LOGIN
|--------------------------------------------------------------------------
| Brute-force protection
| 5 attempts / 15 minutes / IP
*/
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,

  standardHeaders: true,
  legacyHeaders: false,

  message: {
    success: false,
    message: "Too many login attempts. Please try again after 15 minutes.",
  },
});


/*
|--------------------------------------------------------------------------
| REGISTER
|--------------------------------------------------------------------------
| Public registration protection
| 5 registrations / hour / IP
*/
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,

  standardHeaders: true,
  legacyHeaders: false,

  message: {
    success: false,
    message: "Too many registration attempts. Please try again later.",
  },
});


/*
|--------------------------------------------------------------------------
| NORMAL API
|--------------------------------------------------------------------------
| General authenticated API protection
| 200 requests / 15 minutes / IP
*/
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 200,

  standardHeaders: true,
  legacyHeaders: false,

  message: {
    success: false,
    message: "Too many requests. Please try again later.",
  },
});


/*
|--------------------------------------------------------------------------
| CREATE
|--------------------------------------------------------------------------
| Employee / Department etc.
| 30 requests / hour / IP
*/
const createLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,

  standardHeaders: true,
  legacyHeaders: false,

  message: {
    success: false,
    message: "Too many create requests. Please try again later.",
  },
});


/*
|--------------------------------------------------------------------------
| EXPORT
|--------------------------------------------------------------------------
| Excel / CSV / PDF exports
| Expensive operations
| 10 requests / hour / IP
*/
const exportLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,

  standardHeaders: true,
  legacyHeaders: false,

  message: {
    success: false,
    message: "Export limit exceeded. Please try again later.",
  },
});


/*
|--------------------------------------------------------------------------
| UPLOAD
|--------------------------------------------------------------------------
| File upload APIs
| 20 requests / hour / IP
*/
const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,

  standardHeaders: true,
  legacyHeaders: false,

  message: {
    success: false,
    message: "Upload limit exceeded. Please try again later.",
  },
});


/*
|--------------------------------------------------------------------------
| PASSWORD / OTP
|--------------------------------------------------------------------------
*/
const passwordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,

  standardHeaders: true,
  legacyHeaders: false,

  message: {
    success: false,
    message: "Too many password requests. Please try again later.",
  },
});


/*
|--------------------------------------------------------------------------
| EMAIL
|--------------------------------------------------------------------------
| Prevent email abuse
| 20 emails / hour / IP
*/
const emailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,

  standardHeaders: true,
  legacyHeaders: false,

  message: {
    success: false,
    message: "Email sending limit exceeded. Please try again later.",
  },
});


/*
|--------------------------------------------------------------------------
| AI
|--------------------------------------------------------------------------
| AI APIs are expensive
| 20 requests / hour / IP
*/
const aiLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,

  standardHeaders: true,
  legacyHeaders: false,

  message: {
    success: false,
    message: "AI request limit exceeded. Please try again later.",
  },
});


module.exports = {
  loginLimiter,
  registerLimiter,
  apiLimiter,
  createLimiter,
  exportLimiter,
  uploadLimiter,
  passwordLimiter,
  emailLimiter,
  aiLimiter,
};