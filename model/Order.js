const mongoose = require("mongoose");

const orderSchema = new mongoose.Schema(
  {
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
      index: true,
    },

    planId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Plan",
      required: true,
    },

    billingCycle: {
      type: String,
      enum: ["monthly", "yearly"],
      default: "monthly",
    },

    amount: {
      type: Number,
      required: true,
    },

    status: {
      type: String,
      enum: [
        "CREATED",
        "PENDING",
        "SUCCESS",
        "FAILED",
        "CANCELLED",
      ],
      default: "CREATED",
    },

    // Cashfree/Razorpay/Stripe etc.
    gateway: {
      type: String,
      enum: ["cashfree", "razorpay", "stripe", "development"],
      default: process.env.NODE_ENV === "production"
        ? "cashfree"
        : "development",
    },

    // Gateway Order Id
    gatewayOrderId: {
      type: String,
      default: null,
    },

    // Prevent duplicate order creation
    idempotencyKey: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },

    paymentSessionId: String,
    planName: String,
    subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: "Subscription" },
    invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: "Invoice" },
    notes: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
  }
);

orderSchema.index({ companyId: 1, status: 1 });

module.exports = mongoose.model("Order", orderSchema);