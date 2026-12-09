
const mongoose = require("mongoose");

const { Schema } = mongoose;

/* =========================================================
   REUSABLE VALIDATORS
========================================================= */

const isPositiveInteger = (value) => {
  return Number.isSafeInteger(value) && value >= 1;
};

const isNonNegativeInteger = (value) => {
  return Number.isSafeInteger(value) && value >= 0;
};

const isValidMoney = (value) => {
  if (!Number.isFinite(value) || value < 0) {
    return false;
  }

  const paise = Math.round(value * 100);

  return (
    Number.isSafeInteger(paise) &&
    Math.abs(value - paise / 100) < 0.0000001
  );
};

const moneyField = (required = false) => ({
  type: Number,
  required,
  min: 0,
  validate: {
    validator: isValidMoney,
    message: "{PATH} must be a valid monetary amount",
  },
});

const toPaise = (amount) => {
  return Math.round(Number(amount) * 100);
};

/* =========================================================
   PAYMENT SCHEMA
========================================================= */

const paymentSchema = new Schema(
  {
    /* -----------------------------------------------------
       COMPANY AND REFERENCES
    ----------------------------------------------------- */

    companyId: {
      type: Schema.Types.ObjectId,
      ref: "Company",
      required: true,
      index: true,
      immutable: true,
    },

    // Can be linked after successful payment activation
    subscriptionId: {
      type: Schema.Types.ObjectId,
      ref: "Subscription",
      default: null,
    },

    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      default: null,
      immutable: true,

      required: function () {
        return (
          this.isNew &&
          !["manual", "none"].includes(
            this.paymentGateway
          )
        );
      },
    },

    invoiceId: {
      type: Schema.Types.ObjectId,
      ref: "Invoice",
      default: null,
    },

    planId: {
      type: Schema.Types.ObjectId,
      ref: "Plan",
      default: null,
      immutable: true,
    },

    planName: {
      type: String,
      trim: true,
      default: null,
      immutable: true,
    },

    /* -----------------------------------------------------
       PAYMENT PURPOSE
    ----------------------------------------------------- */

    paymentType: {
      type: String,
      enum: [
        "purchase",
        "renewal",
        "upgrade",
        "downgrade",
        "additional_seats",
        "due",
      ],
      default: "purchase",
      immutable: true,
    },

    /* -----------------------------------------------------
       BILLING CONFIGURATION
    ----------------------------------------------------- */

    billingCycle: {
      type: String,
      enum: ["monthly", "yearly"],
      immutable: true,

      required: function () {
        return this.isNew && this.paymentType !== "due";
      },
    },

    employeeCount: {
      type: Number,
      min: 1,
      immutable: true,

      required: function () {
        return this.isNew && this.paymentType !== "due";
      },

      validate: {
        validator: isPositiveInteger,
        message: "Employee count must be a positive integer",
      },
    },

    // Rate per employee for the selected billing cycle
    pricePerEmployee: {
      ...moneyField(),
      default: 0,
      immutable: true,
    },

    /* -----------------------------------------------------
       PAYMENT AMOUNT
    ----------------------------------------------------- */

    // Expected final payable amount in rupees
    amount: {
      ...moneyField(true),
      immutable: true,
    },

    // Expected final payable amount in paise
    amountInPaise: {
      type: Number,
      immutable: true,

      required: function () {
        return this.isNew;
      },

      validate: {
        validator: isNonNegativeInteger,
        message: "Amount in paise must be a non-negative integer",
      },
    },

    currency: {
      type: String,
      enum: ["INR"],
      uppercase: true,
      default: "INR",
      required: true,
      immutable: true,
    },

    // Actual amount received from the payment gateway
    paidAmount: {
      ...moneyField(),
      default: 0,
    },

    /* -----------------------------------------------------
       PAYMENT GATEWAY
    ----------------------------------------------------- */

    paymentGateway: {
      type: String,
      enum: [
        "cashfree",
        "razorpay",
        "stripe",
        "development",
        "manual",
        "none",
      ],

      default:
        process.env.NODE_ENV === "production"
          ? "cashfree"
          : "development",

      required: true,
      immutable: true,
    },

    gatewayOrderId: {
      type: String,
      trim: true,
      default: null,
    },

    gatewayPaymentId: {
      type: String,
      trim: true,
      default: null,
    },

    gatewayCustomerId: {
      type: String,
      trim: true,
      default: null,
    },

    // Preserved for existing payment integrations
    transactionId: {
      type: String,
      trim: true,
      default: null,
    },

    paymentMethod: {
      type: String,
      trim: true,
      default: "",
    },

    /* -----------------------------------------------------
       PAYMENT STATUS
    ----------------------------------------------------- */

    paymentStatus: {
      type: String,
      enum: [
        "pending",
        "processing",
        "paid",
        "failed",
        "cancelled",
        "expired",
        "partially_refunded",
        "refunded",
        "not_required",
      ],
      default: "pending",
      required: true,
    },

    /* -----------------------------------------------------
       PAYMENT VERIFICATION
    ----------------------------------------------------- */

    paymentVerified: {
      type: Boolean,
      default: false,
    },

    verifiedAt: {
      type: Date,
      default: null,
    },

    verificationSource: {
      type: String,
      enum: [
        "webhook",
        "gateway_api",
        "manual",
        "development",
        null,
      ],
      default: null,
    },

    // Optional application-level idempotency key
    idempotencyKey: {
      type: String,
      trim: true,
      maxlength: 255,
      default: null,
      immutable: true,
    },

    /* -----------------------------------------------------
       PAYMENT ATTEMPTS
    ----------------------------------------------------- */

    attemptCount: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "Invalid payment attempt count",
      },
    },

    lastAttemptAt: {
      type: Date,
      default: null,
    },

    /* -----------------------------------------------------
       PAYMENT DATES
    ----------------------------------------------------- */

    paidAt: {
      type: Date,
      default: null,
    },

    failedAt: {
      type: Date,
      default: null,
    },

    cancelledAt: {
      type: Date,
      default: null,
    },

    expiresAt: {
      type: Date,
      default: null,
    },

    /* -----------------------------------------------------
       FAILURE DETAILS
    ----------------------------------------------------- */

    failureCode: {
      type: String,
      trim: true,
      default: null,
      maxlength: 100,
    },

    failureReason: {
      type: String,
      trim: true,
      default: null,
      maxlength: 1000,
    },

    /* -----------------------------------------------------
       REFUND MANAGEMENT
    ----------------------------------------------------- */

    // Cumulative successfully refunded amount
    refundedAmount: {
      ...moneyField(),
      default: 0,
    },

    refundStatus: {
      type: String,
      enum: [
        "none",
        "pending",
        "partial",
        "completed",
        "failed",
      ],
      default: "none",
    },

    // Most recent refund reference
    gatewayRefundId: {
      type: String,
      trim: true,
      default: null,
    },

    refundReason: {
      type: String,
      trim: true,
      default: null,
      maxlength: 1000,
    },

    refundedAt: {
      type: Date,
      default: null,
    },

    /* -----------------------------------------------------
       WEBHOOK TRACKING
    ----------------------------------------------------- */

    lastWebhookEventId: {
      type: String,
      trim: true,
      default: null,
    },

    lastWebhookReceivedAt: {
      type: Date,
      default: null,
    },

    /* -----------------------------------------------------
       PAYMENT VERSION
    ----------------------------------------------------- */

    paymentVersion: {
      type: Number,
      enum: [1, 2],
      immutable: true,

      default: function () {
        return this.isNew ? 2 : undefined;
      },
    },

    /* -----------------------------------------------------
       ADDITIONAL INFORMATION
    ----------------------------------------------------- */

    notes: {
      type: String,
      trim: true,
      maxlength: 2000,
      default: "",
    },
  },
  {
    timestamps: true,

    // Protect concurrent document save operations
    optimisticConcurrency: true,

    toJSON: {
      virtuals: true,
    },

    toObject: {
      virtuals: true,
    },
  }
);

/* =========================================================
   PAYMENT VALIDATION MIDDLEWARE
========================================================= */

paymentSchema.pre("validate", function () {
  const payment = this;

  /* -----------------------------------------------------
     1. Legacy payment compatibility
  ----------------------------------------------------- */

  const isLegacyPayment =
    !payment.isNew &&
    payment.paymentVersion !== 2;

  if (isLegacyPayment) {
    return;
  }

  /* -----------------------------------------------------
     2. Validate monetary amounts
  ----------------------------------------------------- */

  const expectedAmount = toPaise(payment.amount);

  const paidAmount = toPaise(payment.paidAmount);

  const refundedAmount = toPaise(
    payment.refundedAmount
  );

  if (
    !Number.isSafeInteger(expectedAmount) ||
    expectedAmount < 0
  ) {
    payment.invalidate(
      "amount",
      "Invalid payment amount"
    );
  }

  if (payment.amountInPaise !== expectedAmount) {
    payment.invalidate(
      "amountInPaise",
      "Amount in paise does not match payment amount"
    );
  }

  /* -----------------------------------------------------
     3. Validate employee count
  ----------------------------------------------------- */

  if (
    payment.paymentType !== "due" &&
    !isPositiveInteger(payment.employeeCount)
  ) {
    payment.invalidate(
      "employeeCount",
      "Valid employee count is required"
    );
  }

  /* -----------------------------------------------------
     4. Validate received amount
  ----------------------------------------------------- */

  if (paidAmount > expectedAmount) {
    payment.invalidate(
      "paidAmount",
      "Paid amount cannot exceed expected payment amount"
    );
  }

  /* -----------------------------------------------------
     5. Validate refund amount
  ----------------------------------------------------- */

  if (refundedAmount > paidAmount) {
    payment.invalidate(
      "refundedAmount",
      "Refund amount cannot exceed paid amount"
    );
  }

  /* -----------------------------------------------------
     6. Validate gateway configuration
  ----------------------------------------------------- */

  if (
    expectedAmount > 0 &&
    payment.paymentGateway === "none"
  ) {
    payment.invalidate(
      "paymentGateway",
      "Non-zero payments require a payment gateway"
    );
  }

  if (
    expectedAmount === 0 &&
    payment.paymentGateway !== "none"
  ) {
    payment.invalidate(
      "paymentGateway",
      "Zero amount payments must use the none gateway"
    );
  }

  /* -----------------------------------------------------
     7. Prevent development payments in production
  ----------------------------------------------------- */

  if (
    process.env.NODE_ENV === "production" &&
    payment.paymentGateway === "development" &&
    (
      payment.isNew ||
      payment.isModified("paymentStatus")
    )
  ) {
    payment.invalidate(
      "paymentGateway",
      "Development payments are not allowed in production"
    );
  }

  /* -----------------------------------------------------
     8. Validate completed payments
  ----------------------------------------------------- */

  const settledStatuses = [
    "paid",
    "partially_refunded",
    "refunded",
  ];

  if (
    settledStatuses.includes(payment.paymentStatus)
  ) {
    if (expectedAmount <= 0) {
      payment.invalidate(
        "paymentStatus",
        "Zero amount payments must use not_required status"
      );
    }

    if (paidAmount !== expectedAmount) {
      payment.invalidate(
        "paidAmount",
        "Paid amount does not match expected payment amount"
      );
    }

    if (!payment.paymentVerified) {
      payment.invalidate(
        "paymentVerified",
        "Payment must be verified before settlement"
      );
    }

    if (!payment.verifiedAt) {
      payment.invalidate(
        "verifiedAt",
        "Payment verification date is required"
      );
    }

    if (!payment.verificationSource) {
      payment.invalidate(
        "verificationSource",
        "Payment verification source is required"
      );
    }

    if (!payment.paidAt) {
      payment.invalidate(
        "paidAt",
        "Payment completion date is required"
      );
    }

    const onlineGateways = [
      "cashfree",
      "razorpay",
      "stripe",
    ];

    if (
      onlineGateways.includes(payment.paymentGateway)
    ) {
      if (!payment.gatewayOrderId) {
        payment.invalidate(
          "gatewayOrderId",
          "Gateway order ID is required"
        );
      }

      if (!payment.gatewayPaymentId) {
        payment.invalidate(
          "gatewayPaymentId",
          "Gateway payment ID is required"
        );
      }

      if (
        !["webhook", "gateway_api"].includes(
          payment.verificationSource
        )
      ) {
        payment.invalidate(
          "verificationSource",
          "Online payments require gateway verification"
        );
      }
    }
  }

  /* -----------------------------------------------------
     9. Validate unpaid payment records
  ----------------------------------------------------- */

  if (
    [
      "pending",
      "processing",
      "failed",
      "cancelled",
      "expired",
      "not_required",
    ].includes(payment.paymentStatus) &&
    paidAmount !== 0
  ) {
    payment.invalidate(
      "paidAmount",
      "Unsettled payments cannot contain received funds"
    );
  }

  /* -----------------------------------------------------
     10. Validate free payments
  ----------------------------------------------------- */

  if (payment.paymentStatus === "not_required") {
    if (
      expectedAmount !== 0 ||
      paidAmount !== 0 ||
      payment.paymentGateway !== "none"
    ) {
      payment.invalidate(
        "paymentStatus",
        "Invalid zero amount payment configuration"
      );
    }
  }

  /* -----------------------------------------------------
     11. Validate partially refunded payments
  ----------------------------------------------------- */

  if (
    payment.paymentStatus === "partially_refunded"
  ) {
    if (
      refundedAmount <= 0 ||
      refundedAmount >= paidAmount
    ) {
      payment.invalidate(
        "refundedAmount",
        "Invalid partial refund amount"
      );
    }

    if (
      !["partial", "pending", "failed"].includes(
        payment.refundStatus
      )
    ) {
      payment.invalidate(
        "refundStatus",
        "Invalid partial refund status"
      );
    }

    if (!payment.refundedAt) {
      payment.invalidate(
        "refundedAt",
        "Refund completion date is required"
      );
    }
  }

  /* -----------------------------------------------------
     12. Validate fully refunded payments
  ----------------------------------------------------- */

  if (payment.paymentStatus === "refunded") {
    if (
      paidAmount <= 0 ||
      refundedAmount !== paidAmount
    ) {
      payment.invalidate(
        "refundedAmount",
        "Full refund must match the paid amount"
      );
    }

    if (payment.refundStatus !== "completed") {
      payment.invalidate(
        "refundStatus",
        "Refund must be completed"
      );
    }

    if (!payment.refundedAt) {
      payment.invalidate(
        "refundedAt",
        "Refund completion date is required"
      );
    }
  }

  if (
    refundedAmount > 0 &&
    ![
      "partially_refunded",
      "refunded",
    ].includes(payment.paymentStatus)
  ) {
    payment.invalidate(
      "paymentStatus",
      "Payment status must reflect completed refunds"
    );
  }

  /* -----------------------------------------------------
     13. Validate refund status consistency
  ----------------------------------------------------- */

  if (
    payment.refundStatus === "completed" &&
    payment.paymentStatus !== "refunded"
  ) {
    payment.invalidate(
      "refundStatus",
      "Completed refund requires refunded payment status"
    );
  }

  if (
    payment.refundStatus === "partial" &&
    payment.paymentStatus !== "partially_refunded"
  ) {
    payment.invalidate(
      "refundStatus",
      "Partial refund status is inconsistent"
    );
  }

  /* -----------------------------------------------------
     14. Synchronize transaction reference
  ----------------------------------------------------- */

  if (
    payment.gatewayPaymentId &&
    !payment.transactionId
  ) {
    payment.transactionId =
      payment.gatewayPaymentId;
  }
});

/* =========================================================
   VIRTUAL FIELDS
========================================================= */

// Check if payment has been verified and fully paid
paymentSchema.virtual("isPaid").get(function () {
  if (this.paymentVersion !== 2) {
    return this.paymentStatus === "paid";
  }

  return (
    this.paymentStatus === "paid" &&
    this.paymentVerified === true &&
    toPaise(this.paidAmount) === this.amountInPaise
  );
});

// Check if payment is fully refunded
paymentSchema.virtual("isRefunded").get(function () {
  return this.paymentStatus === "refunded";
});

// Check if payment has expired
paymentSchema.virtual("isExpired").get(function () {
  if (this.paymentStatus === "expired") {
    return true;
  }

  return (
    ["pending", "processing"].includes(
      this.paymentStatus
    ) &&
    Boolean(this.expiresAt) &&
    this.expiresAt.getTime() <= Date.now()
  );
});

// Net amount retained after completed refunds
paymentSchema.virtual("netPaidAmount").get(function () {
  // Historical paid records may not contain paidAmount
  const received =
    this.paymentVersion !== 2 &&
    this.paymentStatus === "paid"
      ? this.amount
      : this.paidAmount || 0;

  return (
    Math.max(
      0,
      toPaise(received) -
        toPaise(this.refundedAmount || 0)
    ) / 100
  );
});

// Remaining amount eligible for refund
paymentSchema.virtual("refundableAmount").get(function () {
  if (
    this.paymentVersion !== 2 ||
    !this.paymentVerified ||
    ![
      "paid",
      "partially_refunded",
    ].includes(this.paymentStatus)
  ) {
    return 0;
  }

  return this.netPaidAmount;
});

// Check if another payment attempt is required
paymentSchema.virtual("requiresPayment").get(function () {
  return (
    this.amount > 0 &&
    [
      "pending",
      "processing",
      "failed",
      "expired",
    ].includes(this.paymentStatus)
  );
});

/* =========================================================
   INSTANCE METHODS
========================================================= */

/**
 * Check whether a refund amount is eligible.
 *
 * This does not initiate a gateway refund.
 */
paymentSchema.methods.canRefund = function (
  refundAmount
) {
  if (
    !isValidMoney(refundAmount) ||
    refundAmount <= 0
  ) {
    return false;
  }

  if (this.refundStatus === "pending") {
    return false;
  }

  if (
    !this.paymentVerified ||
    ![
      "paid",
      "partially_refunded",
    ].includes(this.paymentStatus)
  ) {
    return false;
  }

  return (
    toPaise(refundAmount) <=
    toPaise(this.refundableAmount)
  );
};

/* =========================================================
   DATABASE INDEXES
========================================================= */

// Company payment history
paymentSchema.index({
  companyId: 1,
  createdAt: -1,
});

// Company payment status lookup
paymentSchema.index({
  companyId: 1,
  paymentStatus: 1,
});

// Subscription payment history
paymentSchema.index({
  subscriptionId: 1,
  createdAt: -1,
});

// Invoice payment lookup
paymentSchema.index({
  invoiceId: 1,
});

// Plan payment lookup
paymentSchema.index({
  planId: 1,
});

// Payment expiry scheduler
paymentSchema.index({
  paymentStatus: 1,
  expiresAt: 1,
});

// Refund processing lookup
paymentSchema.index({
  refundStatus: 1,
  updatedAt: 1,
});

// Prevent duplicate payment records for the same order
paymentSchema.index(
  {
    orderId: 1,
  },
  {
    unique: true,
    partialFilterExpression: {
      orderId: { $type: "objectId" },
    },
  }
);

// Prevent duplicate gateway payment transactions
paymentSchema.index(
  {
    paymentGateway: 1,
    gatewayPaymentId: 1,
  },
  {
    unique: true,
    partialFilterExpression: {
      gatewayPaymentId: { $type: "string" },
    },
  }
);

// Gateway order lookup
paymentSchema.index({
  paymentGateway: 1,
  gatewayOrderId: 1,
});

// Transaction lookup
paymentSchema.index({
  transactionId: 1,
});

// Prevent duplicate application-level payment requests
paymentSchema.index(
  {
    idempotencyKey: 1,
  },
  {
    unique: true,
    partialFilterExpression: {
      idempotencyKey: { $type: "string" },
    },
  }
);

/* =========================================================
   EXPORT MODEL
========================================================= */

module.exports = mongoose.model(
  "Payment",
  paymentSchema
);
