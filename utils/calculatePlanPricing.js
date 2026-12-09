
"use strict";

/* =========================================================
   MARKDAY - CENTRALIZED PLAN PRICING ENGINE

   Supported pricing models:
   1. fixed
   2. per_employee
   3. base_plus_employee

   Monetary calculations are performed in integer paise.
   Public monetary values are returned in INR.
========================================================= */

const PRICING_VERSION = 1;

const PRICING_TYPES = Object.freeze({
    FIXED: "fixed",
    PER_EMPLOYEE: "per_employee",
    BASE_PLUS_EMPLOYEE: "base_plus_employee"
});

const BILLING_CYCLES = Object.freeze({
    MONTHLY: "monthly",
    YEARLY: "yearly"
});

const SUPPORTED_CURRENCY = "INR";

const MAX_SAFE_AMOUNT = BigInt(Number.MAX_SAFE_INTEGER);

/* =========================================================
   CUSTOM PRICING ERROR
========================================================= */

class PricingError extends Error {
    constructor(
        message,
        code = "PRICING_ERROR",
        statusCode = 400,
        details = null
    ) {
        super(message);

        this.name = "PricingError";
        this.code = code;
        this.statusCode = statusCode;
        this.details = details;
        this.isOperational = true;

        Error.captureStackTrace?.(this, PricingError);
    }
}

/* =========================================================
   VALIDATE INPUT OBJECT
========================================================= */

const validateInputObject = (input) => {
    if (
        !input ||
        typeof input !== "object" ||
        Array.isArray(input)
    ) {
        throw new PricingError(
            "Invalid pricing request",
            "INVALID_PRICING_REQUEST"
        );
    }
};

/* =========================================================
   NORMALIZE BILLING CYCLE
========================================================= */

const normalizeBillingCycle = (billingCycle) => {
    if (typeof billingCycle !== "string") {
        throw new PricingError(
            "Billing cycle is required",
            "INVALID_BILLING_CYCLE"
        );
    }

    const normalized = billingCycle
        .trim()
        .toLowerCase();

    if (
        normalized !== BILLING_CYCLES.MONTHLY &&
        normalized !== BILLING_CYCLES.YEARLY
    ) {
        throw new PricingError(
            "Billing cycle must be monthly or yearly",
            "INVALID_BILLING_CYCLE"
        );
    }

    return normalized;
};

/* =========================================================
   NORMALIZE PRICING TYPE

   Legacy plans without pricingType remain fixed-price.
========================================================= */

const normalizePricingType = (pricingType) => {
    const normalized =
        pricingType ?? PRICING_TYPES.FIXED;

    if (
        !Object.values(PRICING_TYPES).includes(normalized)
    ) {
        throw new PricingError(
            "Plan contains an invalid pricing configuration",
            "INVALID_PRICING_TYPE",
            500
        );
    }

    return normalized;
};

/* =========================================================
   VALIDATE PLAN
========================================================= */

const validatePlan = (plan) => {
    if (!plan || typeof plan !== "object") {
        throw new PricingError(
            "Subscription plan not found",
            "PLAN_NOT_FOUND",
            404
        );
    }

    if ((plan.status ?? "active") !== "active") {
        throw new PricingError(
            "Selected subscription plan is inactive",
            "PLAN_INACTIVE",
            409
        );
    }

    const currency =
        plan.currency ?? SUPPORTED_CURRENCY;

    if (currency !== SUPPORTED_CURRENCY) {
        throw new PricingError(
            "Unsupported plan currency",
            "UNSUPPORTED_CURRENCY",
            500
        );
    }

    if (
        typeof plan.name !== "string" ||
        !plan.name.trim()
    ) {
        throw new PricingError(
            "Plan name is missing",
            "INVALID_PLAN_CONFIGURATION",
            500
        );
    }

    return {
        currency,
        pricingType: normalizePricingType(
            plan.pricingType
        )
    };
};

/* =========================================================
   VALIDATE PLAN EMPLOYEE LIMITS
========================================================= */

const getEmployeeLimits = (plan) => {
    const minEmployees =
        plan.minEmployees ?? 1;

    const maxEmployees =
        plan.employeeLimit;

    if (
        !Number.isSafeInteger(minEmployees) ||
        minEmployees < 1
    ) {
        throw new PricingError(
            "Plan minimum employee limit is invalid",
            "INVALID_PLAN_EMPLOYEE_LIMIT",
            500
        );
    }

    if (
        !Number.isSafeInteger(maxEmployees) ||
        maxEmployees < 1
    ) {
        throw new PricingError(
            "Plan maximum employee limit is invalid",
            "INVALID_PLAN_EMPLOYEE_LIMIT",
            500
        );
    }

    if (minEmployees > maxEmployees) {
        throw new PricingError(
            "Plan minimum employee limit exceeds maximum limit",
            "INVALID_PLAN_EMPLOYEE_LIMIT",
            500
        );
    }

    return {
        minEmployees,
        maxEmployees
    };
};

/* =========================================================
   NORMALIZE EMPLOYEE COUNT

   Accepts:
   50
   "50"

   Rejects:
   0, -1, 1.5, true, "", null, "50abc"
========================================================= */

const normalizeEmployeeCount = (employeeCount) => {
    let normalized = employeeCount;

    if (typeof normalized === "string") {
        normalized = normalized.trim();

        if (!/^\d+$/.test(normalized)) {
            throw new PricingError(
                "Employee count must be a positive whole number",
                "INVALID_EMPLOYEE_COUNT"
            );
        }

        normalized = Number(normalized);
    }

    if (
        !Number.isSafeInteger(normalized) ||
        normalized < 1
    ) {
        throw new PricingError(
            "Employee count must be a positive whole number",
            "INVALID_EMPLOYEE_COUNT"
        );
    }

    return normalized;
};

/* =========================================================
   VALIDATE EMPLOYEE COUNT AGAINST PLAN

   Legacy fixed-price plans can omit employeeCount.
   Their original full employee capacity is preserved.

   Employee-based plans must explicitly provide a count.
========================================================= */

const validateEmployeeCount = ({
    employeeCount,
    pricingType,
    minEmployees,
    maxEmployees
}) => {
    let requestedCount = employeeCount;

    if (
        requestedCount === undefined &&
        pricingType === PRICING_TYPES.FIXED
    ) {
        requestedCount = maxEmployees;
    }

    const normalizedCount =
        normalizeEmployeeCount(requestedCount);

    if (normalizedCount < minEmployees) {
        throw new PricingError(
            `Minimum ${minEmployees} employees are required`,
            "EMPLOYEE_COUNT_BELOW_MINIMUM",
            400,
            {
                employeeCount: normalizedCount,
                minEmployees,
                maxEmployees
            }
        );
    }

    if (normalizedCount > maxEmployees) {
        throw new PricingError(
            `Selected plan supports a maximum of ${maxEmployees} employees`,
            "EMPLOYEE_LIMIT_EXCEEDED",
            400,
            {
                employeeCount: normalizedCount,
                minEmployees,
                maxEmployees
            }
        );
    }

    return normalizedCount;
};

/* =========================================================
   CONVERT INR TO INTEGER PAISE

   Examples:
   99     => 9900
   99.50  => 9950
   0.01   => 1

   Rejects invalid monetary values and amounts containing
   more than two decimal places.
========================================================= */

const toPaise = (
    value,
    fieldName = "amount",
    statusCode = 500
) => {
    let normalized = value;

    if (typeof normalized === "string") {
        normalized = normalized.trim();

        if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
            throw new PricingError(
                `Invalid ${fieldName}`,
                "INVALID_MONETARY_VALUE",
                statusCode,
                {
                    field: fieldName
                }
            );
        }

        normalized = Number(normalized);
    }

    if (
        typeof normalized !== "number" ||
        !Number.isFinite(normalized) ||
        normalized < 0
    ) {
        throw new PricingError(
            `Invalid ${fieldName}`,
            "INVALID_MONETARY_VALUE",
            statusCode,
            {
                field: fieldName
            }
        );
    }

    const scaledAmount = normalized * 100;

    const amountInPaise = Math.round(scaledAmount);

    if (
        !Number.isSafeInteger(amountInPaise) ||
        Math.abs(scaledAmount - amountInPaise) > 0.000001
    ) {
        throw new PricingError(
            `${fieldName} must be a valid monetary amount with up to two decimal places`,
            "INVALID_MONETARY_VALUE",
            statusCode,
            {
                field: fieldName
            }
        );
    }

    return amountInPaise;
};

/* =========================================================
   CONVERT PAISE TO INR
========================================================= */

const fromPaise = (amountInPaise) => {
    if (
        !Number.isSafeInteger(amountInPaise) ||
        amountInPaise < 0
    ) {
        throw new PricingError(
            "Invalid monetary calculation",
            "INVALID_MONETARY_CALCULATION",
            500
        );
    }

    return amountInPaise / 100;
};

/* =========================================================
   SAFE BIGINT CONVERSION

   Protects against monetary overflow.
========================================================= */

const toSafeAmount = (value) => {
    if (
        typeof value !== "bigint" ||
        value < 0n ||
        value > MAX_SAFE_AMOUNT
    ) {
        throw new PricingError(
            "Calculated amount exceeds supported limits",
            "AMOUNT_LIMIT_EXCEEDED",
            400
        );
    }

    return Number(value);
};

/* =========================================================
   SAFE MONETARY ADDITION
========================================================= */

const addAmounts = (...amounts) => {
    const total = amounts.reduce(
        (sum, amount) => sum + BigInt(amount),
        0n
    );

    return toSafeAmount(total);
};

/* =========================================================
   SAFE MONETARY MULTIPLICATION
========================================================= */

const multiplyAmount = (amount, quantity) => {
    const result =
        BigInt(amount) * BigInt(quantity);

    return toSafeAmount(result);
};

/* =========================================================
   VALIDATE TAX PERCENTAGE

   Tax percentage must be supplied by trusted backend
   configuration, never directly from frontend input.

   Supports up to two decimal places.
========================================================= */

const normalizeTaxPercent = (taxPercent) => {
    const normalized = taxPercent ?? 0;

    const basisPoints = toPaise(
        normalized,
        "tax percentage"
    );

    // 100% = 10,000 basis points.
    if (basisPoints > 10000) {
        throw new PricingError(
            "Tax percentage must be between 0 and 100",
            "INVALID_TAX_PERCENTAGE",
            500
        );
    }

    return {
        taxPercent: basisPoints / 100,
        basisPoints
    };
};

/* =========================================================
   CALCULATE TAX

   Uses integer arithmetic with half-up rounding.

   Example:
   18% = 1800 basis points.
========================================================= */

const calculateTax = (
    subtotalInPaise,
    basisPoints
) => {
    const numerator =
        BigInt(subtotalInPaise) *
        BigInt(basisPoints);

    const roundedTax =
        (numerator + 5000n) / 10000n;

    return toSafeAmount(roundedTax);
};

/* =========================================================
   GET BILLING CYCLE PRICES

   Yearly rates represent one complete year.

   Do not multiply yearly rates by 12 again.
========================================================= */

const getPlanPrices = ({
    plan,
    billingCycle,
    pricingType
}) => {
    const isYearly =
        billingCycle === BILLING_CYCLES.YEARLY;

    const basePriceField = isYearly
        ? "yearlyPrice"
        : "monthlyPrice";

    const employeePriceField = isYearly
        ? "yearlyPricePerEmployee"
        : "monthlyPricePerEmployee";

    const configuredBasePrice = toPaise(
        plan[basePriceField],
        basePriceField
    );

    let basePriceInPaise = configuredBasePrice;

    let pricePerEmployeeInPaise = 0;

    switch (pricingType) {
        case PRICING_TYPES.FIXED:
            break;

        case PRICING_TYPES.PER_EMPLOYEE:
            if (configuredBasePrice !== 0) {
                throw new PricingError(
                    "Per-employee plans must have a zero base price",
                    "INVALID_PLAN_CONFIGURATION",
                    500
                );
            }

            basePriceInPaise = 0;

            pricePerEmployeeInPaise = toPaise(
                plan[employeePriceField],
                employeePriceField
            );

            break;

        case PRICING_TYPES.BASE_PLUS_EMPLOYEE:
            pricePerEmployeeInPaise = toPaise(
                plan[employeePriceField],
                employeePriceField
            );

            break;

        default:
            throw new PricingError(
                "Unsupported pricing type",
                "INVALID_PRICING_TYPE",
                500
            );
    }

    return {
        basePriceInPaise,
        pricePerEmployeeInPaise
    };
};

/* =========================================================
   VERIFY FRONTEND EXPECTED AMOUNT

   expectedAmount is optional.

   It is used only to detect a price mismatch.
   It must never determine the payment gateway amount.
========================================================= */

const verifyExpectedAmount = ({
    expectedAmount,
    totalAmountInPaise,
    pricing
}) => {
    if (expectedAmount === undefined) {
        return;
    }

    const expectedAmountInPaise = toPaise(
        expectedAmount,
        "expected amount",
        400
    );

    if (
        expectedAmountInPaise !== totalAmountInPaise
    ) {
        throw new PricingError(
            "Checkout price has changed. Please review the updated amount before proceeding.",
            "PRICE_MISMATCH",
            409,
            {
                expectedAmount: fromPaise(
                    expectedAmountInPaise
                ),

                actualAmount: fromPaise(
                    totalAmountInPaise
                ),

                currency: pricing.currency,

                pricing
            }
        );
    }
};

/* =========================================================
   MAIN PRICING CALCULATOR

   @param {Object} input
   @param {Object} input.plan
   @param {Number|String} input.employeeCount
   @param {String} input.billingCycle
   @param {Number} input.taxPercent
   @param {Number|String} input.expectedAmount

   @returns {Object} Complete pricing breakdown
========================================================= */

const calculatePlanPricing = (input) => {
    validateInputObject(input);

    const {
        plan,
        employeeCount,
        billingCycle,
        taxPercent = 0,
        expectedAmount
    } = input;

    /* -----------------------------------------------------
       STEP 1: Validate plan configuration
    ----------------------------------------------------- */

    const {
        currency,
        pricingType
    } = validatePlan(plan);

    /* -----------------------------------------------------
       STEP 2: Validate billing cycle
    ----------------------------------------------------- */

    const normalizedBillingCycle =
        normalizeBillingCycle(billingCycle);

    /* -----------------------------------------------------
       STEP 3: Validate employee limits
    ----------------------------------------------------- */

    const {
        minEmployees,
        maxEmployees
    } = getEmployeeLimits(plan);

    const normalizedEmployeeCount =
        validateEmployeeCount({
            employeeCount,
            pricingType,
            minEmployees,
            maxEmployees
        });

    /* -----------------------------------------------------
       STEP 4: Determine purchased employee capacity

       Existing fixed-price plans retain their original
       maximum employee capacity.
    ----------------------------------------------------- */

    const purchasedSeats =
        pricingType === PRICING_TYPES.FIXED
            ? maxEmployees
            : normalizedEmployeeCount;

    /* -----------------------------------------------------
       STEP 5: Retrieve plan pricing
    ----------------------------------------------------- */

    const {
        basePriceInPaise,
        pricePerEmployeeInPaise
    } = getPlanPrices({
        plan,
        billingCycle: normalizedBillingCycle,
        pricingType
    });

    /* -----------------------------------------------------
       STEP 6: Calculate employee charges
    ----------------------------------------------------- */

    const includedSeats = pricingType === PRICING_TYPES.FIXED ? purchasedSeats : (plan.includedSeats ?? 0);
    if (!Number.isSafeInteger(includedSeats) || includedSeats < 0 || includedSeats > purchasedSeats || (pricingType === PRICING_TYPES.PER_EMPLOYEE && includedSeats !== 0)) throw new PricingError("Invalid included seat configuration");
    const chargeableSeats = Math.max(0, purchasedSeats - includedSeats);
    const employeeChargesInPaise =
        pricingType === PRICING_TYPES.FIXED
            ? 0
            : multiplyAmount(
                pricePerEmployeeInPaise,
                chargeableSeats
            );

    /* -----------------------------------------------------
       STEP 7: Calculate subtotal
    ----------------------------------------------------- */

    const subtotalInPaise = addAmounts(
        basePriceInPaise,
        employeeChargesInPaise
    );

    /* -----------------------------------------------------
       STEP 8: Calculate applicable tax
    ----------------------------------------------------- */

    const {
        taxPercent: normalizedTaxPercent,
        basisPoints
    } = normalizeTaxPercent(taxPercent);

    const taxAmountInPaise = calculateTax(
        subtotalInPaise,
        basisPoints
    );

    /* -----------------------------------------------------
       STEP 9: Calculate final payable amount
    ----------------------------------------------------- */

    const totalAmountInPaise = addAmounts(
        subtotalInPaise,
        taxAmountInPaise
    );

    /* -----------------------------------------------------
       STEP 10: Build pricing response
    ----------------------------------------------------- */

    const pricing = {
        pricingVersion: PRICING_VERSION,

        planId: plan._id
            ? String(plan._id)
            : null,

        planName: plan.name,

        pricingType,

        billingCycle: normalizedBillingCycle,

        currency,

        employeeCount: normalizedEmployeeCount,

        purchasedSeats,
        includedSeats,
        chargeableSeats,
        billingMonths: normalizedBillingCycle === "yearly" ? 12 : 1,
        discountPercent: 0, discountAmount: 0,
        taxableAmount: fromPaise(subtotalInPaise),
        gstPercent: normalizedTaxPercent, gstAmount: fromPaise(taxAmountInPaise),
        amountInPaise: totalAmountInPaise,
        isFreePlan: subtotalInPaise === 0,

        minEmployees,

        employeeLimit: maxEmployees,

        /* ---------------------------------------------
           Monetary values in INR
        --------------------------------------------- */

        basePrice: fromPaise(
            basePriceInPaise
        ),

        pricePerEmployee: fromPaise(
            pricePerEmployeeInPaise
        ),

        employeeCharges: fromPaise(
            employeeChargesInPaise
        ),

        subtotal: fromPaise(
            subtotalInPaise
        ),

        taxPercent: normalizedTaxPercent,

        taxAmount: fromPaise(
            taxAmountInPaise
        ),

        totalAmount: fromPaise(
            totalAmountInPaise
        ),

        /* ---------------------------------------------
           Integer paise for reliable internal storage
           and payment verification
        --------------------------------------------- */

        amountsInPaise: {
            basePrice: basePriceInPaise,

            pricePerEmployee:
                pricePerEmployeeInPaise,

            employeeCharges:
                employeeChargesInPaise,

            subtotal: subtotalInPaise,

            taxAmount: taxAmountInPaise,

            totalAmount: totalAmountInPaise
        },

        /* ---------------------------------------------
           Payment flags
        --------------------------------------------- */

        isFree: totalAmountInPaise === 0,

        requiresPayment:
            totalAmountInPaise > 0
    };

    /* -----------------------------------------------------
       STEP 11: Verify frontend checkout amount
    ----------------------------------------------------- */

    verifyExpectedAmount({
        expectedAmount,
        totalAmountInPaise,
        pricing
    });

    return pricing;
};

/* =========================================================
   CREATE PRICING SNAPSHOT

   Save this snapshot in the order.

   The payment webhook should use the saved order snapshot
   instead of recalculating from current plan prices.
========================================================= */

const createPricingSnapshot = (input) => {
    const pricing = calculatePlanPricing(input);

    return {
        ...pricing,

        calculatedAt: new Date()
    };
};

/* =========================================================
   EXPORTS

   Supports both:

   const calculatePlanPricing = require("./...");

   AND

   const {
       calculatePlanPricing,
       PricingError
   } = require("./...");
========================================================= */

module.exports = calculatePlanPricing;

module.exports.calculatePlanPricing =
    calculatePlanPricing;

module.exports.createPricingSnapshot =
    createPricingSnapshot;

module.exports.PricingError =
    PricingError;

module.exports.PRICING_TYPES =
    PRICING_TYPES;

module.exports.BILLING_CYCLES =
    BILLING_CYCLES;

module.exports.PRICING_VERSION =
    PRICING_VERSION;

module.exports.toPaise =
    toPaise;

module.exports.fromPaise =
    fromPaise;
