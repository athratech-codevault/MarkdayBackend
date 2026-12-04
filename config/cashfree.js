require("dotenv").config();

module.exports = {
  environment: process.env.NODE_ENV,

  appId: process.env.CASHFREE_APP_ID,

  secretKey: process.env.CASHFREE_SECRET_KEY,

  baseUrl:
    process.env.NODE_ENV === "production"
      ? "https://api.cashfree.com"
      : "https://sandbox.cashfree.com",
};