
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
   BILLING ADDRESS SNAPSHOT
========================================================= */

const billingDetailsSchema = new Schema(
  {
    companyName: {
      type: String,
      trim: true,
      default: "",
    },

    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: "",
    },

    phone: {
      type: String,
      trim: true,
      default: "",
    },

    gstNumber: {
      type: String,
      trim: true,
      uppercase: true,
      default: "",
    },

    address: {
      type: String,
      trim: true,
      default: "",
    },

    city: {
      type: String,
      trim: true,
      default: "",
    },

    state: {
      type: String,
      trim: true,
      default: "",
    },

    postalCode: {
      type: String,
      trim: true,
      default: "",
    },

    country: {
      type: String,
      trim: true,
      default: "India",
    },
  },
  {
    _id: false,
  }
);

/* =========================================================
   INVOICE SCHEMA
========================================================= */

const invoiceSchema = new Schema(
  {
    additionalSeats: {type:Number,min:1,validate:Number.isSafeInteger},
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
    },

    planId: {
      type: Schema.Types.ObjectId,
      ref: "Plan",
      default: null,
      immutable: true,
    },

    /* -----------------------------------------------------
       INVOICE INFORMATION
    ----------------------------------------------------- */

    invoiceNumber: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      immutable: true,
    },

    type: {
      type: String,
      enum: [
        "purchase",
        "renewal",
        "due",
        "upgrade",
        "downgrade",
        "additional_seats",
      ],
      default: "purchase",
      required: true,
    },

    planName: {
      type: String,
      required: true,
      trim: true,
      immutable: true,
    },

    /* -----------------------------------------------------
       BILLING CONFIGURATION
    ----------------------------------------------------- */

    billingCycle: {
      type: String,
      enum: ["monthly", "yearly"],
      required: true,
      immutable: true,
    },

    currency: {
      type: String,
      enum: ["INR"],
      uppercase: true,
      default: "INR",
      required: true,
      immutable: true,
    },

    /* -----------------------------------------------------
       EMPLOYEE BASED PRICING
    ----------------------------------------------------- */

    // Number of employee seats being billed
    purchasedSeats: { type: Number, min: 1, validate: Number.isSafeInteger },
    employeeCount: {
      type: Number,
      min: 1,
      immutable: true,

      required: function () {
        return this.isNew && this.type !== "due";
      },

      validate: {
        validator: isPositiveInteger,
        message: "Employee count must be a positive integer",
      },
    },

    // Employee rate for the selected billing cycle
    pricePerEmployee: {
      ...moneyField(),
      default: 0,
      immutable: true,
    },

    // Fixed platform subscription charge
    basePrice: {
      ...moneyField(),
      default: 0,
      immutable: true,
    },

    // Employee count × price per employee
    employeeCharges: {
      ...moneyField(),
      default: 0,
      immutable: true,
    },

    /* -----------------------------------------------------
       INVOICE AMOUNT
    ----------------------------------------------------- */

    // Original amount before discount, tax and late fee
    amount: {
      ...moneyField(true),
      default: 0,
      immutable: true,
    },

    // Late fee, if applicable
    lateFee: {
      ...moneyField(),
      default: 0,
      immutable: true,
    },

    // Discount amount in rupees
    discount: {
      ...moneyField(),
      default: 0,
      immutable: true,
    },

    discountPercent: {
      ...percentageField(),
      immutable: true,
    },

    // Amount after discount and before GST
    taxableAmount: {
      ...moneyField(),
      immutable: true,
    },

    // GST percentage
    gstPercent: {
      ...percentageField(),
      immutable: true,
    },

    // GST amount in rupees
    tax: {
      ...moneyField(),
      default: 0,
      immutable: true,
    },

    // Final invoice amount in rupees
    totalAmount: {
      ...moneyField(true),
      default: 0,
      immutable: true,
    },

    // Final invoice amount in paise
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

    /* -----------------------------------------------------
       PRICING SNAPSHOT
    ----------------------------------------------------- */

    // Original pricing copied from the payment order
    pricingSnapshot: {
      type: pricingSnapshotSchema,
      immutable: true,
      default: undefined,

      required: function () {
        return this.isNew && this.type !== "due";
      },
    },

    pricingVersion: {
      type: Number,
      enum: [1, 2],
      immutable: true,

      default: function () {
        return this.isNew ? 2 : undefined;
      },
    },

    /* -----------------------------------------------------
       CUSTOMER BILLING DETAILS
    ----------------------------------------------------- */

    // Preserves company details at invoice generation time
    billingDetails: {
      type: billingDetailsSchema,
      default: undefined,
      immutable: true,
    },

    /* -----------------------------------------------------
       PAYMENT INFORMATION
    ----------------------------------------------------- */

    paymentStatus: {
      type: String,
      enum: [
        "pending",
        "paid",
        "failed",
        "overdue",
        "partially_paid",
        "refunded",
        "cancelled",
        "not_required",
      ],
      default: "pending",
      required: true,
    },

    paymentMethod: {
      type: String,
      trim: true,
      default: "",
    },

    gateway: {
      type: String,
      enum: [
        "cashfree",
        "razorpay",
        "stripe",
        "development",
        "manual",
        "none",
        null,
      ],
      default: null,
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

    // Preserved for existing payment integrations
    transactionId: {
      type: String,
      trim: true,
      default: "",
    },

    paidAmount: {
      ...moneyField(),
      default: 0,
    },

    refundedAmount: {
      ...moneyField(),
      default: 0,
    },

    paymentVerified: {
      type: Boolean,
      default: false,
    },

    verifiedAt: {
      type: Date,
      default: null,
    },

    /* -----------------------------------------------------
       BILLING PERIOD
    ----------------------------------------------------- */

    billingPeriodStart: {
      type: Date,
      default: null,
      immutable: true,
    },

    billingPeriodEnd: {
      type: Date,
      default: null,
      immutable: true,
    },

    /* -----------------------------------------------------
       INVOICE DATES
    ----------------------------------------------------- */

    invoiceDate: {
      type: Date,
      default: Date.now,
      required: true,
      immutable: true,
    },

    dueDate: {
      type: Date,
      default: null,
    },

    paidAt: {
      type: Date,
      default: null,
    },

    refundedAt: {
      type: Date,
      default: null,
    },

    cancelledAt: {
      type: Date,
      default: null,
    },

    /* -----------------------------------------------------
       PDF INFORMATION
    ----------------------------------------------------- */

    pdfUrl: {
      type: String,
      trim: true,
      default: "",
    },

    pdfGeneratedAt: {
      type: Date,
      default: null,
    },

    pdfStatus: {
      type: String,
      enum: [
        "pending",
        "generated",
        "failed",
      ],
      default: "pending",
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

    failureReason: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: null,
    },

    cancellationReason: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: null,
    },
  },
  {
    timestamps: true,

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
   INVOICE VALIDATION MIDDLEWARE
========================================================= */

invoiceSchema.pre("validate", function () {
  const invoice = this;

  /* -----------------------------------------------------
     1. Validate invoice dates
  ----------------------------------------------------- */

  if (
    invoice.dueDate &&
    invoice.invoiceDate &&
    invoice.dueDate < invoice.invoiceDate
  ) {
    invoice.invalidate(
      "dueDate",
      "Due date cannot be before invoice date"
    );
  }

  if (
    invoice.billingPeriodStart &&
    invoice.billingPeriodEnd &&
    invoice.billingPeriodEnd <= invoice.billingPeriodStart
  ) {
    invoice.invalidate(
      "billingPeriodEnd",
      "Billing period end must be after billing period start"
    );
  }

  /* -----------------------------------------------------
     2. Legacy invoice compatibility
  ----------------------------------------------------- */

  const isLegacyInvoice =
    !invoice.isNew &&
    !invoice.pricingSnapshot &&
    invoice.pricingVersion !== 2;

  if (isLegacyInvoice) {
    return;
  }

  /* -----------------------------------------------------
     3. Convert monetary amounts to paise
  ----------------------------------------------------- */

  const amount = toPaise(invoice.amount);

  const discount = toPaise(invoice.discount);

  const tax = toPaise(invoice.tax);

  const lateFee = toPaise(invoice.lateFee);

  const paidAmount = toPaise(invoice.paidAmount);

  const refundedAmount = toPaise(
    invoice.refundedAmount
  );

  /* -----------------------------------------------------
     4. Validate discount
  ----------------------------------------------------- */

  if (discount > amount) {
    invoice.invalidate(
      "discount",
      "Discount cannot exceed invoice amount"
    );
  }

  /* -----------------------------------------------------
     5. Calculate taxable amount
  ----------------------------------------------------- */

  const expectedTaxableAmount = amount - discount;

  if (
    invoice.taxableAmount === undefined ||
    invoice.taxableAmount === null
  ) {
    invoice.taxableAmount =
      expectedTaxableAmount / 100;
  }

  if (
    toPaise(invoice.taxableAmount) !==
    expectedTaxableAmount
  ) {
    invoice.invalidate(
      "taxableAmount",
      "Invalid taxable amount"
    );
  }

  /* -----------------------------------------------------
     6. Validate final invoice amount
  ----------------------------------------------------- */

  const expectedTotal =
    amount - discount + tax + lateFee;

  if (
    !Number.isSafeInteger(expectedTotal) ||
    expectedTotal < 0
  ) {
    invoice.invalidate(
      "totalAmount",
      "Invalid calculated invoice amount"
    );
  }

  if (
    toPaise(invoice.totalAmount) !== expectedTotal
  ) {
    invoice.invalidate(
      "totalAmount",
      "Invoice total calculation mismatch"
    );
  }

  if (invoice.amountInPaise !== expectedTotal) {
    invoice.invalidate(
      "amountInPaise",
      "Invoice amount in paise does not match total"
    );
  }

  /* -----------------------------------------------------
     7. Validate pricing snapshot
  ----------------------------------------------------- */

  if (invoice.pricingSnapshot) {
    const pricing = invoice.pricingSnapshot;

    if (
      invoice.employeeCount !== pricing.employeeCount
    ) {
      invoice.invalidate(
        "employeeCount",
        "Employee count does not match pricing snapshot"
      );
    }

    if (
      pricing.employeeCount < pricing.minEmployees
    ) {
      invoice.invalidate(
        "employeeCount",
        "Employee count is below the plan minimum"
      );
    }

    if (
      pricing.employeeLimit !== null &&
      pricing.employeeLimit !== undefined &&
      pricing.employeeCount > pricing.employeeLimit
    ) {
      invoice.invalidate(
        "employeeCount",
        "Employee count exceeds the plan limit"
      );
    }

    const expectedBillingMonths =
      invoice.billingCycle === "yearly" ? 12 : 1;

    if (
      pricing.billingMonths !== expectedBillingMonths
    ) {
      invoice.invalidate(
        "billingCycle",
        "Billing cycle does not match pricing snapshot"
      );
    }

    if (
      toPaise(invoice.pricePerEmployee) !==
      toPaise(pricing.pricePerEmployee)
    ) {
      invoice.invalidate(
        "pricePerEmployee",
        "Employee rate does not match pricing snapshot"
      );
    }

    if (
      toPaise(invoice.basePrice) !==
      toPaise(pricing.basePrice)
    ) {
      invoice.invalidate(
        "basePrice",
        "Base price does not match pricing snapshot"
      );
    }

    const expectedEmployeeCharges =
      toPaise(pricing.pricePerEmployee) *
      Math.max(0, pricing.employeeCount - (pricing.includedSeats ?? 0));

    if (
      !Number.isSafeInteger(expectedEmployeeCharges) ||
      toPaise(pricing.employeeCharges) !==
        expectedEmployeeCharges ||
      toPaise(invoice.employeeCharges) !==
        expectedEmployeeCharges
    ) {
      invoice.invalidate(
        "employeeCharges",
        "Employee charges calculation mismatch"
      );
    }

    const expectedSubtotal =
      toPaise(pricing.basePrice) +
      expectedEmployeeCharges;

    if (
      !Number.isSafeInteger(expectedSubtotal) ||
      amount !== expectedSubtotal ||
      toPaise(pricing.subtotal) !== expectedSubtotal
    ) {
      invoice.invalidate(
        "amount",
        "Invoice amount does not match pricing subtotal"
      );
    }

    const expectedDiscount = Math.round(
      (expectedSubtotal * pricing.discountPercent) / 100
    );

    if (
      discount !== expectedDiscount ||
      toPaise(pricing.discountAmount) !== expectedDiscount
    ) {
      invoice.invalidate(
        "discount",
        "Discount does not match pricing snapshot"
      );
    }

    if (
      invoice.discountPercent !== pricing.discountPercent
    ) {
      invoice.invalidate(
        "discountPercent",
        "Discount percentage mismatch"
      );
    }

    const expectedSnapshotTaxable =
      expectedSubtotal - expectedDiscount;

    if (
      toPaise(pricing.taxableAmount) !==
      expectedSnapshotTaxable
    ) {
      invoice.invalidate(
        "pricingSnapshot.taxableAmount",
        "Invalid pricing snapshot taxable amount"
      );
    }

    const expectedTax = Math.round(
      (expectedSnapshotTaxable * pricing.gstPercent) / 100
    );

    if (
      tax !== expectedTax ||
      toPaise(pricing.gstAmount) !== expectedTax
    ) {
      invoice.invalidate(
        "tax",
        "GST amount does not match pricing snapshot"
      );
    }

    if (invoice.gstPercent !== pricing.gstPercent) {
      invoice.invalidate(
        "gstPercent",
        "GST percentage mismatch"
      );
    }

    const expectedSnapshotTotal =
      expectedSnapshotTaxable + expectedTax;

    if (
      !Number.isSafeInteger(expectedSnapshotTotal) ||
      toPaise(pricing.totalAmount) !==
        expectedSnapshotTotal ||
      pricing.amountInPaise !== expectedSnapshotTotal
    ) {
      invoice.invalidate(
        "pricingSnapshot.totalAmount",
        "Invalid pricing snapshot total"
      );
    }

    if (
      expectedTotal !== expectedSnapshotTotal + lateFee
    ) {
      invoice.invalidate(
        "totalAmount",
        "Invoice total does not match pricing snapshot"
      );
    }

    if (
      pricing.requiresPayment !==
      (expectedSnapshotTotal > 0)
    ) {
      invoice.invalidate(
        "pricingSnapshot.requiresPayment",
        "Invalid payment requirement"
      );
    }

    if (
      pricing.isFreePlan !== (expectedSubtotal === 0)
    ) {
      invoice.invalidate(
        "pricingSnapshot.isFreePlan",
        "Invalid free plan configuration"
      );
    }
  }

  /* -----------------------------------------------------
     8. Validate payment amounts
  ----------------------------------------------------- */

  if (paidAmount > expectedTotal) {
    invoice.invalidate(
      "paidAmount",
      "Paid amount cannot exceed invoice total"
    );
  }

  if (refundedAmount > paidAmount) {
    invoice.invalidate(
      "refundedAmount",
      "Refunded amount cannot exceed paid amount"
    );
  }

  /* -----------------------------------------------------
     9. Validate successful payment
  ----------------------------------------------------- */

  if (invoice.paymentStatus === "paid") {
    if (paidAmount !== expectedTotal) {
      invoice.invalidate(
        "paidAmount",
        "Paid amount must match invoice total"
      );
    }

    if (expectedTotal > 0) {
      if (!invoice.paidAt) {
        invoice.invalidate(
          "paidAt",
          "Payment completion date is required"
        );
      }

      if (!invoice.paymentVerified) {
        invoice.invalidate(
          "paymentVerified",
          "Payment must be verified"
        );
      }

      if (!invoice.verifiedAt) {
        invoice.invalidate(
          "verifiedAt",
          "Payment verification date is required"
        );
      }
    }
  }

  /* -----------------------------------------------------
     10. Validate partial payment
  ----------------------------------------------------- */

  if (invoice.paymentStatus === "partially_paid") {
    if (
      paidAmount <= 0 ||
      paidAmount >= expectedTotal
    ) {
      invoice.invalidate(
        "paidAmount",
        "Invalid partial payment amount"
      );
    }

    if (!invoice.paymentVerified || !invoice.verifiedAt) {
      invoice.invalidate(
        "paymentVerified",
        "Partial payment must be verified"
      );
    }
  }

  /* -----------------------------------------------------
     11. Validate free invoices
  ----------------------------------------------------- */

  if (
    invoice.paymentStatus === "not_required" &&
    expectedTotal !== 0
  ) {
    invoice.invalidate(
      "paymentStatus",
      "Non-zero invoices require payment"
    );
  }

  /* -----------------------------------------------------
     12. Validate refunds
  ----------------------------------------------------- */

  if (invoice.paymentStatus === "refunded") {
    if (
      paidAmount <= 0 ||
      refundedAmount !== paidAmount
    ) {
      invoice.invalidate(
        "refundedAmount",
        "Fully refunded invoices require a complete refund"
      );
    }

    if (!invoice.refundedAt) {
      invoice.invalidate(
        "refundedAt",
        "Refund date is required"
      );
    }
  }

  /* -----------------------------------------------------
     13. Validate cancelled invoices
  ----------------------------------------------------- */

  if (
    invoice.paymentStatus === "cancelled" &&
    paidAmount > refundedAmount
  ) {
    invoice.invalidate(
      "paymentStatus",
      "An invoice with retained payments cannot be cancelled"
    );
  }
});

/* =========================================================
   VIRTUAL FIELDS
========================================================= */

// Outstanding original invoice amount
invoiceSchema.virtual("balanceAmount").get(function () {
  if (
    ["cancelled", "refunded", "not_required"].includes(
      this.paymentStatus
    )
  ) {
    return 0;
  }

  return (
    Math.max(
      0,
      toPaise(this.totalAmount || 0) -
        toPaise(this.paidAmount || 0)
    ) / 100
  );
});

// Net amount retained after refunds
invoiceSchema.virtual("netPaidAmount").get(function () {
  return (
    Math.max(
      0,
      toPaise(this.paidAmount || 0) -
        toPaise(this.refundedAmount || 0)
    ) / 100
  );
});

// Check whether invoice is overdue
invoiceSchema.virtual("isOverdue").get(function () {
  if (!this.dueDate) {
    return false;
  }

  return (
    [
      "pending",
      "failed",
      "overdue",
      "partially_paid",
    ].includes(this.paymentStatus) &&
    this.balanceAmount > 0 &&
    this.dueDate.getTime() < Date.now()
  );
});

// Calculate overdue days
invoiceSchema.virtual("overdueDays").get(function () {
  if (!this.isOverdue) {
    return 0;
  }

  return Math.ceil(
    (Date.now() - this.dueDate.getTime()) /
      (1000 * 60 * 60 * 24)
  );
});

// Check if invoice has been settled
invoiceSchema.virtual("isPaid").get(function () {
  return this.paymentStatus === "paid";
});

// Check whether further payment is required
invoiceSchema.virtual("requiresPayment").get(function () {
  return this.balanceAmount > 0;
});

/* =========================================================
   DATABASE INDEXES
========================================================= */

// Company invoice filtering
invoiceSchema.index({
  companyId: 1,
  paymentStatus: 1,
});

// Company invoice history
invoiceSchema.index({
  companyId: 1,
  invoiceDate: -1,
});

// Subscription invoice history
invoiceSchema.index({
  subscriptionId: 1,
  invoiceDate: -1,
});

// Plan lookup
invoiceSchema.index({
  planId: 1,
});

// Overdue invoice scheduler
invoiceSchema.index({
  paymentStatus: 1,
  dueDate: 1,
});

// PDF generation scheduler
invoiceSchema.index({
  pdfStatus: 1,
  createdAt: 1,
});

// Gateway transaction lookup
invoiceSchema.index({
  gateway: 1,
  gatewayPaymentId: 1,
});

// Prevent duplicate invoice creation for the same order
invoiceSchema.index(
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

/* =========================================================
   EXPORT MODEL
========================================================= */

module.exports = mongoose.model(
  "Invoice",
  invoiceSchema
);
