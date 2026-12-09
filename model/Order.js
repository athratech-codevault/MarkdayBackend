
"use strict";

const mongoose = require("mongoose");

const { Schema } = mongoose;

/* =========================================================
   CONSTANTS
========================================================= */

const PRICING_TYPES = [
    "fixed",
    "per_employee",
    "base_plus_employee"
];

const BILLING_CYCLES = [
    "monthly",
    "yearly"
];

const ORDER_STATUSES = [
    "CREATED",
    "PENDING",
    "SUCCESS",
    "FAILED",
    "CANCELLED",
    "EXPIRED"
];

const PAYMENT_GATEWAYS = [
    "cashfree",
    "razorpay",
    "stripe",
    "development",
    "none"
];

/* =========================================================
   REUSABLE VALIDATORS
========================================================= */

const isNonNegativeNumber = (value) => {
    return Number.isFinite(value) && value >= 0;
};

const isPositiveInteger = (value) => {
    return Number.isSafeInteger(value) && value >= 1;
};

const isNonNegativeInteger = (value) => {
    return Number.isSafeInteger(value) && value >= 0;
};

const isValidMoney = (value) => {
    if (!isNonNegativeNumber(value)) {
        return false;
    }

    const scaled = value * 100;
    const rounded = Math.round(scaled);

    return (
        Number.isSafeInteger(rounded) &&
        Math.abs(scaled - rounded) < 0.000001
    );
};

const toPaise = (value) => {
    if (!isValidMoney(value)) {
        return null;
    }

    return Math.round(value * 100);
};

const fromPaise = (value) => {
    return value / 100;
};

const normalizeGatewayId = (value) => {
    if (typeof value !== "string") {
        return value;
    }

    return value.trim() || null;
};

/* =========================================================
   SAFE MONETARY CALCULATIONS
========================================================= */

const safeAdd = (...amounts) => {
    if (!amounts.every(isNonNegativeInteger)) {
        return null;
    }

    const total = amounts.reduce(
        (sum, amount) => sum + BigInt(amount),
        0n
    );

    if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
        return null;
    }

    return Number(total);
};

const safeMultiply = (amount, quantity) => {
    if (
        !isNonNegativeInteger(amount) ||
        !isPositiveInteger(quantity)
    ) {
        return null;
    }

    const result =
        BigInt(amount) * BigInt(quantity);

    if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
        return null;
    }

    return Number(result);
};

const calculatePercentage = (
    amountInPaise,
    percentage
) => {
    if (
        !isNonNegativeInteger(amountInPaise) ||
        !isValidMoney(percentage) ||
        percentage > 100
    ) {
        return null;
    }

    const basisPoints = Math.round(
        percentage * 100
    );

    const result = (
        BigInt(amountInPaise) *
        BigInt(basisPoints) +
        5000n
    ) / 10000n;

    if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
        return null;
    }

    return Number(result);
};

/* =========================================================
   REUSABLE SCHEMA FIELDS
========================================================= */

const moneyField = (required = false) => ({
    type: Number,
    required,
    min: 0,
    validate: {
        validator: isValidMoney,
        message:
            "{PATH} must be a valid non-negative monetary amount"
    }
});

const percentageField = () => ({
    type: Number,
    default: 0,
    min: 0,
    max: 100,
    validate: {
        validator: isValidMoney,
        message:
            "{PATH} must be a valid percentage"
    }
});

const integerAmountField = (required = false) => ({
    type: Number,
    required,
    min: 0,
    validate: {
        validator: isNonNegativeInteger,
        message:
            "{PATH} must be a non-negative integer"
    }
});

const positiveIntegerField = (required = false) => ({
    type: Number,
    required,
    min: 1,
    validate: {
        validator: isPositiveInteger,
        message:
            "{PATH} must be a positive integer"
    }
});

/* =========================================================
   INTEGER PAISE SNAPSHOT SCHEMA
========================================================= */

const amountsInPaiseSchema = new Schema(
    {
        basePrice: integerAmountField(true),

        pricePerEmployee:
            integerAmountField(true),

        employeeCharges:
            integerAmountField(true),

        subtotal:
            integerAmountField(true),

        discountAmount:
            integerAmountField(),

        taxableAmount:
            integerAmountField(),

        taxAmount:
            integerAmountField(true),

        totalAmount:
            integerAmountField(true)
    },
    {
        _id: false
    }
);

/* =========================================================
   PRICING SNAPSHOT SCHEMA

   Preserves pricing at the time of order creation.

   Existing snapshot fields are retained.
========================================================= */

const pricingSnapshotSchema = new Schema(
    {
        pricingVersion: {
            type: Number,
            enum: [1, 2],
            default: 1
        },

        planId: {
            type: Schema.Types.ObjectId,
            ref: "Plan"
        },

        planName: {
            type: String,
            trim: true
        },

        pricingType: {
            type: String,
            enum: PRICING_TYPES,
            required: true
        },

        billingCycle: {
            type: String,
            enum: BILLING_CYCLES
        },

        billingMonths: {
            type: Number,
            enum: [1, 12],
            required: true
        },

        currency: {
            type: String,
            enum: ["INR"],
            default: "INR"
        },

        /* -------------------------------------------------
           EMPLOYEE CAPACITY
        ------------------------------------------------- */

    includedSeats: { type: Number, min: 0, validate: Number.isSafeInteger },
    chargeableSeats: { type: Number, min: 0, validate: Number.isSafeInteger },
        employeeCount:
            positiveIntegerField(true),

        purchasedSeats:
            positiveIntegerField(),

        minEmployees: {
            ...positiveIntegerField(),
            default: 1
        },

        employeeLimit: {
            type: Number,
            default: null,
            min: 1,
            validate: {
                validator: (value) =>
                    value === null ||
                    isPositiveInteger(value),

                message:
                    "Invalid employee limit"
            }
        },

        /* -------------------------------------------------
           BASE AND EMPLOYEE PRICING
        ------------------------------------------------- */

        basePrice: {
            ...moneyField(),
            default: 0
        },

        pricePerEmployee: {
            ...moneyField(),
            default: 0
        },

        employeeCharges: {
            ...moneyField(),
            default: 0
        },

        subtotal: moneyField(true),

        /* -------------------------------------------------
           DISCOUNT SUPPORT

           Existing discount functionality preserved.
        ------------------------------------------------- */

        discountPercent:
            percentageField(),

        discountAmount: {
            ...moneyField(),
            default: 0
        },

        taxableAmount:
            moneyField(true),

        /* -------------------------------------------------
           TAX SUPPORT

           Legacy GST fields are retained.

           New tax fields are compatible with
           calculatePlanPricing.js.
        ------------------------------------------------- */

        gstPercent:
            percentageField(),

        gstAmount: {
            ...moneyField(),
            default: 0
        },

        taxPercent: {
            type: Number,
            min: 0,
            max: 100,
            validate: {
                validator: isValidMoney,
                message:
                    "Invalid tax percentage"
            }
        },

        taxAmount:
            moneyField(),

        /* -------------------------------------------------
           FINAL PAYABLE AMOUNT
        ------------------------------------------------- */

        totalAmount:
            moneyField(true),

        amountInPaise:
            integerAmountField(true),

        amountsInPaise: {
            type: amountsInPaiseSchema,
            default: undefined
        },

        /* -------------------------------------------------
           EXISTING BILLING COMPARISON FIELDS
        ------------------------------------------------- */

        monthlyEquivalent: {
            ...moneyField(),
            default: 0
        },

        monthlySubscription: {
            ...moneyField(),
            default: 0
        },

        yearlySubscription: {
            ...moneyField(),
            default: 0
        },

        annualSavings: {
            ...moneyField(),
            default: 0
        },

        annualSavingsPercent:
            percentageField(),

        /* -------------------------------------------------
           PAYMENT FLAGS
        ------------------------------------------------- */

        isFreePlan: {
            type: Boolean,
            default: false
        },

        isFree: {
            type: Boolean
        },

        requiresPayment: {
            type: Boolean,
            required: true
        },

        calculatedAt: {
            type: Date,
            default: Date.now
        }
    },
    {
        _id: false
    }
);

/* =========================================================
   ORDER SCHEMA
========================================================= */

const orderSchema = new Schema(
    {
        orderType: {type: String, enum: ["NEW_SUBSCRIPTION", "ADD_SEATS"], default: "NEW_SUBSCRIPTION", immutable: true},
        seatChange: {type: new Schema({subscriptionId: {type: Schema.Types.ObjectId, required:true}, quantity: {type:Number, min:1, validate:Number.isSafeInteger, required:true}, periodEnd: {type:Date, required:true}, quotedAt: {type:Date, required:true}, recurringRate: {type:Number, required:true}}, {_id:false}), immutable:true},
        /* -------------------------------------------------
           COMPANY AND PLAN
        ------------------------------------------------- */

        companyId: {
            type: Schema.Types.ObjectId,
            ref: "Company",
            required: true,
            index: true,
            immutable: true
        },

        planId: {
            type: Schema.Types.ObjectId,
            ref: "Plan",
            required: true,
            immutable: true
        },

        planName: {
            type: String,
            trim: true,
            immutable: true
        },

        /* -------------------------------------------------
           BILLING CONFIGURATION
        ------------------------------------------------- */

        billingCycle: {
            type: String,
            enum: BILLING_CYCLES,
            default: "monthly",
            required: true,
            immutable: true
        },

        employeeCount: {
            ...positiveIntegerField(),
            immutable: true,

            required: function () {
                return this.isNew;
            }
        },

        purchasedSeats: {
            ...positiveIntegerField(),
            immutable: true,

            required: function () {
                return this.isNew;
            }
        },

        currency: {
            type: String,
            enum: ["INR"],
            uppercase: true,
            default: "INR",
            required: true,
            immutable: true
        },

        /* -------------------------------------------------
           PAYMENT AMOUNT

           Existing amount field remains in INR.
           amountInPaise is used for exact verification.
        ------------------------------------------------- */

        amount: {
            ...moneyField(true),
            immutable: true
        },

        amountInPaise: {
            ...integerAmountField(),
            immutable: true,

            required: function () {
                return this.isNew;
            }
        },

        /* -------------------------------------------------
           IMMUTABLE PRICING SNAPSHOT
        ------------------------------------------------- */

        pricingSnapshot: {
            type: pricingSnapshotSchema,
            immutable: true,

            required: function () {
                return this.isNew;
            },

            default: undefined
        },

        pricingVersion: {
            type: Number,
            enum: [1, 2],
            immutable: true,

            default: function () {
                return this.isNew
                    ? 1
                    : undefined;
            }
        },

        /* -------------------------------------------------
           ORDER STATUS
        ------------------------------------------------- */

        status: {
            type: String,
            enum: ORDER_STATUSES,
            default: "CREATED",
            required: true
        },

        /* -------------------------------------------------
           PAYMENT GATEWAY
        ------------------------------------------------- */

        gateway: {
            type: String,
            enum: PAYMENT_GATEWAYS,

            default:
                process.env.NODE_ENV === "production"
                    ? "cashfree"
                    : "development",

            required: true
        },

        gatewayOrderId: {
            type: String,
            trim: true,
            default: null,
            set: normalizeGatewayId
        },

        gatewayPaymentId: {
            type: String,
            trim: true,
            default: null,
            set: normalizeGatewayId
        },

        paymentSessionId: {
            type: String,
            default: null,
            select: false
        },

        /* -------------------------------------------------
           IDEMPOTENCY
        ------------------------------------------------- */

        idempotencyKey: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            maxlength: 255,
            immutable: true
        },

        /* -------------------------------------------------
           PAYMENT VERIFICATION
        ------------------------------------------------- */

        paidAmount: {
            ...moneyField(),
            default: 0
        },

        paidAmountInPaise: {
            ...integerAmountField(),
            default: undefined
        },

        paymentMethod: {
            type: String,
            trim: true,
            default: null
        },

        paymentVerified: {
            type: Boolean,
            default: false
        },

        verifiedAt: {
            type: Date,
            default: null
        },

        paidAt: {
            type: Date,
            default: null
        },

        /* -------------------------------------------------
           ORDER EXPIRATION AND FAILURE
        ------------------------------------------------- */

        expiresAt: {
            type: Date,
            default: null
        },

        failedAt: {
            type: Date,
            default: null
        },

        cancelledAt: {
            type: Date,
            default: null
        },

        failureReason: {
            type: String,
            trim: true,
            default: null,
            maxlength: 1000
        },

        /* -------------------------------------------------
           SUBSCRIPTION AND INVOICE
        ------------------------------------------------- */

        subscriptionId: {
            type: Schema.Types.ObjectId,
            ref: "Subscription",
            default: null
        },

        invoiceId: {
            type: Schema.Types.ObjectId,
            ref: "Invoice",
            default: null
        },

        /* -------------------------------------------------
           ADDITIONAL INFORMATION
        ------------------------------------------------- */

        notes: {
            type: String,
            trim: true,
            default: "",
            maxlength: 2000
        }
    },
    {
        timestamps: true,

        // Preserve existing serialization behavior.
        versionKey: false,

        toJSON: {
            virtuals: true
        },

        toObject: {
            virtuals: true
        }
    }
);

/* =========================================================
   PRICING SNAPSHOT NORMALIZER

   Converts the centralized pricing engine response into
   the existing Order pricing snapshot format.

   Only call this with trusted backend-calculated pricing.
========================================================= */

const normalizePricingSnapshot = (pricing) => {
    if (
        !pricing ||
        typeof pricing !== "object" ||
        Array.isArray(pricing)
    ) {
        throw new TypeError(
            "A valid backend pricing snapshot is required"
        );
    }

    const billingCycle = pricing.billingCycle;

    if (!BILLING_CYCLES.includes(billingCycle)) {
        throw new TypeError(
            "Invalid pricing billing cycle"
        );
    }

    const pricingType =
        pricing.pricingType ?? "fixed";

    if (!PRICING_TYPES.includes(pricingType)) {
        throw new TypeError(
            "Invalid pricing type"
        );
    }

    const employeeCount =
        pricing.employeeCount;

    const purchasedSeats =
        pricing.purchasedSeats ??
        (
            pricingType === "fixed"
                ? pricing.employeeLimit
                : employeeCount
        );

    const discountPercent =
        pricing.discountPercent ?? 0;

    const discountAmount =
        pricing.discountAmount ?? 0;

    const subtotalInPaise =
        toPaise(pricing.subtotal);

    const discountInPaise =
        toPaise(discountAmount);

    if (
        subtotalInPaise === null ||
        discountInPaise === null ||
        discountInPaise > subtotalInPaise
    ) {
        throw new TypeError(
            "Invalid pricing subtotal or discount"
        );
    }

    const taxableAmount =
        pricing.taxableAmount ??
        fromPaise(
            subtotalInPaise - discountInPaise
        );

    const taxPercent =
        pricing.taxPercent ??
        pricing.gstPercent ??
        0;

    const taxAmount =
        pricing.taxAmount ??
        pricing.gstAmount ??
        0;

    const amountInPaise =
        pricing.amountsInPaise?.totalAmount ??
        pricing.amountInPaise ??
        toPaise(pricing.totalAmount);

    if (!isNonNegativeInteger(amountInPaise)) {
        throw new TypeError(
            "Invalid pricing amount in paise"
        );
    }

    const billingMonths =
        billingCycle === "yearly" ? 12 : 1;

    return {
        pricingVersion:
            pricing.pricingVersion ?? 1,

        planId:
            pricing.planId ?? undefined,

        planName:
            pricing.planName,

        pricingType,

        billingCycle,

        billingMonths,

        currency:
            pricing.currency ?? "INR",

        employeeCount,

        purchasedSeats,
        includedSeats: pricing.includedSeats ?? 0,
        chargeableSeats: pricing.chargeableSeats ?? (pricing.pricingType === "fixed" ? 0 : employeeCount),

        minEmployees:
            pricing.minEmployees ?? 1,

        employeeLimit:
            pricing.employeeLimit ?? null,

        basePrice:
            pricing.basePrice ?? 0,

        pricePerEmployee:
            pricing.pricePerEmployee ?? 0,

        employeeCharges:
            pricing.employeeCharges ?? 0,

        subtotal:
            pricing.subtotal,

        discountPercent,

        discountAmount,

        taxableAmount,

        // Legacy fields retained.
        gstPercent:
            pricing.gstPercent ?? taxPercent,

        gstAmount:
            pricing.gstAmount ?? taxAmount,

        // New pricing utility fields.
        taxPercent,

        taxAmount,

        totalAmount:
            pricing.totalAmount,

        amountInPaise,

        amountsInPaise: {
            basePrice:
                pricing.amountsInPaise?.basePrice ??
                toPaise(pricing.basePrice ?? 0),

            pricePerEmployee:
                pricing.amountsInPaise?.pricePerEmployee ??
                toPaise(pricing.pricePerEmployee ?? 0),

            employeeCharges:
                pricing.amountsInPaise?.employeeCharges ??
                toPaise(pricing.employeeCharges ?? 0),

            subtotal:
                pricing.amountsInPaise?.subtotal ??
                subtotalInPaise,

            discountAmount:
                pricing.amountsInPaise?.discountAmount ??
                discountInPaise,

            taxableAmount:
                pricing.amountsInPaise?.taxableAmount ??
                toPaise(taxableAmount),

            taxAmount:
                pricing.amountsInPaise?.taxAmount ??
                toPaise(taxAmount),

            totalAmount:
                amountInPaise
        },

        monthlyEquivalent:
            pricing.monthlyEquivalent ??
            fromPaise(
                Math.round(
                    amountInPaise / billingMonths
                )
            ),

        monthlySubscription:
            pricing.monthlySubscription ?? 0,

        yearlySubscription:
            pricing.yearlySubscription ?? 0,

        annualSavings:
            pricing.annualSavings ?? 0,

        annualSavingsPercent:
            pricing.annualSavingsPercent ?? 0,

        // A free plan has no subscription subtotal.
        isFreePlan:
            pricing.isFreePlan ??
            (subtotalInPaise === 0),

        // A zero-payable order can also result from a discount.
        isFree:
            pricing.isFree ??
            (amountInPaise === 0),

        requiresPayment:
            pricing.requiresPayment ??
            (amountInPaise > 0),

        calculatedAt:
            pricing.calculatedAt ?? new Date()
    };
};

/* =========================================================
   PRICING VALIDATION MIDDLEWARE
========================================================= */

orderSchema.pre("validate", function () {
    const order = this;

    /* -----------------------------------------------------
       LEGACY ORDER COMPATIBILITY
    ----------------------------------------------------- */

    if (!order.pricingSnapshot) {
        if (order.isNew) {
            order.invalidate(
                "pricingSnapshot",
                "Pricing snapshot is required for new orders"
            );
        }

        return;
    }

    const pricing = order.pricingSnapshot;

    /* -----------------------------------------------------
       1. VALIDATE PLAN AND CURRENCY
    ----------------------------------------------------- */

    if (
        pricing.planId &&
        String(pricing.planId) !==
            String(order.planId)
    ) {
        order.invalidate(
            "pricingSnapshot.planId",
            "Pricing plan does not match order plan"
        );
    }

    if (
        pricing.planName &&
        order.planName &&
        pricing.planName !== order.planName
    ) {
        order.invalidate(
            "planName",
            "Plan name does not match pricing snapshot"
        );
    }

    if (
        pricing.currency &&
        pricing.currency !== order.currency
    ) {
        order.invalidate(
            "currency",
            "Currency does not match pricing snapshot"
        );
    }

    if (
        order.isNew &&
        pricing.pricingVersion !==
            order.pricingVersion
    ) {
        order.invalidate(
            "pricingVersion",
            "Pricing version mismatch"
        );
    }

    /* -----------------------------------------------------
       2. VALIDATE EMPLOYEE COUNT
    ----------------------------------------------------- */

    if (
        order.employeeCount !==
        pricing.employeeCount
    ) {
        order.invalidate(
            "employeeCount",
            "Employee count does not match pricing snapshot"
        );
    }

    if (
        pricing.employeeCount <
        pricing.minEmployees
    ) {
        order.invalidate(
            "pricingSnapshot.employeeCount",
            `Minimum ${pricing.minEmployees} employees required`
        );
    }

    if (
        pricing.employeeLimit != null &&
        pricing.employeeCount >
            pricing.employeeLimit
    ) {
        order.invalidate(
            "pricingSnapshot.employeeCount",
            "Employee count exceeds the plan limit"
        );
    }

    if (
        pricing.employeeLimit != null &&
        pricing.minEmployees >
            pricing.employeeLimit
    ) {
        order.invalidate(
            "pricingSnapshot.minEmployees",
            "Minimum employees exceed plan limit"
        );
    }

    /* -----------------------------------------------------
       3. VALIDATE PURCHASED EMPLOYEE CAPACITY
    ----------------------------------------------------- */

    if (
        order.isNew ||
        order.purchasedSeats != null ||
        pricing.purchasedSeats != null
    ) {
        const expectedSeats =
            pricing.pricingType === "fixed"
                ? (
                    pricing.employeeLimit ??
                    pricing.employeeCount
                )
                : pricing.employeeCount;

        if (
            order.purchasedSeats !== expectedSeats
        ) {
            order.invalidate(
                "purchasedSeats",
                "Purchased seats do not match plan pricing"
            );
        }

        if (
            pricing.purchasedSeats !==
            order.purchasedSeats
        ) {
            order.invalidate(
                "pricingSnapshot.purchasedSeats",
                "Purchased seats mismatch"
            );
        }

        if (
            order.purchasedSeats <
            order.employeeCount
        ) {
            order.invalidate(
                "purchasedSeats",
                "Purchased seats cannot be less than employee count"
            );
        }
    }

    /* -----------------------------------------------------
       4. VALIDATE BILLING CYCLE
    ----------------------------------------------------- */

    const expectedBillingMonths =
        order.billingCycle === "yearly"
            ? 12
            : 1;

    if (
        pricing.billingMonths !==
        expectedBillingMonths
    ) {
        order.invalidate(
            "pricingSnapshot.billingMonths",
            "Billing months do not match billing cycle"
        );
    }

    if (
        pricing.billingCycle &&
        pricing.billingCycle !==
            order.billingCycle
    ) {
        order.invalidate(
            "pricingSnapshot.billingCycle",
            "Billing cycle mismatch"
        );
    }

    /* -----------------------------------------------------
       5. VALIDATE MONETARY VALUES
    ----------------------------------------------------- */

    const basePrice =
        toPaise(pricing.basePrice);

    const pricePerEmployee =
        toPaise(pricing.pricePerEmployee);

    const employeeCharges =
        toPaise(pricing.employeeCharges);

    const subtotal =
        toPaise(pricing.subtotal);

    const discountAmount =
        toPaise(pricing.discountAmount);

    const taxableAmount =
        toPaise(pricing.taxableAmount);

    const gstAmount =
        toPaise(pricing.gstAmount);

    const totalAmount =
        toPaise(pricing.totalAmount);

    const orderAmount =
        toPaise(order.amount);

    const monetaryValues = {
        basePrice,
        pricePerEmployee,
        employeeCharges,
        subtotal,
        discountAmount,
        taxableAmount,
        gstAmount,
        totalAmount,
        orderAmount
    };

    for (
        const [field, value]
        of Object.entries(monetaryValues)
    ) {
        if (value === null) {
            order.invalidate(
                field === "orderAmount"
                    ? "amount"
                    : `pricingSnapshot.${field}`,

                "Invalid monetary amount"
            );
        }
    }

    if (
        Object.values(monetaryValues)
            .some((value) => value === null)
    ) {
        return;
    }

    /* -----------------------------------------------------
       6. VALIDATE PRICING TYPE
    ----------------------------------------------------- */

    if (pricing.pricingType === "fixed") {
        if (
            pricePerEmployee !== 0 ||
            employeeCharges !== 0
        ) {
            order.invalidate(
                "pricingSnapshot.employeeCharges",
                "Fixed plans cannot include employee charges"
            );
        }
    }

    if (
        pricing.pricingType === "per_employee" &&
        basePrice !== 0
    ) {
        order.invalidate(
            "pricingSnapshot.basePrice",
            "Per-employee plans cannot include a base fee"
        );
    }

    /* -----------------------------------------------------
       7. VALIDATE EMPLOYEE CHARGES
    ----------------------------------------------------- */

    const expectedEmployeeCharges =
        pricing.pricingType === "fixed"
            ? 0
            : safeMultiply(
                pricePerEmployee,
                Math.max(0, pricing.employeeCount - (pricing.includedSeats ?? 0))
            );

    if (
        expectedEmployeeCharges === null ||
        employeeCharges !==
            expectedEmployeeCharges
    ) {
        order.invalidate(
            "pricingSnapshot.employeeCharges",
            "Employee charges calculation mismatch"
        );
    }

    /* -----------------------------------------------------
       8. VALIDATE SUBTOTAL
    ----------------------------------------------------- */

    const expectedSubtotal = safeAdd(
        basePrice,
        employeeCharges
    );

    if (
        expectedSubtotal === null ||
        subtotal !== expectedSubtotal
    ) {
        order.invalidate(
            "pricingSnapshot.subtotal",
            "Subtotal calculation mismatch"
        );
    }

    if (expectedSubtotal === null) {
        return;
    }

    /* -----------------------------------------------------
       9. VALIDATE DISCOUNT
    ----------------------------------------------------- */

    const expectedDiscount =
        calculatePercentage(
            expectedSubtotal,
            pricing.discountPercent
        );

    if (
        expectedDiscount === null ||
        discountAmount !== expectedDiscount
    ) {
        order.invalidate(
            "pricingSnapshot.discountAmount",
            "Discount calculation mismatch"
        );
    }

    if (
        expectedDiscount === null ||
        expectedDiscount > expectedSubtotal
    ) {
        return;
    }

    /* -----------------------------------------------------
       10. VALIDATE TAXABLE AMOUNT
    ----------------------------------------------------- */

    const expectedTaxableAmount =
        expectedSubtotal - expectedDiscount;

    if (
        taxableAmount !==
        expectedTaxableAmount
    ) {
        order.invalidate(
            "pricingSnapshot.taxableAmount",
            "Taxable amount calculation mismatch"
        );
    }

    /* -----------------------------------------------------
       11. VALIDATE GST AND TAX FIELDS
    ----------------------------------------------------- */

    const expectedGstAmount =
        calculatePercentage(
            expectedTaxableAmount,
            pricing.gstPercent
        );

    if (
        expectedGstAmount === null ||
        gstAmount !== expectedGstAmount
    ) {
        order.invalidate(
            "pricingSnapshot.gstAmount",
            "GST calculation mismatch"
        );
    }

    if (
        pricing.taxPercent != null &&
        pricing.taxPercent !==
            pricing.gstPercent
    ) {
        order.invalidate(
            "pricingSnapshot.taxPercent",
            "Tax and GST percentages must match"
        );
    }

    if (
        pricing.taxAmount != null &&
        toPaise(pricing.taxAmount) !==
            gstAmount
    ) {
        order.invalidate(
            "pricingSnapshot.taxAmount",
            "Tax and GST amounts must match"
        );
    }

    if (expectedGstAmount === null) {
        return;
    }

    /* -----------------------------------------------------
       12. VALIDATE FINAL PAYABLE AMOUNT
    ----------------------------------------------------- */

    const expectedTotal = safeAdd(
        expectedTaxableAmount,
        expectedGstAmount
    );

    if (expectedTotal === null) {
        order.invalidate(
            "amount",
            "Calculated amount exceeds supported range"
        );

        return;
    }

    if (totalAmount !== expectedTotal) {
        order.invalidate(
            "pricingSnapshot.totalAmount",
            "Total amount calculation mismatch"
        );
    }

    if (orderAmount !== expectedTotal) {
        order.invalidate(
            "amount",
            "Order amount does not match calculated pricing"
        );
    }

    if (
        order.amountInPaise !== expectedTotal
    ) {
        order.invalidate(
            "amountInPaise",
            "Order amount in paise does not match pricing"
        );
    }

    if (
        pricing.amountInPaise !== expectedTotal
    ) {
        order.invalidate(
            "pricingSnapshot.amountInPaise",
            "Pricing snapshot amount in paise is invalid"
        );
    }

    /* -----------------------------------------------------
       13. VALIDATE INTEGER PAISE SNAPSHOT
    ----------------------------------------------------- */

    if (pricing.amountsInPaise) {
        const expectedAmounts = {
            basePrice,

            pricePerEmployee,

            employeeCharges:
                expectedEmployeeCharges,

            subtotal:
                expectedSubtotal,

            discountAmount:
                expectedDiscount,

            taxableAmount:
                expectedTaxableAmount,

            taxAmount:
                expectedGstAmount,

            totalAmount:
                expectedTotal
        };

        for (
            const [field, value]
            of Object.entries(expectedAmounts)
        ) {
            const storedValue =
                pricing.amountsInPaise[field];

            // Discount and taxable amount were not part
            // of the original pricing utility response.
            const optionalField = [
                "discountAmount",
                "taxableAmount"
            ].includes(field);

            if (
                optionalField &&
                storedValue === undefined
            ) {
                continue;
            }

            if (storedValue !== value) {
                order.invalidate(
                    `pricingSnapshot.amountsInPaise.${field}`,
                    "Integer pricing amount mismatch"
                );
            }
        }
    }

    /* -----------------------------------------------------
       14. VALIDATE PAYMENT FLAGS
    ----------------------------------------------------- */

    if (
        pricing.requiresPayment !==
        (expectedTotal > 0)
    ) {
        order.invalidate(
            "pricingSnapshot.requiresPayment",
            "Invalid payment requirement"
        );
    }

    if (
        pricing.isFreePlan !==
        (expectedSubtotal === 0)
    ) {
        order.invalidate(
            "pricingSnapshot.isFreePlan",
            "Invalid free plan configuration"
        );
    }

    if (
        pricing.isFree !== undefined &&
        pricing.isFree !==
            (expectedTotal === 0)
    ) {
        order.invalidate(
            "pricingSnapshot.isFree",
            "Invalid zero-payable order flag"
        );
    }

    /* -----------------------------------------------------
       15. VALIDATE PAYMENT GATEWAY
    ----------------------------------------------------- */

    if (
        expectedTotal === 0 &&
        order.gateway !== "none"
    ) {
        order.invalidate(
            "gateway",
            "Zero amount orders must use the none gateway"
        );
    }

    if (
        expectedTotal > 0 &&
        order.gateway === "none"
    ) {
        order.invalidate(
            "gateway",
            "Paid orders require a payment gateway"
        );
    }

    if (
        process.env.NODE_ENV === "production" &&
        order.gateway === "development" &&
        (
            order.isNew ||
            order.isModified("gateway") ||
            order.isModified("status")
        )
    ) {
        order.invalidate(
            "gateway",
            "Development payments are disabled in production"
        );
    }

    /* -----------------------------------------------------
       16. VALIDATE PAYMENT AMOUNT
    ----------------------------------------------------- */

    const paidAmount =
        toPaise(order.paidAmount);

    if (
        order.paidAmountInPaise != null &&
        order.paidAmountInPaise !== paidAmount
    ) {
        order.invalidate(
            "paidAmountInPaise",
            "Paid amount in paise does not match paid amount"
        );
    }

    /* -----------------------------------------------------
       17. VALIDATE SUCCESSFUL PAID ORDERS
    ----------------------------------------------------- */

    if (
        order.status === "SUCCESS" &&
        expectedTotal > 0
    ) {
        if (!order.paymentVerified) {
            order.invalidate(
                "paymentVerified",
                "Payment must be verified before marking success"
            );
        }

        if (paidAmount !== expectedTotal) {
            order.invalidate(
                "paidAmount",
                "Paid amount does not match order amount"
            );
        }

        if (!order.paidAt) {
            order.invalidate(
                "paidAt",
                "Payment completion date is required"
            );
        }

        if (!order.verifiedAt) {
            order.invalidate(
                "verifiedAt",
                "Payment verification date is required"
            );
        }

        if (
            order.gateway !== "development" &&
            !order.gatewayPaymentId
        ) {
            order.invalidate(
                "gatewayPaymentId",
                "Gateway payment ID is required"
            );
        }
    }

    /* -----------------------------------------------------
       18. VALIDATE ZERO-PAYABLE SUCCESSFUL ORDERS
    ----------------------------------------------------- */

    if (
        order.status === "SUCCESS" &&
        expectedTotal === 0
    ) {
        if (paidAmount !== 0) {
            order.invalidate(
                "paidAmount",
                "Zero-payable orders cannot contain a paid amount"
            );
        }
    }
});

/* =========================================================
   STATIC METHOD: CREATE ORDER FROM VERIFIED PRICING

   Accepts pricing calculated by calculatePlanPricing.js.

   Never pass req.body.pricing directly into this method.
========================================================= */

orderSchema.statics.createFromPricing =
    async function ({
        companyId,
        planId,
        pricing,
        idempotencyKey,
        gateway,
        expiresAt = null,
        notes = "",
        orderType = "NEW_SUBSCRIPTION", seatChange,
        session = null
    } = {}) {
        const snapshot =
            normalizePricingSnapshot(pricing);

        const resolvedPlanId =
            planId ?? snapshot.planId;

        if (!companyId || !resolvedPlanId) {
            throw new TypeError(
                "Company ID and plan ID are required"
            );
        }

        if (
            snapshot.planId &&
            String(snapshot.planId) !==
                String(resolvedPlanId)
        ) {
            throw new TypeError(
                "Pricing plan ID does not match order plan ID"
            );
        }

        const resolvedGateway =
            snapshot.requiresPayment
                ? (
                    gateway ??
                    (
                        process.env.NODE_ENV === "production"
                            ? "cashfree"
                            : "development"
                    )
                )
                : "none";

        const order = new this({
            orderType, seatChange,
            companyId,

            planId:
                resolvedPlanId,

            planName:
                snapshot.planName,

            billingCycle:
                snapshot.billingCycle,

            employeeCount:
                snapshot.employeeCount,

            purchasedSeats:
                snapshot.purchasedSeats,

            currency:
                snapshot.currency,

            amount:
                snapshot.totalAmount,

            amountInPaise:
                snapshot.amountInPaise,

            pricingVersion:
                snapshot.pricingVersion,

            pricingSnapshot:
                snapshot,

            status:
                "CREATED",

            gateway:
                resolvedGateway,

            idempotencyKey,

            expiresAt,

            notes,

            paymentVerified:
                false,

            paidAmount:
                0,

            paidAmountInPaise:
                0
        });

        const options = session
            ? { session }
            : {};

        await order.save(options);

        return order;
    };

/* =========================================================
   STATIC METHOD: NORMALIZE PRICING

   Useful for validation and unit testing without
   inserting an order into MongoDB.
========================================================= */

orderSchema.statics.normalizePricingSnapshot =
    normalizePricingSnapshot;

/* =========================================================
   VIRTUAL FIELDS

   Existing virtual fields preserved.
========================================================= */

orderSchema.virtual("isPaid").get(function () {
    return this.status === "SUCCESS";
});

orderSchema.virtual("isExpired").get(function () {
    if (!this.expiresAt) {
        return false;
    }

    return (
        ["CREATED", "PENDING"].includes(
            this.status
        ) &&
        this.expiresAt.getTime() <= Date.now()
    );
});

orderSchema.virtual("requiresPayment")
    .get(function () {
        return this.amount > 0;
    });

/* =========================================================
   NEW VIRTUAL: EFFECTIVE PURCHASED SEATS

   Supports reading existing order records.
========================================================= */

orderSchema.virtual("effectivePurchasedSeats")
    .get(function () {
        return (
            this.purchasedSeats ??
            this.pricingSnapshot?.purchasedSeats ??
            (
                this.pricingSnapshot?.pricingType === "fixed"
                    ? this.pricingSnapshot?.employeeLimit
                    : undefined
            ) ??
            this.employeeCount ??
            null
        );
    });

/* =========================================================
   NEW VIRTUAL: EFFECTIVE AMOUNT IN PAISE

   Supports legacy order records.
========================================================= */

orderSchema.virtual("effectiveAmountInPaise")
    .get(function () {
        return (
            this.amountInPaise ??
            toPaise(this.amount)
        );
    });

/* =========================================================
   DATABASE INDEXES

   Existing indexes preserved.
========================================================= */

// Company order history and status filtering.
orderSchema.index({
    companyId: 1,
    status: 1,
    createdAt: -1
});

// Company order history.
orderSchema.index({
    companyId: 1,
    createdAt: -1
});

// Subscription lookup.
orderSchema.index({
    subscriptionId: 1
});

// Invoice lookup.
orderSchema.index({
    invoiceId: 1
});

// Expired order processing.
orderSchema.index({
    status: 1,
    expiresAt: 1
});

// Prevent duplicate gateway orders.
orderSchema.index(
    {
        gateway: 1,
        gatewayOrderId: 1
    },
    {
        unique: true,

        partialFilterExpression: {
            gatewayOrderId: {
                $type: "string"
            }
        }
    }
);

// Prevent reuse of the same gateway payment.
orderSchema.index(
    {
        gateway: 1,
        gatewayPaymentId: 1
    },
    {
        unique: true,

        partialFilterExpression: {
            gatewayPaymentId: {
                $type: "string"
            }
        }
    }
);

/* =========================================================
   EXPORT MODEL
========================================================= */

module.exports = mongoose.model(
    "Order",
    orderSchema
);
