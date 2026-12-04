const config = require("../config/cashfree");

class CashfreeService {

  async createOrder(order) {

    if (process.env.NODE_ENV === "development") {

      return {
        success: true,
        gateway: "development",
        paymentSessionId: "DEV_" + Date.now(),
      };
    }

    // Production:
    // Cashfree SDK/API call yaha hoga

    return {
      success: true,
      gateway: "cashfree",
      paymentSessionId: null,
    };
  }

  async verifyWebhook(req) {

    // Signature verification
    // Cashfree webhook validation

    return true;
  }

}

module.exports = new CashfreeService();
