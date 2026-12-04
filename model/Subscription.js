  const mongoose = require("mongoose");

  const subscriptionSchema = new mongoose.Schema(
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
        default: 0,
      },

      startDate: {
        type: Date,
        default: Date.now,
      },

      endDate: {
        type: Date,
        required: true,
      },

      // Next renewal date
      nextBillingDate: {
        type: Date,
      },

      // Auto Renewal
      autoRenew: {
        type: Boolean,
        default: false,
      },

      // Payment Gateway
      gateway: {
        type: String,
        enum: ["cashfree", "razorpay", "stripe", "manual", null],
        default: null,
      },

      // Gateway Subscription/Mandate Id
      gatewaySubscriptionId: {
        type: String,
        default: null,
      },

      // Gateway Customer Id (optional)
      gatewayCustomerId: {
        type: String,
        default: null,
      },

      // Status
      status: {
        type: String,
        enum: [
          "pending",
          "active",
          "expiring",
          "expired",
          "cancelled",
          "suspended",
        ],
        default: "pending",
      },

      // Payment Status
      paymentStatus: {
        type: String,
        enum: [
          "pending",
          "paid",
          "failed",
          "refunded",
        ],
        default: "pending",
      },

      // Source of subscription
      source: {
        type: String,
        enum: [
          "FREE_TRIAL",
          "SIGNUP",
          "UPGRADE",
          "AUTORENEW",
          "ADMIN",
        ],
        default: "SIGNUP",
      },

      // Renewal reminder
      renewalReminderSent: {
        type: Boolean,
        default: false,
      },

      // Failed payment count
      failureCount: {
        type: Number,
        default: 0,
      },

      // Grace period
      gracePeriodEnd: {
        type: Date,
        default: null,
      },

      // Overdue days
      overdueDays: {
        type: Number,
        default: 0,
      },

      // Cancellation info
      cancelledAt: {
        type: Date,
        default: null,
      },

      cancelledBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        default: null,
      },

      remarks: {
        type: String,
        default: "",
      },
    },
    {
      timestamps: true,
    }
  );

  // Indexes
  subscriptionSchema.index({ companyId: 1, status: 1 });
  subscriptionSchema.index({ endDate: 1 });
  subscriptionSchema.index({ nextBillingDate: 1 });

  module.exports = mongoose.model("Subscription", subscriptionSchema);