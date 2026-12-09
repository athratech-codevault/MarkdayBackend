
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

const isNonNegativeNumber = (value) => {
  return Number.isFinite(value) && value >= 0;
};

const moneyField = (required = false) => ({
  type: Number,
  required,
  min: 0,
  validate: {
    validator: isNonNegativeNumber,
    message: "{PATH} must be a valid non-negative amount",
  },
});

const percentageField = () => ({
  type: Number,
  default: 0,
  min: 0,
  max: 100,
  validate: {
    validator: Number.isFinite,
    message: "{PATH} must be a valid percentage",
  },
});

const toPaise = (amount) => {
  return Math.round(Number(amount) * 100);
};

/* =========================================================
   PRICING SNAPSHOT SCHEMA
========================================================= */

const pricingSnapshotSchema = new Schema(
  {
    pricingType: {
      type: String,
      enum: [
        "fixed",
        "per_employee",
        "base_plus_employee",
      ],
      required: true,
    },

    billingMonths: {
      type: Number,
      enum: [1, 12],
      required: true,
    },

    includedSeats: { type: Number, min: 0, validate: Number.isSafeInteger },
    chargeableSeats: { type: Number, min: 0, validate: Number.isSafeInteger },
    purchasedSeats: { type: Number, min: 1, validate: Number.isSafeInteger },
    employeeCount: {
      type: Number,
      required: true,
      min: 1,
      validate: {
        validator: isPositiveInteger,
        message: "Employee count must be a positive integer",
      },
    },

    minEmployees: {
      type: Number,
      default: 1,
      validate: {
        validator: isPositiveInteger,
        message: "Invalid minimum employee count",
      },
    },

    employeeLimit: {
      type: Number,
      default: null,
      validate: {
        validator: (value) =>
          value === null || isPositiveInteger(value),
        message: "Invalid employee limit",
      },
    },

    basePrice: {
      ...moneyField(),
      default: 0,
    },

    pricePerEmployee: {
      ...moneyField(),
      default: 0,
    },

    employeeCharges: {
      ...moneyField(),
      default: 0,
    },

    subtotal: moneyField(true),

    discountPercent: percentageField(),

    discountAmount: {
      ...moneyField(),
      default: 0,
    },

    taxableAmount: moneyField(true),

    gstPercent: percentageField(),

    gstAmount: {
      ...moneyField(),
      default: 0,
    },

    totalAmount: moneyField(true),

    amountInPaise: {
      type: Number,
      required: true,
      validate: {
        validator: isNonNegativeInteger,
        message: "Invalid amount in paise",
      },
    },

    monthlyEquivalent: {
      ...moneyField(),
      default: 0,
    },

    monthlySubscription: {
      ...moneyField(),
      default: 0,
    },

    yearlySubscription: {
      ...moneyField(),
      default: 0,
    },

    annualSavings: {
      ...moneyField(),
      default: 0,
    },

    annualSavingsPercent: percentageField(),

    isFreePlan: {
      type: Boolean,
      default: false,
    },

    requiresPayment: {
      type: Boolean,
      required: true,
    },

    calculatedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    _id: false,
  }
);

/* =========================================================
   SUBSCRIPTION SCHEMA
========================================================= */

const subscriptionSchema = new Schema(
  {
    /* -----------------------------------------------------
       COMPANY AND PLAN DETAILS
    ----------------------------------------------------- */

    companyId: {
      type: Schema.Types.ObjectId,
      ref: "Company",
      required: true,
      index: true,
      immutable: true,
    },

    planId: {
      type: Schema.Types.ObjectId,
      ref: "Plan",
      required: true,
    },

    planName: {
      type: String,
      trim: true,
      default: null,
    },

    // Order responsible for creating this subscription
    orderId: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      default: null,
      immutable: true,
    },

    invoiceId: {
      type: Schema.Types.ObjectId,
      ref: "Invoice",
      default: null,
    },

    // Previous subscription in case of renewal or upgrade
    previousSubscriptionId: {
      type: Schema.Types.ObjectId,
      ref: "Subscription",
      default: null,
    },

    /* -----------------------------------------------------
       BILLING CONFIGURATION
    ----------------------------------------------------- */

    billingCycle: {
      type: String,
      enum: ["monthly", "yearly"],
      default: "monthly",
      required: true,
    },

    currency: {
      type: String,
      enum: ["INR"],
      uppercase: true,
      default: "INR",
      required: true,
    },

    /* -----------------------------------------------------
       EMPLOYEE SEAT MANAGEMENT
    ----------------------------------------------------- */

    // Total employee seats purchased by the company
    purchasedSeats: { type: Number, min: 1, validate: Number.isSafeInteger },
    employeeCount: {
      type: Number,
      min: 1,

      required: function () {
        return this.isNew;
      },

      validate: {
        validator: isPositiveInteger,
        message: "Employee count must be a positive integer",
      },
    },

    // Per-employee price for the selected billing cycle
    pricePerEmployee: {
      ...moneyField(),
      default: 0,
    },

    /* -----------------------------------------------------
       SUBSCRIPTION AMOUNT
    ----------------------------------------------------- */

    // Final subscription amount in rupees
    amount: {
      ...moneyField(true),
      default: 0,
    },

    // Final subscription amount in paise
    amountInPaise: {
      type: Number,

      required: function () {
        return this.isNew;
      },

      validate: {
        validator: isNonNegativeInteger,
        message: "Amount in paise must be a non-negative integer",
      },
    },

    /* -----------------------------------------------------
       PRICING SNAPSHOT
    ----------------------------------------------------- */

    pricingSnapshot: {
      type: pricingSnapshotSchema,

      required: function () {
        return this.isNew;
      },

      default: undefined,
    },

    pricingVersion: {
      type: Number,
      enum: [1, 2],

      default: function () {
        return this.isNew ? 2 : undefined;
      },
    },

    /* -----------------------------------------------------
       SUBSCRIPTION VALIDITY
    ----------------------------------------------------- */

    startDate: {
      type: Date,
      default: Date.now,
      required: true,
    },

    endDate: {
      type: Date,
      required: true,
    },

    activatedAt: {
      type: Date,
      default: null,
    },

    expiredAt: {
      type: Date,
      default: null,
    },

    /* -----------------------------------------------------
       RENEWAL CONFIGURATION
    ----------------------------------------------------- */

    nextBillingDate: {
      type: Date,
      default: null,
    },

    autoRenew: {
      type: Boolean,
      default: false,
    },

    renewalCount: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "Invalid renewal count",
      },
    },

    lastRenewedAt: {
      type: Date,
      default: null,
    },

    cancelAtPeriodEnd: {
      type: Boolean,
      default: false,
    },

    /* -----------------------------------------------------
       PAYMENT GATEWAY
    ----------------------------------------------------- */

    gateway: {
      type: String,
      enum: [
        "cashfree",
        "razorpay",
        "stripe",
        "manual",
        "development",
        "none",
        null,
      ],
      default: null,
    },

    gatewaySubscriptionId: {
      type: String,
      trim: true,
      default: null,
    },

    gatewayCustomerId: {
      type: String,
      trim: true,
      default: null,
    },

    gatewayPaymentId: {
      type: String,
      trim: true,
      default: null,
    },

    /* -----------------------------------------------------
       SUBSCRIPTION STATUS
    ----------------------------------------------------- */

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
      required: true,
    },

    /* -----------------------------------------------------
       PAYMENT STATUS
    ----------------------------------------------------- */

    paymentStatus: {
      type: String,
      enum: [
        "pending",
        "paid",
        "failed",
        "refunded",
        "not_required",
      ],
      default: "pending",
      required: true,
    },

    paidAmount: {
      ...moneyField(),
      default: 0,
    },

    lastPaymentAt: {
      type: Date,
      default: null,
    },

    /* -----------------------------------------------------
       SUBSCRIPTION SOURCE
    ----------------------------------------------------- */

    source: {
      type: String,
      enum: [
        "FREE_TRIAL",
        "SIGNUP",
        "UPGRADE",
        "DOWNGRADE",
        "AUTORENEW",
        "RENEWAL",
        "ADMIN",
      ],
      default: "SIGNUP",
    },

    /* -----------------------------------------------------
       FREE TRIAL
    ----------------------------------------------------- */

    isTrial: {
      type: Boolean,
      default: false,
    },

    trialStartDate: {
      type: Date,
      default: null,
    },

    trialEndDate: {
      type: Date,
      default: null,
    },

    /* -----------------------------------------------------
       RENEWAL REMINDERS
    ----------------------------------------------------- */

    renewalReminderSent: {
      type: Boolean,
      default: false,
    },

    renewalReminderSentAt: {
      type: Date,
      default: null,
    },

    /* -----------------------------------------------------
       FAILED PAYMENT AND GRACE PERIOD
    ----------------------------------------------------- */

    failureCount: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "Invalid failure count",
      },
    },

    lastPaymentFailedAt: {
      type: Date,
      default: null,
    },

    gracePeriodEnd: {
      type: Date,
      default: null,
    },

    overdueDays: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator: isNonNegativeInteger,
        message: "Invalid overdue days",
      },
    },

    /* -----------------------------------------------------
       CANCELLATION DETAILS
    ----------------------------------------------------- */

    cancelledAt: {
      type: Date,
      default: null,
    },

    cancelledBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    cancellationReason: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: null,
    },

    /* -----------------------------------------------------
       SUSPENSION DETAILS
    ----------------------------------------------------- */

    suspendedAt: {
      type: Date,
      default: null,
    },

    suspensionReason: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: null,
    },

    /* -----------------------------------------------------
       ADDITIONAL INFORMATION
    ----------------------------------------------------- */

    remarks: {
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
   SUBSCRIPTION VALIDATION MIDDLEWARE
========================================================= */

subscriptionSchema.pre("validate", function () {
  const subscription = this;

  /* -----------------------------------------------------
     1. Validate subscription dates
  ----------------------------------------------------- */

  if (
    subscription.startDate &&
    subscription.endDate &&
    subscription.endDate <= subscription.startDate
  ) {
    subscription.invalidate(
      "endDate",
      "End date must be greater than start date"
    );
  }

  if (
    subscription.nextBillingDate &&
    subscription.startDate &&
    subscription.nextBillingDate < subscription.startDate
  ) {
    subscription.invalidate(
      "nextBillingDate",
      "Next billing date cannot be before start date"
    );
  }

  if (
    subscription.gracePeriodEnd &&
    subscription.endDate &&
    subscription.gracePeriodEnd < subscription.endDate
  ) {
    subscription.invalidate(
      "gracePeriodEnd",
      "Grace period cannot end before subscription expiry"
    );
  }

  /* -----------------------------------------------------
     2. Legacy subscription compatibility
  ----------------------------------------------------- */

  if (!subscription.pricingSnapshot) {
    if (subscription.isNew) {
      subscription.invalidate(
        "pricingSnapshot",
        "Pricing snapshot is required for new subscriptions"
      );
    }

    return;
  }

  const pricing = subscription.pricingSnapshot;

  /* -----------------------------------------------------
     3. Validate employee capacity
  ----------------------------------------------------- */

  if (subscription.employeeCount !== pricing.employeeCount) {
    subscription.invalidate(
      "employeeCount",
      "Employee count does not match pricing snapshot"
    );
  }

  if (pricing.employeeCount < pricing.minEmployees) {
    subscription.invalidate(
      "employeeCount",
      `Minimum ${pricing.minEmployees} employees required`
    );
  }

  if (
    pricing.employeeLimit !== null &&
    pricing.employeeLimit !== undefined &&
    pricing.employeeCount > pricing.employeeLimit
  ) {
    subscription.invalidate(
      "employeeCount",
      "Employee count exceeds plan limit"
    );
  }

  /* -----------------------------------------------------
     4. Validate billing cycle
  ----------------------------------------------------- */

  const expectedBillingMonths =
    subscription.billingCycle === "yearly" ? 12 : 1;

  if (pricing.billingMonths !== expectedBillingMonths) {
    subscription.invalidate(
      "billingCycle",
      "Billing cycle does not match pricing snapshot"
    );
  }

  /* -----------------------------------------------------
     5. Validate employee pricing
  ----------------------------------------------------- */

  if (
    toPaise(subscription.pricePerEmployee) !==
    toPaise(pricing.pricePerEmployee)
  ) {
    subscription.invalidate(
      "pricePerEmployee",
      "Employee price does not match pricing snapshot"
    );
  }

  const expectedEmployeeCharges =
    toPaise(pricing.pricePerEmployee) *
    Math.max(0, pricing.employeeCount - (pricing.includedSeats ?? 0));

  if (
    !Number.isSafeInteger(expectedEmployeeCharges) ||
    toPaise(pricing.employeeCharges) !==
      expectedEmployeeCharges
  ) {
    subscription.invalidate(
      "pricingSnapshot.employeeCharges",
      "Invalid employee charges"
    );
  }

  /* -----------------------------------------------------
     6. Validate subtotal
  ----------------------------------------------------- */

  const expectedSubtotal =
    toPaise(pricing.basePrice) +
    expectedEmployeeCharges;

  if (
    !Number.isSafeInteger(expectedSubtotal) ||
    toPaise(pricing.subtotal) !== expectedSubtotal
  ) {
    subscription.invalidate(
      "pricingSnapshot.subtotal",
      "Invalid subtotal"
    );
  }

  /* -----------------------------------------------------
     7. Validate discount
  ----------------------------------------------------- */

  const expectedDiscount = Math.round(
    (expectedSubtotal * pricing.discountPercent) / 100
  );

  if (
    toPaise(pricing.discountAmount) !== expectedDiscount
  ) {
    subscription.invalidate(
      "pricingSnapshot.discountAmount",
      "Invalid discount amount"
    );
  }

  /* -----------------------------------------------------
     8. Validate taxable amount
  ----------------------------------------------------- */

  const expectedTaxableAmount =
    expectedSubtotal - expectedDiscount;

  if (
    toPaise(pricing.taxableAmount) !==
    expectedTaxableAmount
  ) {
    subscription.invalidate(
      "pricingSnapshot.taxableAmount",
      "Invalid taxable amount"
    );
  }

  /* -----------------------------------------------------
     9. Validate GST
  ----------------------------------------------------- */

  const expectedGstAmount = Math.round(
    (expectedTaxableAmount * pricing.gstPercent) / 100
  );

  if (
    toPaise(pricing.gstAmount) !== expectedGstAmount
  ) {
    subscription.invalidate(
      "pricingSnapshot.gstAmount",
      "Invalid GST amount"
    );
  }

  /* -----------------------------------------------------
     10. Validate final amount
  ----------------------------------------------------- */

  const expectedTotal =
    expectedTaxableAmount + expectedGstAmount;

  if (
    !Number.isSafeInteger(expectedTotal) ||
    expectedTotal < 0
  ) {
    subscription.invalidate(
      "amount",
      "Invalid calculated subscription amount"
    );
  }

  if (toPaise(pricing.totalAmount) !== expectedTotal) {
    subscription.invalidate(
      "pricingSnapshot.totalAmount",
      "Pricing snapshot total amount is invalid"
    );
  }

  if (toPaise(subscription.amount) !== expectedTotal) {
    subscription.invalidate(
      "amount",
      "Subscription amount does not match pricing snapshot"
    );
  }

  if (subscription.amountInPaise !== expectedTotal) {
    subscription.invalidate(
      "amountInPaise",
      "Subscription amount in paise is invalid"
    );
  }

  if (pricing.amountInPaise !== expectedTotal) {
    subscription.invalidate(
      "pricingSnapshot.amountInPaise",
      "Pricing snapshot amount in paise is invalid"
    );
  }

  if (pricing.requiresPayment !== (expectedTotal > 0)) {
    subscription.invalidate(
      "pricingSnapshot.requiresPayment",
      "Invalid payment requirement"
    );
  }

  if (pricing.isFreePlan !== (expectedSubtotal === 0)) {
    subscription.invalidate(
      "pricingSnapshot.isFreePlan",
      "Invalid free plan configuration"
    );
  }

  /* -----------------------------------------------------
     11. Validate payment status
  ----------------------------------------------------- */

  if (
    subscription.paymentStatus === "not_required" &&
    expectedTotal > 0
  ) {
    subscription.invalidate(
      "paymentStatus",
      "Paid subscriptions require payment"
    );
  }

  if (subscription.paymentStatus === "paid") {
    if (toPaise(subscription.paidAmount) !== expectedTotal) {
      subscription.invalidate(
        "paidAmount",
        "Paid amount does not match subscription amount"
      );
    }
  }

  /* -----------------------------------------------------
     12. Validate active subscription
  ----------------------------------------------------- */

  const isActiveStatus = [
    "active",
    "expiring",
  ].includes(subscription.status);

  if (isActiveStatus && expectedTotal > 0) {
    if (subscription.paymentStatus !== "paid") {
      subscription.invalidate(
        "paymentStatus",
        "Payment must be completed before activation"
      );
    }

    if (!subscription.lastPaymentAt) {
      subscription.invalidate(
        "lastPaymentAt",
        "Payment completion date is required"
      );
    }

    if (!subscription.orderId) {
      subscription.invalidate(
        "orderId",
        "A paid subscription requires an order reference"
      );
    }
  }

  if (isActiveStatus && expectedTotal === 0) {
    if (
      !["not_required", "paid"].includes(
        subscription.paymentStatus
      )
    ) {
      subscription.invalidate(
        "paymentStatus",
        "Invalid free subscription payment status"
      );
    }
  }

  /* -----------------------------------------------------
     13. Validate free trial
  ----------------------------------------------------- */

  if (
    subscription.isTrial ||
    subscription.source === "FREE_TRIAL"
  ) {
    if (expectedTotal !== 0) {
      subscription.invalidate(
        "amount",
        "Free trial amount must be zero"
      );
    }

    if (!subscription.trialStartDate) {
      subscription.invalidate(
        "trialStartDate",
        "Trial start date is required"
      );
    }

    if (!subscription.trialEndDate) {
      subscription.invalidate(
        "trialEndDate",
        "Trial end date is required"
      );
    }

    if (
      subscription.trialStartDate &&
      subscription.trialEndDate &&
      subscription.trialEndDate <=
        subscription.trialStartDate
    ) {
      subscription.invalidate(
        "trialEndDate",
        "Trial end date must be after trial start date"
      );
    }

    if (
      subscription.trialEndDate &&
      subscription.endDate &&
      subscription.trialEndDate > subscription.endDate
    ) {
      subscription.invalidate(
        "trialEndDate",
        "Trial cannot exceed subscription validity"
      );
    }
  }
});

/* =========================================================
   VIRTUAL FIELDS
========================================================= */

// Purchased employee seat capacity
subscriptionSchema.virtual("employeeCapacity").get(function () {
  return this.purchasedSeats ?? this.pricingSnapshot?.purchasedSeats ?? this.employeeCount ?? null;
});

// Remaining subscription days
subscriptionSchema.virtual("remainingDays").get(function () {
  if (!this.endDate) {
    return 0;
  }

  const difference =
    this.endDate.getTime() - Date.now();

  return Math.max(
    0,
    Math.ceil(difference / (1000 * 60 * 60 * 24))
  );
});

// Check subscription expiry by date
subscriptionSchema.virtual("isExpired").get(function () {
  return (
    this.status === "expired" ||
    Boolean(
      this.endDate &&
      this.endDate.getTime() <= Date.now()
    )
  );
});

// Check whether subscription is currently usable
subscriptionSchema.virtual("isActive").get(function () {
  const now = Date.now();

  return (
    ["active", "expiring"].includes(this.status) &&
    Boolean(this.startDate) &&
    Boolean(this.endDate) &&
    this.startDate.getTime() <= now &&
    this.endDate.getTime() > now &&
    (
      this.paymentStatus === "paid" ||
      (
        this.amount === 0 &&
        this.paymentStatus === "not_required"
      )
    )
  );
});

// Check if grace period is currently valid
subscriptionSchema.virtual("isInGracePeriod").get(function () {
  if (!this.endDate || !this.gracePeriodEnd) {
    return false;
  }

  const now = Date.now();

  return (
    ["active", "expiring", "expired"].includes(this.status) &&
    this.endDate.getTime() <= now &&
    this.gracePeriodEnd.getTime() > now
  );
});

// Check if subscription requires payment
subscriptionSchema.virtual("requiresPayment").get(function () {
  return this.amount > 0;
});

/* =========================================================
   INSTANCE METHODS
========================================================= */

/**
 * Check whether another employee can be added.
 *
 * currentEmployeeCount must come from a trusted
 * backend database query.
 */
subscriptionSchema.methods.canAddEmployee = function (
  currentEmployeeCount,
  employeesToAdd = 1
) {
  if (!this.isActive) {
    return false;
  }

  if (!isNonNegativeInteger(currentEmployeeCount)) {
    return false;
  }

  if (!isPositiveInteger(employeesToAdd)) {
    return false;
  }

  if (!isPositiveInteger(this.employeeCapacity)) {
    return false;
  }

  const projectedCount =
    currentEmployeeCount + employeesToAdd;

  return (
    Number.isSafeInteger(projectedCount) &&
    projectedCount <= this.employeeCapacity
  );
};

/**
 * Calculate remaining employee seats.
 */
subscriptionSchema.methods.getAvailableSeats = function (
  currentEmployeeCount
) {
  if (!isNonNegativeInteger(currentEmployeeCount)) {
    throw new Error("Invalid current employee count");
  }

  if (!isPositiveInteger(this.employeeCapacity)) {
    throw new Error(
      "Subscription employee capacity is not configured"
    );
  }

  return Math.max(
    0,
    this.employeeCapacity - currentEmployeeCount
  );
};

/**
 * Check whether a renewal is due.
 */
subscriptionSchema.methods.isRenewalDue = function () {
  if (
    !this.autoRenew ||
    this.cancelAtPeriodEnd ||
    !this.nextBillingDate ||
    !["active", "expiring", "expired"].includes(this.status)
  ) {
    return false;
  }

  return this.nextBillingDate.getTime() <= Date.now();
};

/* =========================================================
   DATABASE INDEXES
========================================================= */

// Company subscription lookup
subscriptionSchema.index({
  companyId: 1,
  status: 1,
});

// Company subscription history
subscriptionSchema.index({
  companyId: 1,
  createdAt: -1,
});

// Subscription expiry lookup
subscriptionSchema.index({
  endDate: 1,
});

// Renewal lookup
subscriptionSchema.index({
  nextBillingDate: 1,
});

// Auto-renewal scheduler
subscriptionSchema.index({
  autoRenew: 1,
  status: 1,
  nextBillingDate: 1,
});

// Expiry scheduler
subscriptionSchema.index({
  status: 1,
  endDate: 1,
});

// Grace period scheduler
subscriptionSchema.index({
  status: 1,
  gracePeriodEnd: 1,
});

// Invoice lookup
subscriptionSchema.index({
  invoiceId: 1,
});

// Previous subscription lookup
subscriptionSchema.index({
  previousSubscriptionId: 1,
});

// Prevent duplicate subscription creation
// from the same payment order
subscriptionSchema.index(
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

// Gateway mandate lookup
subscriptionSchema.index({
  gateway: 1,
  gatewaySubscriptionId: 1,
});

/* =========================================================
   EXPORT MODEL
========================================================= */

module.exports = mongoose.model(
  "Subscription",
  subscriptionSchema
);
