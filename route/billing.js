const express = require("express");
const crypto = require("crypto");
const axios = require("axios");

const router = express.Router();

const Company = require("../model/Company");
const Plan = require("../model/PlanCollection");
const Order = require("../model/Order");
const Subscription = require("../model/Subscription");
const Payment = require("../model/Payment");
/*
==========================================
CREATE ORDER
POST /api/billing/create-order
==========================================
*/


router.post("/create-order", async (req, res) => {
  try {
    const { companyId, planId, billingCycle = "monthly" } = req.body;

    if (!companyId || !planId) {
      return res.status(400).json({
        success: false,
        message: "companyId and planId required",
      });
    }

    const company = await Company.findById(companyId);
    const plan = await Plan.findById(planId);

    if (!company || !plan) {
      return res.status(404).json({
        success: false,
        message: "Company or Plan not found",
      });
    }

    const amount =
      billingCycle === "yearly"
        ? plan.yearlyPrice
        : plan.monthlyPrice;

    // 1. Save Order in DB
    const order = await Order.create({
      companyId,
      planId,
      billingCycle,
      amount,
      status: "CREATED",
      gateway: "cashfree",
      idempotencyKey: crypto.randomUUID(),
    });

    // 2. Cashfree API URL
    const url =
      process.env.NODE_ENV === "production"
        ? "https://api.cashfree.com/pg/orders"
        : "https://sandbox.cashfree.com/pg/orders";

    // 3. Create order in Cashfree
    const cfResponse = await axios.post(
      url,
      {
        order_id: order._id.toString(),
        order_amount: amount,
        order_currency: "INR",
        customer_details: {
          customer_id: company._id.toString(),
          customer_name: company.companyName,
          customer_email: company.email,
          customer_phone: company.phone,
        },
      },
      {
        headers: {
          "x-client-id": process.env.CASHFREE_APP_ID,
          "x-client-secret": process.env.CASHFREE_SECRET_KEY,
          "x-api-version": "2023-08-01",
          "Content-Type": "application/json",
        },
      }
    );

    // 4. Save gateway order id
    order.gatewayOrderId = cfResponse.data.order_id;
    await order.save();

    // 5. Return to frontend
    return res.status(201).json({
      success: true,
      orderId: order._id,
      payment_session_id: cfResponse.data.payment_session_id,
    });

  } catch (err) {
    console.error("CREATE ORDER ERROR:", err.response?.data || err.message);

    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});

router.post("/webhook", async (req, res) => {
  try {
    const event = req.body;

    console.log("Webhook:", event);

    if (event.type !== "PAYMENT_SUCCESS_WEBHOOK") {
      return res.status(200).send("ignored");
    }

    const orderId = event.data.order.order_id;
    const transactionId = event.data.payment.cf_payment_id;
    const amount = event.data.payment.order_amount;

    // 1. Find order using gatewayOrderId (IMPORTANT FIX)
    const order = await Order.findOne({
      gatewayOrderId: orderId,
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    // 2. Duplicate payment check (SAFE)
    const exists = await Payment.findOne({
      transactionId,
      paymentGateway: "cashfree",
    });

    if (exists) {
      return res.status(200).json({
        success: true,
        message: "Already processed",
      });
    }

    // 3. Get company + plan
    const company = await Company.findById(order.companyId);
    const plan = await Plan.findById(order.planId);

    if (!company || !plan) {
      return res.status(404).json({
        success: false,
        message: "Company or Plan not found",
      });
    }

    // 4. Subscription dates
    const startDate = new Date();
    const endDate = new Date();

    if (order.billingCycle === "yearly") {
      endDate.setFullYear(endDate.getFullYear() + 1);
    } else {
      endDate.setMonth(endDate.getMonth() + 1);
    }

    // 5. Expire old subscriptions
    await Subscription.updateMany(
      { companyId: company._id, status: "active" },
      { status: "expired" }
    );

    // 6. Create subscription
    const subscription = await Subscription.create({
      companyId: company._id,
      planId: plan._id,
      billingCycle: order.billingCycle,
      amount,
      startDate,
      endDate,
      status: "active",
      paymentStatus: "paid",
    });

    // 7. Update company
    company.subscriptionStatus = "active";
    company.subscriptionStart = startDate;
    company.subscriptionEnd = endDate;
    company.planType = plan.name;

    await company.save();

    // 8. Save payment record (YOUR MODEL FIXED)
    await Payment.create({
      companyId: company._id,
      subscriptionId: subscription._id,
      amount,
      paymentGateway: "cashfree",
      transactionId,
      paymentStatus: "paid",
      paidAt: new Date(),
    });

    // 9. Update order
    order.status = "SUCCESS";
    await order.save();

    return res.status(200).json({
      success: true,
      message: "Payment processed successfully",
    });

  } catch (err) {
    console.error("WEBHOOK ERROR:", err);

    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});

module.exports = router;