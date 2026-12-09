
"use strict";

const express = require("express");
const crypto = require("crypto");
const axios = require("axios");
const mongoose = require("mongoose");

const router = express.Router();

const prorate = require("../utils/calculateProration");
const Company = require("../model/Company");
const {lockCompany} = require("../services/employeeCapacity");
const Plan = require("../model/PlanCollection");
const Order = require("../model/Order");
const Subscription = require("../model/Subscription");
const Payment = require("../model/Payment");
const Invoice = require("../model/Invoice");

const { protect } = require("../middleware/auth");

const {
    createPricingSnapshot,
    PricingError,
    toPaise
} = require("../utils/calculatePlanPricing");

/* =========================================================
   CONSTANTS
========================================================= */

const IS_PRODUCTION =
    process.env.NODE_ENV === "production";

const CURRENCY = "INR";

const BILLING_CYCLES = [
    "monthly",
    "yearly"
];

const ONLINE_PAYMENT_GATEWAY = "cashfree";

const CASHFREE_API_VERSION =
    process.env.CASHFREE_API_VERSION ||
    "2023-08-01";

const CUSTOM_PLAN_PATTERN =
    /^(custom|enterprise|customer)$/i;

const PAYABLE_ORDER_STATUSES = [
    "CREATED",
    "PENDING"
];

const DAY_MS = 24 * 60 * 60 * 1000;

/* =========================================================
   CUSTOM BILLING ERROR
========================================================= */

class BillingError extends Error {
    constructor(
        statusCode,
        message,
        code = "BILLING_ERROR",
        details = null
    ) {
        super(message);

        this.name = "BillingError";
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;

        Error.captureStackTrace?.(
            this,
            BillingError
        );
    }
}

const fail = (
    statusCode,
    message,
    code,
    details
) => {
    return new BillingError(
        statusCode,
        message,
        code,
        details
    );
};

/* =========================================================
   CENTRALIZED ERROR HANDLER
========================================================= */

const wrap = (handler) => {
    return async (req, res, next) => {
        try {
            await handler(req, res, next);

        } catch (error) {
            if (res.headersSent) {
                return next(error);
            }

            if (
                error instanceof BillingError ||
                error instanceof PricingError
            ) {
                const status =
                    error.statusCode || 500;

                if (status >= 500) {
                    console.error(
                        "Billing configuration error:",
                        error.code
                    );
                }

                return res.status(status).json({
                    success: false,

                    code: error.code,

                    message:
                        status >= 500
                            ? "Billing operation temporarily unavailable"
                            : error.message,

                    ...(status < 500 && error.details
                        ? { details: error.details }
                        : {})
                });
            }

            if (axios.isAxiosError(error)) {
                console.error(
                    "Cashfree request failed:",
                    {
                        code: error.code,
                        status: error.response?.status
                    }
                );

                return res.status(503).json({
                    success: false,
                    code: "PAYMENT_GATEWAY_UNAVAILABLE",
                    message:
                        "Payment gateway temporarily unavailable. Retry using the same idempotency key."
                });
            }

            if (error.code === 11000) {
                return res.status(409).json({
                    success: false,
                    code: "DUPLICATE_BILLING_RECORD",
                    message:
                        "A billing record already exists. Check your order status."
                });
            }

            if (
                error.name === "CastError" ||
                error.name === "ValidationError"
            ) {
                console.error(
                    "Billing validation failed:",
                    error.name
                );

                return res.status(400).json({
                    success: false,
                    code: "INVALID_BILLING_DATA",
                    message:
                        "Invalid billing information"
                });
            }

            // Never log complete Axios errors because they
            // may contain payment gateway credentials.
            console.error(
                "Unexpected billing error:",
                {
                    name: error.name,
                    code: error.code
                }
            );

            return res.status(500).json({
                success: false,
                code: "INTERNAL_BILLING_ERROR",
                message:
                    "Billing operation failed. Please retry safely."
            });
        }
    };
};

/* =========================================================
   VALIDATION HELPERS
========================================================= */

const isValidId = (value) => {
    if (
        value instanceof mongoose.Types.ObjectId
    ) {
        return true;
    }

    return (
        typeof value === "string" &&
        /^[a-fA-F0-9]{24}$/.test(value)
    );
};

const normalizeEmployeeCount = (value) => {
    if (typeof value === "string") {
        const normalized = value.trim();

        if (!/^\d+$/.test(normalized)) {
            throw fail(
                400,
                "Employee count must be a positive integer",
                "INVALID_EMPLOYEE_COUNT"
            );
        }

        value = Number(normalized);
    }

    if (
        !Number.isSafeInteger(value) ||
        value < 1
    ) {
        throw fail(
            400,
            "Employee count must be a positive integer",
            "INVALID_EMPLOYEE_COUNT"
        );
    }

    return value;
};

const validateBillingCycle = (value) => {
    if (!BILLING_CYCLES.includes(value)) {
        throw fail(
            400,
            "Billing cycle must be monthly or yearly",
            "INVALID_BILLING_CYCLE"
        );
    }

    return value;
};

/* =========================================================
   TRUSTED SERVER TAX CONFIGURATION
========================================================= */

const getTaxPercent = () => {
    const configuredValue =
        process.env.BILLING_GST_PERCENT;

    // Preserve existing tax behavior until configured.
    if (configuredValue === undefined) {
        return 0;
    }

    if (
        !/^\d+(\.\d{1,2})?$/.test(
            configuredValue.trim()
        )
    ) {
        throw fail(
            503,
            "Invalid billing tax configuration",
            "INVALID_TAX_CONFIGURATION"
        );
    }

    const taxPercent =
        Number(configuredValue);

    if (
        !Number.isFinite(taxPercent) ||
        taxPercent < 0 ||
        taxPercent > 100
    ) {
        throw fail(
            503,
            "Invalid billing tax configuration",
            "INVALID_TAX_CONFIGURATION"
        );
    }

    return taxPercent;
};

/* =========================================================
   CASHFREE API CLIENT

   Reuse the Axios client instead of creating a new
   instance for every incoming request.
========================================================= */

let cashfreeClient = null;

const cf = () => {
    if (
        !process.env.CASHFREE_APP_ID ||
        !process.env.CASHFREE_SECRET_KEY
    ) {
        throw fail(
            503,
            "Payment gateway not configured",
            "GATEWAY_NOT_CONFIGURED"
        );
    }

    if (!cashfreeClient) {
        cashfreeClient = axios.create({
            baseURL: IS_PRODUCTION
                ? "https://api.cashfree.com/pg"
                : "https://sandbox.cashfree.com/pg",

            timeout: 15000,

            maxRedirects: 0,

            headers: {
                "Content-Type":
                    "application/json",

                "x-client-id":
                    process.env.CASHFREE_APP_ID,

                "x-client-secret":
                    process.env.CASHFREE_SECRET_KEY,

                "x-api-version":
                    CASHFREE_API_VERSION
            }
        });
    }

    return cashfreeClient;
};

/* =========================================================
   COMPANY OWNER AUTHORIZATION
========================================================= */

const owner = async (req, companyId) => {
    if (
        !isValidId(companyId) ||
        String(req.companyId) !==
            String(companyId)
    ) {
        throw fail(
            403,
            "Access denied",
            "COMPANY_ACCESS_DENIED"
        );
    }

    const userId =
        req.user?._id ??
        req.userId;

    if (!isValidId(userId)) {
        throw fail(
            401,
            "Authentication required",
            "AUTHENTICATION_REQUIRED"
        );
    }

    const company = await Company.findOne({
        _id: companyId,

        ownerId: userId,

        status: "active",

        isDeleted: {
            $ne: true
        }
    });

    if (!company) {
        throw fail(
            403,
            "Company owner authorization required",
            "OWNER_ACCESS_REQUIRED"
        );
    }

    return company;
};

/* =========================================================
   IDEMPOTENCY HELPERS
========================================================= */

const getIdempotencyKey = (
    req,
    companyId
) => {
    const key =
        req.get("Idempotency-Key");

    if (
        !key ||
        !/^[a-zA-Z0-9_-]{16,100}$/.test(key)
    ) {
        throw fail(
            400,
            "Idempotency-Key is required (16–100 characters)",
            "INVALID_IDEMPOTENCY_KEY"
        );
    }

    return crypto
        .createHash("sha256")
        .update(
            `${String(companyId)}:${key}`
        )
        .digest("hex");
};

/* =========================================================
   DETERMINISTIC GATEWAY UUID

   The same local order always generates the same
   Cashfree idempotency key.
========================================================= */

const gatewayIdempotencyKey = (orderId) => {
    const bytes = crypto
        .createHash("sha256")
        .update(
            `markday:cashfree:order:${orderId}`
        )
        .digest()
        .subarray(0, 16);

    // UUID version and variant bits.
    bytes[6] =
        (bytes[6] & 0x0f) | 0x40;

    bytes[8] =
        (bytes[8] & 0x3f) | 0x80;

    const hex = bytes.toString("hex");

    return [
        hex.slice(0, 8),
        hex.slice(8, 12),
        hex.slice(12, 16),
        hex.slice(16, 20),
        hex.slice(20, 32)
    ].join("-");
};

/* =========================================================
   MONETARY VERIFICATION
========================================================= */

const getOrderAmountInPaise = (order) => {
    const calculatedAmount = toPaise(
        order.amount,
        "order amount"
    );

    const storedAmount =
        order.amountInPaise ??
        order.pricingSnapshot?.amountInPaise ??
        calculatedAmount;

    if (
        !Number.isSafeInteger(storedAmount) ||
        storedAmount < 0 ||
        storedAmount !== calculatedAmount
    ) {
        throw fail(
            409,
            "Stored order amount is inconsistent",
            "ORDER_AMOUNT_MISMATCH"
        );
    }

    return storedAmount;
};

const gatewayAmountMatches = (
    gatewayAmount,
    expectedAmountInPaise
) => {
    try {
        return (
            toPaise(
                gatewayAmount,
                "gateway amount"
            ) === expectedAmountInPaise
        );

    } catch {
        return false;
    }
};

/* =========================================================
   VERIFY CASHFREE ORDER
========================================================= */

const verifyGatewayOrder = (
    remoteOrder,
    localOrder
) => {
    if (
        !remoteOrder ||
        String(remoteOrder.order_id) !==
            String(localOrder._id) ||

        remoteOrder.order_currency !==
            CURRENCY ||

        !gatewayAmountMatches(
            remoteOrder.order_amount,
            getOrderAmountInPaise(localOrder)
        )
    ) {
        throw fail(
            409,
            "Gateway order does not match local order",
            "GATEWAY_ORDER_MISMATCH"
        );
    }
};

/* =========================================================
   SUBSCRIPTION DATE CALCULATION

   Handles month-end dates correctly.

   Example:
   January 31 -> February 28/29
========================================================= */

const calculateSubscriptionEnd = (
    startDate,
    billingCycle
) => {
    const endDate = new Date(startDate);

    const originalDay =
        endDate.getUTCDate();

    endDate.setUTCDate(1);

    endDate.setUTCMonth(
        endDate.getUTCMonth() +
        (
            billingCycle === "yearly"
                ? 12
                : 1
        )
    );

    const lastDay = new Date(
        Date.UTC(
            endDate.getUTCFullYear(),
            endDate.getUTCMonth() + 1,
            0
        )
    ).getUTCDate();

    endDate.setUTCDate(
        Math.min(originalDay, lastDay)
    );

    return endDate;
};

/* =========================================================
   FIND ORDER WITH PAYMENT SESSION

   paymentSessionId has select:false in Order.js.
========================================================= */

const findOrderWithSession = (filter) => {
    return Order.findOne(filter)
        .select("+paymentSessionId");
};

/* =========================================================
   VALIDATE IDEMPOTENT ORDER SELECTION

   Prevents reuse of the same key for another plan,
   employee count, billing cycle or checkout amount.
========================================================= */

const validateExistingOrder = (
    order,
    {
        companyId,
        planId,
        billingCycle,
        employeeCount,
        expectedAmount
    }
) => {
    if (
        String(order.companyId) !==
            String(companyId) ||

        String(order.planId) !==
            String(planId) ||

        order.billingCycle !== billingCycle ||

        order.gateway !== ONLINE_PAYMENT_GATEWAY
    ) {
        throw fail(
            409,
            "Idempotency key already used for another checkout",
            "IDEMPOTENCY_CONFLICT"
        );
    }

    const storedEmployeeCount =
        order.employeeCount ??
        order.pricingSnapshot?.employeeCount;

    if (
        employeeCount !== undefined &&
        storedEmployeeCount !== employeeCount
    ) {
        throw fail(
            409,
            "Idempotency key already used for a different employee count",
            "IDEMPOTENCY_EMPLOYEE_CONFLICT"
        );
    }

    if (
        expectedAmount !== undefined &&
        toPaise(
            expectedAmount,
            "expected amount",
            400
        ) !== getOrderAmountInPaise(order)
    ) {
        throw fail(
            409,
            "Idempotency key already used for a different amount",
            "IDEMPOTENCY_AMOUNT_CONFLICT"
        );
    }
};

/* =========================================================
   CHECK EXISTING EMPLOYEE CAPACITY

   Prevent purchasing a subscription that cannot
   accommodate the company's existing users.

   Count behavior matches the existing employee-limit
   implementation, which counts company users.
========================================================= */

const validateCompanyCapacity = async (
    companyId,
    purchasedSeats,
    session = null
) => {
    const User = require("../model/user");

    const query = User.countDocuments({
        companyId
    });

    if (session) {
        query.session(session);
    }

    const currentEmployees = await query;

    if (currentEmployees > purchasedSeats) {
        throw fail(
            409,
            "Purchased seats cannot be lower than the current employee count",
            "INSUFFICIENT_EMPLOYEE_SEATS",
            {
                currentEmployees,
                purchasedSeats
            }
        );
    }

    return currentEmployees;
};

/* =========================================================
   CREATE LOCAL ORDER

   All prices are calculated using the database plan.
   Frontend prices are used only for comparison.
========================================================= */

const createLocalOrder = async ({
    company,
    planId,
    billingCycle,
    employeeCount,
    expectedAmount,
    idempotencyKey
}) => {
    const plan = await Plan.findOne({
        _id: planId,
        status: "active"
    });

    if (
        !plan ||
        CUSTOM_PLAN_PATTERN.test(plan.name)
    ) {
        throw fail(
            400,
            "Plan unavailable for online purchase",
            "PLAN_UNAVAILABLE"
        );
    }

    const pricing = createPricingSnapshot({
        plan,
        employeeCount,
        billingCycle,

        taxPercent: getTaxPercent(),

        expectedAmount
    });

    if (
        !pricing.requiresPayment ||
        pricing.amountsInPaise.totalAmount <= 0
    ) {
        throw fail(
            400,
            "Select an eligible paid plan. Free plans use the free-trial registration flow.",
            "INVALID_PAID_PLAN"
        );
    }

    await validateCompanyCapacity(
        company._id,
        pricing.purchasedSeats
    );

    try {
        return await Order.createFromPricing({
            companyId: company._id,

            planId: plan._id,

            pricing,

            gateway:
                ONLINE_PAYMENT_GATEWAY,

            idempotencyKey,

            expiresAt: new Date(
                Date.now() +
                30 * 60 * 1000
            )
        });

    } catch (error) {
        if (error.code !== 11000) {
            throw error;
        }

        // Concurrent requests may have created the
        // same order. Retrieve that existing order.
        const existing =
            await findOrderWithSession({
                idempotencyKey
            });

        if (!existing) {
            throw error;
        }

        return existing;
    }
};

/* =========================================================
   CREATE OR RECOVER CASHFREE ORDER

   A gateway timeout does not necessarily mean that
   Cashfree failed to create the order.

   Always attempt recovery using the same order ID.
========================================================= */

const createOrRecoverGatewayOrder = async (
    order,
    company
) => {
    const api = cf();

    const orderId =
        String(order._id);

    let remoteOrder;

    try {
        const response = await api.get(
            `/orders/${orderId}`
        );

        remoteOrder = response.data;

    } catch (error) {
        if (error.response?.status !== 404) {
            throw error;
        }

        if (
            order.expiresAt &&
            order.expiresAt.getTime() <= Date.now()
        ) {
            throw fail(
                409,
                "Checkout expired. Create a new order.",
                "ORDER_EXPIRED"
            );
        }

        const customerDetails = {
            customer_id:
                String(company._id),

            customer_name:
                company.companyName,

            customer_email:
                company.email,

            customer_phone:
                company.phone
        };

        const payload = {
            order_id: orderId,

            order_amount:
                getOrderAmountInPaise(order) / 100,

            order_currency:
                CURRENCY,

            customer_details:
                customerDetails
        };

        if (order.expiresAt) {
            payload.order_expiry_time =
                order.expiresAt.toISOString();
        }

        try {
            const response = await api.post(
                "/orders",

                payload,

                {
                    headers: {
                        "x-idempotency-key":
                            gatewayIdempotencyKey(
                                orderId
                            )
                    }
                }
            );

            remoteOrder = response.data;

        } catch (createError) {
            // Recover if another request created the
            // gateway order or the response was lost.
            try {
                const recovery = await api.get(
                    `/orders/${orderId}`
                );

                remoteOrder = recovery.data;

            } catch {
                throw createError;
            }
        }
    }

    verifyGatewayOrder(
        remoteOrder,
        order
    );

    return remoteOrder;
};

/* =========================================================
   GET PURCHASED SEATS

   New orders use their immutable pricing snapshot.

   Legacy orders may fall back to the historical
   fixed-plan capacity if no seat snapshot exists.
========================================================= */

const resolvePurchasedSeats = (
    order,
    plan
) => {
    const seats =
        order.purchasedSeats ??
        order.pricingSnapshot?.purchasedSeats ??
        (
            order.pricingSnapshot?.pricingType === "fixed"
                ? order.pricingSnapshot?.employeeLimit
                : undefined
        ) ??
        order.employeeCount ??
        (
            !order.pricingSnapshot
                ? plan.employeeLimit
                : undefined
        );

    if (
        !Number.isSafeInteger(seats) ||
        seats < 1
    ) {
        throw fail(
            409,
            "Purchased employee capacity is unavailable. Manual reconciliation required.",
            "INVALID_PURCHASED_SEATS"
        );
    }

    return seats;
};

/* =========================================================
   GET STORED PRICING BREAKDOWN

   Never calculate a successful payment using the
   current price of a plan.
========================================================= */

const getStoredPricing = (order) => {
    const snapshot =
        order.pricingSnapshot;

    const totalAmount =
        getOrderAmountInPaise(order) / 100;

    if (!snapshot) {
        return {
            subtotal: totalAmount,
            discountAmount: 0,
            taxableAmount: totalAmount,
            taxPercent: 0,
            taxAmount: 0,
            totalAmount
        };
    }

    return {
        subtotal:
            snapshot.subtotal,

        discountAmount:
            snapshot.discountAmount ?? 0,

        taxableAmount:
            snapshot.taxableAmount ??
            snapshot.subtotal,

        taxPercent:
            snapshot.taxPercent ??
            snapshot.gstPercent ??
            0,

        taxAmount:
            snapshot.taxAmount ??
            snapshot.gstAmount ??
            0,

        totalAmount
    };
};

/* =========================================================
   VERIFY SUCCESSFUL CASHFREE PAYMENT

   Do not trust frontend payment status or webhook
   payment amount directly.

   Fetch the order and payment records from Cashfree.
========================================================= */

const verifyCashfreePayment = async (order) => {
    const api = cf();

    const orderId =
        String(order._id);

    let remoteOrder;

    try {
        const response = await api.get(
            `/orders/${orderId}`
        );

        remoteOrder = response.data;

    } catch (error) {
        // Local order may exist before gateway creation.
        if (
            error.response?.status === 404 &&
            order.status === "CREATED" &&
            !order.gatewayOrderId
        ) {
            return null;
        }

        throw error;
    }

    verifyGatewayOrder(
        remoteOrder,
        order
    );

    if (remoteOrder.order_status !== "PAID") {
        return null;
    }

    const response = await api.get(
        `/orders/${orderId}/payments`
    );

    const payments = response.data;

    if (!Array.isArray(payments)) {
        throw fail(
            503,
            "Unable to verify payment records",
            "INVALID_GATEWAY_PAYMENT_RESPONSE"
        );
    }

    const expectedAmountInPaise =
        getOrderAmountInPaise(order);

    const successfulPayments = payments.filter(
        (payment) => {
            return (
                payment.payment_status ===
                    "SUCCESS" &&

                payment.payment_currency ===
                    CURRENCY &&

                String(payment.order_id) ===
                    orderId &&

                payment.cf_payment_id != null &&

                String(payment.cf_payment_id)
                    .trim().length > 0 &&

                gatewayAmountMatches(
                    payment.payment_amount,
                    expectedAmountInPaise
                )
            );
        }
    );

    if (successfulPayments.length !== 1) {
        throw fail(
            409,
            "Unique verified payment unavailable. Manual reconciliation may be required.",
            "PAYMENT_VERIFICATION_FAILED"
        );
    }

    return successfulPayments[0];
};

/* =========================================================
   RESOLVE PAYMENT DATE
========================================================= */

const resolvePaidAt = (payment) => {
    const value =
        payment.payment_completion_time ??
        payment.payment_time;

    if (!value) {
        return new Date();
    }

    const date = new Date(value);

    return Number.isNaN(date.getTime())
        ? new Date()
        : date;
};

/* =========================================================
   RECONCILE PAYMENT

   Payment verification happens outside the transaction.

   Subscription, company, payment, invoice and order
   updates happen inside one MongoDB transaction.
========================================================= */

async function reconcile(order) {
    if (!order) {
        throw fail(
            404,
            "Order not found",
            "ORDER_NOT_FOUND"
        );
    }

    if (order.status === "SUCCESS") {
        return order;
    }

    if (
        order.gateway !==
        ONLINE_PAYMENT_GATEWAY
    ) {
        throw fail(
            409,
            "Unsupported order payment gateway",
            "INVALID_ORDER_GATEWAY"
        );
    }

    const paid =
        await verifyCashfreePayment(order);

    if (!paid) {
        return order;
    }

    const transactionId =
        String(paid.cf_payment_id);

    const paidAt =
        resolvePaidAt(paid);

    const session =
        await mongoose.startSession();

    try {
        await session.withTransaction(
            async () => {
                /* -----------------------------------------
                   1. Reload the latest order
                ----------------------------------------- */

                const current =
                    await Order.findById(
                        order._id
                    ).session(session);

                if (!current) {
                    throw fail(
                        404,
                        "Order not found",
                        "ORDER_NOT_FOUND"
                    );
                }

                // Another webhook or status request may
                // already have completed reconciliation.
                if (
                    current.status === "SUCCESS"
                ) {
                    return;
                }

                if (
                    current.gateway !==
                    ONLINE_PAYMENT_GATEWAY
                ) {
                    throw fail(
                        409,
                        "Order gateway mismatch",
                        "ORDER_GATEWAY_MISMATCH"
                    );
                }

                const amountInPaise =
                    getOrderAmountInPaise(current);

                if (
                    !gatewayAmountMatches(
                        paid.payment_amount,
                        amountInPaise
                    )
                ) {
                    throw fail(
                        409,
                        "Verified payment amount mismatch",
                        "PAYMENT_AMOUNT_MISMATCH"
                    );
                }

                /* -----------------------------------------
                   2. Validate company
                ----------------------------------------- */

                await lockCompany(current.companyId, session);
                const company =
                    await Company.findOne({
                        _id: current.companyId,

                        status: "active",

                        isDeleted: {
                            $ne: true
                        }
                    }).session(session);

                if (!company) {
                    throw fail(
                        409,
                        "Company unavailable. Manual reconciliation required.",
                        "COMPANY_UNAVAILABLE"
                    );
                }

                /* -----------------------------------------
                   3. Validate plan reference

                   Do not use current plan prices.
                ----------------------------------------- */

                const plan =
                    await Plan.findById(
                        current.planId
                    ).session(session);

                if (!plan) {
                    throw fail(
                        409,
                        "Plan unavailable. Manual reconciliation required.",
                        "PLAN_UNAVAILABLE"
                    );
                }

                /* -----------------------------------------
                   4. Duplicate payment protection
                ----------------------------------------- */

                const existingPayment =
                    await Payment.findOne({
                        paymentGateway:
                            ONLINE_PAYMENT_GATEWAY,

                        transactionId
                    }).session(session);

                if (existingPayment) {
                    throw fail(
                        409,
                        "Payment already recorded. Manual reconciliation required.",
                        "PAYMENT_ALREADY_RECORDED"
                    );
                }

                /* -----------------------------------------
                   5. Resolve purchased employee seats
                ----------------------------------------- */

                let purchasedSeats, pricing, planName, snapshot, startDate, subscription;
                if (current.orderType === "ADD_SEATS") {
                    const change = current.seatChange;
                    subscription = await Subscription.findOne({_id:change.subscriptionId, companyId:company._id, status:{$in:["active","expiring"]},paymentStatus:"paid",endDate:change.periodEnd}).session(session);
                    if (!subscription || +subscription.endDate <= Date.now()) throw fail(409,"Paid seat order requires manual reconciliation: subscription period ended or changed","SEAT_RECONCILIATION_REQUIRED");
                    const next = recurringQuote(subscription, change.quantity);
                    subscription.employeeCount = next.employeeCount;
                    subscription.planName = next.planName;
                    subscription.purchasedSeats = next.purchasedSeats;
                    subscription.amount = next.totalAmount;
                    subscription.amountInPaise = next.amountInPaise;
                    subscription.pricingSnapshot = next;
                    await subscription.save({session});
                    purchasedSeats = current.purchasedSeats;
                    pricing = getStoredPricing(current);
                    snapshot = current.pricingSnapshot.toObject();
                    planName = current.planName;
                    startDate = paidAt;
                } else {
                purchasedSeats =
                    resolvePurchasedSeats(
                        current,
                        plan
                    );

                await validateCompanyCapacity(
                    company._id,
                    purchasedSeats,
                    session
                );

                /* -----------------------------------------
                   6. Load saved pricing snapshot
                ----------------------------------------- */

                pricing =
                    getStoredPricing(current);

                planName =
                    current.planName ??
                    current.pricingSnapshot?.planName ??
                    plan.name;

                snapshot =
                    current.pricingSnapshot
                        ? current.pricingSnapshot.toObject()
                        : undefined;

                startDate = new Date();

                const endDate =
                    calculateSubscriptionEnd(
                        startDate,
                        current.billingCycle
                    );

                /* -----------------------------------------
                   7. Find existing active subscription

                   Used to distinguish signup and upgrade.
                ----------------------------------------- */

                const previousSubscription =
                    await Subscription.findOne({
                        companyId: company._id,

                        status: {
                            $in: [
                                "active",
                                "expiring"
                            ]
                        },

                        paymentStatus: "paid"
                    })
                    .sort({
                        endDate: -1
                    })
                    .session(session);

                /* -----------------------------------------
                   8. Expire previous active subscription

                   Do not expire unrelated pending
                   purchases or change their payment status.
                ----------------------------------------- */

                await Subscription.updateMany(
                    {
                        companyId: company._id,

                        status: {
                            $in: [
                                "active",
                                "expiring"
                            ]
                        }
                    },

                    {
                        $set: {
                            status: "expired"
                        }
                    },

                    {
                        session
                    }
                );

                /* -----------------------------------------
                   9. Build subscription data
                ----------------------------------------- */

                const subscriptionData = {
                    companyId:
                        company._id,

                    planId:
                        current.planId,
                    planName,

                    orderId:
                        current._id,

                    billingCycle:
                        current.billingCycle,

                    employeeCount:
                        current.employeeCount ??
                        purchasedSeats,

                    purchasedSeats,

                    amount:
                        current.amount,

                    amountInPaise,

                    currency:
                        CURRENCY,

                    pricingVersion:
                        current.pricingVersion ??
                        1,

                    pricingSnapshot:
                        snapshot,

                    basePrice:
                        snapshot?.basePrice ??
                        current.amount,

                    pricePerEmployee:
                        snapshot?.pricePerEmployee ??
                        0,

                    startDate,

                    endDate,

                    nextBillingDate:
                        endDate,

                    status:
                        "active",

                    paymentStatus:
                        "paid",

                    gateway:
                        ONLINE_PAYMENT_GATEWAY,

                    source:
                        previousSubscription
                            ? "UPGRADE"
                            : "SIGNUP"
                };

                /* -----------------------------------------
                   10. Activate matching pending subscription

                   Only reuse a pending subscription that
                   is explicitly linked to this order.
                ----------------------------------------- */

                subscription =
                    await Subscription.findOne({
                        companyId: company._id,

                        orderId: current._id,

                        status: "pending",

                        paymentStatus: "pending"
                    }).session(session);

                if (subscription) {
                    subscription.set(
                        subscriptionData
                    );

                    await subscription.save({
                        session
                    });

                } else {
                    [subscription] =
                        await Subscription.create(
                            [subscriptionData],
                            { session }
                        );
                }

                /* -----------------------------------------
                   11. Update company subscription status
                ----------------------------------------- */

                company.subscriptionStatus =
                    "active";

                company.subscriptionStart =
                    startDate;

                company.subscriptionEnd =
                    endDate;

                company.planType =
                    planName;

                await company.save({
                    session
                });

                }

                /* -----------------------------------------
                   12. Create verified payment record
                ----------------------------------------- */

                await Payment.create(
                    [
                        {
                            orderId:
                                current._id,

                            companyId:
                                company._id,

                            subscriptionId:
                                subscription._id,

                            amount:
                                current.amount,

                            amountInPaise,

                            currency:
                                CURRENCY,

                            paymentGateway:
                                ONLINE_PAYMENT_GATEWAY,

                            transactionId,

                            paymentStatus:
                                "paid",

                            paidAt,

                            verifiedAt:
                                new Date()
                        }
                    ],

                    {
                        session
                    }
                );

                /* -----------------------------------------
                   13. Generate invoice

                   Invoice amount represents the subtotal.
                   totalAmount represents final payable.
                ----------------------------------------- */

                const [invoice] =
                    await Invoice.create(
                        [
                            {
                                orderId:
                                    current._id,

                                companyId:
                                    company._id,

                                subscriptionId:
                                    subscription._id,

                                invoiceNumber:
                                    `INV-${current.id}`,

                                type:
                                    current.orderType === "ADD_SEATS" ? "additional_seats" : "purchase",
                                additionalSeats: current.seatChange?.quantity,

                                planName,

                                billingCycle:
                                    current.billingCycle,

                                employeeCount:
                                    current.employeeCount ??
                                    purchasedSeats,

                                purchasedSeats,

                                basePrice:
                                    snapshot?.basePrice ??
                                    pricing.subtotal,

                                pricePerEmployee:
                                    snapshot?.pricePerEmployee ??
                                    0,

                                employeeCharges:
                                    snapshot?.employeeCharges ??
                                    0,

                                amount:
                                    pricing.subtotal,

                                discount:
                                    pricing.discountAmount,

                                tax:
                                    pricing.taxAmount,

                                taxPercent:
                                    pricing.taxPercent,

                                lateFee:
                                    0,

                                totalAmount:
                                    pricing.totalAmount,

                                amountInPaise,

                                currency:
                                    CURRENCY,

                                pricingSnapshot:
                                    snapshot,

                                paymentStatus:
                                    "paid",

                                paymentMethod:
                                    ONLINE_PAYMENT_GATEWAY,

                                transactionId,

                                invoiceDate:
                                    startDate,

                                dueDate:
                                    startDate,

                                paidAt
                            }
                        ],

                        {
                            session
                        }
                    );

                /* -----------------------------------------
                   14. Mark order as successfully verified

                   These fields are required by the updated
                   Order.js validation middleware.
                ----------------------------------------- */

                current.gatewayOrderId =
                    String(current._id);

                current.gatewayPaymentId =
                    transactionId;

                current.paidAmount =
                    current.amount;

                current.paidAmountInPaise =
                    amountInPaise;

                current.paymentMethod =
                    typeof paid.payment_group === "string"
                        ? paid.payment_group
                        : ONLINE_PAYMENT_GATEWAY;

                current.paymentVerified =
                    true;

                current.verifiedAt =
                    new Date();

                current.paidAt =
                    paidAt;

                current.subscriptionId =
                    subscription._id;

                current.invoiceId =
                    invoice._id;

                current.failureReason =
                    null;

                current.failedAt =
                    null;

                current.status =
                    "SUCCESS";

                await current.save({
                    session
                });
            },

            {
                readPreference:
                    "primary",

                readConcern: {
                    level: "snapshot"
                },

                writeConcern: {
                    w: "majority"
                }
            }
        );

    } finally {
        await session.endSession();
    }

    return Order.findById(order._id);
}

/* =========================================================
   FORMAT ORDER RESPONSE

   Only expose the fields needed by the checkout.
========================================================= */

const formatOrderResponse = (
    order,
    includePaymentSession = false
) => {
    return {
        success: true,
        orderType: order.orderType,
        additionalSeats: order.seatChange?.quantity,

        orderId:
            String(order._id),

        gatewayOrderId:
            order.gatewayOrderId ?? null,

        status:
            order.status,

        paymentStatus:
            order.status === "SUCCESS"
                ? "paid"
                : ["FAILED", "CANCELLED", "EXPIRED"]
                    .includes(order.status)
                    ? "failed"
                    : "pending",

        paymentVerified:
            order.paymentVerified === true,

        planId:
            order.planId,

        planName:
            order.planName,

        billingCycle:
            order.billingCycle,

        employeeCount:
            order.employeeCount ??
            order.pricingSnapshot?.employeeCount ??
            null,

        purchasedSeats:
            order.purchasedSeats ??
            order.pricingSnapshot?.purchasedSeats ??
            null,

        currency:
            order.currency ?? CURRENCY,

        amount:
            order.amount,

        amountInPaise:
            getOrderAmountInPaise(order),

        subscriptionId:
            order.subscriptionId ?? null,

        invoiceId:
            order.invoiceId ?? null,

        expiresAt:
            order.expiresAt ?? null,

        ...(includePaymentSession
            ? {
                payment_session_id:
                    order.paymentSessionId ?? null
            }
            : {})
    };
};

/* =========================================================
   POST /create-order

   Protected company-owner endpoint.

   Request body:
   {
       companyId,
       planId,
       billingCycle,
       employeeCount,
       expectedAmount
   }

   Required header:
   Idempotency-Key
========================================================= */

async function openPaymentSession(order, company, res) {
        /* -------------------------------------------------
           9. Recover or create Cashfree order
        ------------------------------------------------- */

        const remoteOrder =
            await createOrRecoverGatewayOrder(
                order,
                company
            );

        /* -------------------------------------------------
           10. Payment already completed
        ------------------------------------------------- */

        if (
            remoteOrder.order_status === "PAID"
        ) {
            order = await reconcile(order);

            if (order.status !== "SUCCESS") {
                throw fail(
                    503,
                    "Payment reconciliation pending",
                    "PAYMENT_RECONCILIATION_PENDING"
                );
            }

            return res.json(
                formatOrderResponse(order)
            );
        }

        /* -------------------------------------------------
           11. Handle expired gateway orders
        ------------------------------------------------- */

        if (
            remoteOrder.order_status === "EXPIRED"
        ) {
            await Order.updateOne(
                {
                    _id: order._id,

                    status: {
                        $in: PAYABLE_ORDER_STATUSES
                    }
                },

                {
                    $set: {
                        status: "EXPIRED",

                        failureReason:
                            "Payment session expired"
                    }
                }
            );

            throw fail(
                409,
                "Payment session expired. Create a new checkout.",
                "ORDER_EXPIRED"
            );
        }

        /* -------------------------------------------------
           12. Validate gateway session
        ------------------------------------------------- */

        if (
            remoteOrder.order_status !== "ACTIVE" ||

            typeof remoteOrder.payment_session_id
                !== "string" ||

            !remoteOrder.payment_session_id
        ) {
            throw fail(
                409,
                "Payment session is not available",
                "PAYMENT_SESSION_UNAVAILABLE"
            );
        }

        /* -------------------------------------------------
           13. Save payment session

           Conditional update prevents overwriting an
           order already marked SUCCESS by a webhook.
        ------------------------------------------------- */

        await Order.updateOne(
            {
                _id: order._id,

                status: {
                    $in: PAYABLE_ORDER_STATUSES
                }
            },

            {
                $set: {
                    gatewayOrderId:
                        String(order._id),

                    paymentSessionId:
                        remoteOrder.payment_session_id,

                    status:
                        "PENDING"
                }
            },

            {
                runValidators: true
            }
        );

        order =
            await findOrderWithSession({
                _id: order._id
            });

        if (!order) {
            throw fail(
                404,
                "Order not found",
                "ORDER_NOT_FOUND"
            );
        }

        if (order.status === "SUCCESS") {
            return res.json(
                formatOrderResponse(order)
            );
        }

        if (
            order.status !== "PENDING" ||
            !order.paymentSessionId
        ) {
            throw fail(
                409,
                "Order is no longer payable",
                "ORDER_NOT_PAYABLE"
            );
        }

        /* -------------------------------------------------
           14. Return secure payment session
        ------------------------------------------------- */

        return res.status(201).json(
            formatOrderResponse(
                order,
                true
            )
        );
}

router.post(
    "/create-order",

    protect,

    wrap(async (req, res) => {
        res.set(
            "Cache-Control",
            "no-store"
        );

        const {
            companyId,

            planId,

            billingCycle = "monthly",

            employeeCount: rawEmployeeCount,

            expectedAmount
        } = req.body || {};

        /* -------------------------------------------------
           1. Authorize company owner
        ------------------------------------------------- */

        const company =
            await owner(
                req,
                companyId
            );

        /* -------------------------------------------------
           2. Validate checkout selection
        ------------------------------------------------- */

        if (!isValidId(planId)) {
            throw fail(
                400,
                "Valid plan ID is required",
                "INVALID_PLAN_ID"
            );
        }

        validateBillingCycle(
            billingCycle
        );

        const employeeCount =
            rawEmployeeCount === undefined
                ? undefined
                : normalizeEmployeeCount(
                    rawEmployeeCount
                );

        if (expectedAmount === undefined) {
            throw fail(
                400,
                "Expected checkout amount is required",
                "EXPECTED_AMOUNT_REQUIRED"
            );
        }

        toPaise(
            expectedAmount,
            "expected amount",
            400
        );

        /* -------------------------------------------------
           3. Validate gateway configuration before
              creating a local paid order
        ------------------------------------------------- */

        cf();

        /* -------------------------------------------------
           4. Scope idempotency to company
        ------------------------------------------------- */

        const idempotencyKey =
            getIdempotencyKey(
                req,
                company._id
            );

        /* -------------------------------------------------
           5. Retrieve or create local order
        ------------------------------------------------- */

        let order =
            await findOrderWithSession({
                idempotencyKey
            });

        if (!order) {
            order = await createLocalOrder({
                company,

                planId,

                billingCycle,

                employeeCount,

                expectedAmount,

                idempotencyKey
            });
        }

        /* -------------------------------------------------
           6. Validate idempotent checkout selection
        ------------------------------------------------- */

        if (order.orderType === "ADD_SEATS") throw fail(409,"Idempotency key belongs to a seat order","ORDER_TYPE_MISMATCH");
        validateExistingOrder(
            order,
            {
                companyId:
                    company._id,

                planId,

                billingCycle,

                employeeCount,

                expectedAmount
            }
        );

        /* -------------------------------------------------
           7. Already successful order
        ------------------------------------------------- */

        if (order.status === "SUCCESS") {
            return res.json(
                formatOrderResponse(order)
            );
        }

        /* -------------------------------------------------
           8. Reject non-payable local order states
        ------------------------------------------------- */

        if (
            !PAYABLE_ORDER_STATUSES.includes(
                order.status
            )
        ) {
            // A late successful gateway payment must
            // still be reconciled.
            order = await reconcile(order);

            if (order.status === "SUCCESS") {
                return res.json(
                    formatOrderResponse(order)
                );
            }

            throw fail(
                409,
                "Order is no longer payable. Create a new checkout.",
                "ORDER_NOT_PAYABLE"
            );
        }

        return openPaymentSession(order, company, res);
    })
);

/* =========================================================
   VERIFY CASHFREE WEBHOOK SIGNATURE

   Signature:
   Base64(HMAC-SHA256(timestamp + raw request body))
========================================================= */

const verifyWebhookSignature = (req) => {
    const timestamp =
        req.get("x-webhook-timestamp");

    const signature =
        req.get("x-webhook-signature");

    const secret =
        process.env.CASHFREE_SECRET_KEY;

    if (
        !timestamp ||
        !signature ||
        !secret ||
        !Buffer.isBuffer(req.rawBody)
    ) {
        throw fail(
            401,
            "Invalid webhook signature",
            "INVALID_WEBHOOK_SIGNATURE"
        );
    }

    if (!/^\d{10,16}$/.test(timestamp)) {
        throw fail(
            401,
            "Invalid webhook timestamp",
            "INVALID_WEBHOOK_TIMESTAMP"
        );
    }

    // Reject malformed Base64 signatures.
    if (
        !/^[A-Za-z0-9+/]+={0,2}$/.test(
            signature
        )
    ) {
        throw fail(
            401,
            "Invalid webhook signature",
            "INVALID_WEBHOOK_SIGNATURE"
        );
    }

    const expected = crypto
        .createHmac(
            "sha256",
            secret
        )
        .update(timestamp)
        .update(req.rawBody)
        .digest();

    const actual = Buffer.from(
        signature,
        "base64"
    );

    if (
        actual.length !== expected.length ||
        !crypto.timingSafeEqual(
            actual,
            expected
        )
    ) {
        throw fail(
            401,
            "Invalid webhook signature",
            "INVALID_WEBHOOK_SIGNATURE"
        );
    }

    /*
       Do not reject legitimate delayed webhook retries
       solely because they are old.

       Replay safety is provided by:
       - Verified gateway payment lookup
       - Unique payment identifiers
       - Transactional reconciliation
       - Idempotent successful order handling
    */

    return true;
};

/* =========================================================
   POST /webhook

   Public endpoint protected by Cashfree HMAC signature.

   Do not add JWT authentication to this endpoint.
========================================================= */

router.post(
    "/webhook",

    wrap(async (req, res) => {
        /* -------------------------------------------------
           1. Verify webhook authenticity
        ------------------------------------------------- */

        verifyWebhookSignature(req);

        /* -------------------------------------------------
           2. Validate event
        ------------------------------------------------- */

        const event = req.body;

        if (
            !event ||
            typeof event !== "object"
        ) {
            throw fail(
                400,
                "Invalid webhook payload",
                "INVALID_WEBHOOK_PAYLOAD"
            );
        }

        // Preserve existing behavior for non-success
        // webhook events.
        if (
            event.type !==
            "PAYMENT_SUCCESS_WEBHOOK"
        ) {
            return res.status(200).json({
                success: true,
                message: "Event ignored"
            });
        }

        /* -------------------------------------------------
           3. Extract local order identifier
        ------------------------------------------------- */

        const orderId =
            event.data?.order?.order_id;

        if (!isValidId(orderId)) {
            throw fail(
                400,
                "Invalid webhook order ID",
                "INVALID_WEBHOOK_ORDER_ID"
            );
        }

        const order =
            await Order.findById(orderId);

        if (!order) {
            throw fail(
                404,
                "Order not found",
                "ORDER_NOT_FOUND"
            );
        }

        if (
            order.gateway !==
            ONLINE_PAYMENT_GATEWAY
        ) {
            throw fail(
                409,
                "Invalid order gateway",
                "INVALID_ORDER_GATEWAY"
            );
        }

        /* -------------------------------------------------
           4. Already reconciled

           Acknowledge duplicate webhook delivery.
        ------------------------------------------------- */

        if (order.status === "SUCCESS") {
            return res.status(200).json({
                success: true,

                message:
                    "Payment already processed",

                orderId:
                    String(order._id)
            });
        }

        /* -------------------------------------------------
           5. Verify webhook order information
        ------------------------------------------------- */

        const eventOrder =
            event.data?.order;

        if (
            eventOrder.order_currency &&
            eventOrder.order_currency !== CURRENCY
        ) {
            throw fail(
                409,
                "Webhook currency mismatch",
                "WEBHOOK_CURRENCY_MISMATCH"
            );
        }

        if (
            eventOrder.order_amount !== undefined &&
            !gatewayAmountMatches(
                eventOrder.order_amount,
                getOrderAmountInPaise(order)
            )
        ) {
            throw fail(
                409,
                "Webhook order amount mismatch",
                "WEBHOOK_AMOUNT_MISMATCH"
            );
        }

        /* -------------------------------------------------
           6. Independently verify and reconcile
        ------------------------------------------------- */

        const result =
            await reconcile(order);

        if (
            !result ||
            result.status !== "SUCCESS"
        ) {
            throw fail(
                503,
                "Payment not yet verified",
                "PAYMENT_VERIFICATION_PENDING"
            );
        }

        return res.status(200).json({
            success: true,

            message:
                "Payment processed successfully",

            orderId:
                String(result._id)
        });
    })
);

/* =========================================================
   GET /order/:orderId/status

   Protected company-owner endpoint.

   Allows recovery when:
   - Browser closes after payment
   - Frontend misses payment callback
   - Webhook delivery is delayed
========================================================= */

router.get(
    "/order/:orderId/status",

    protect,

    wrap(async (req, res) => {
        res.set(
            "Cache-Control",
            "no-store"
        );

        const { orderId } =
            req.params;

        if (!isValidId(orderId)) {
            throw fail(
                400,
                "Invalid order ID",
                "INVALID_ORDER_ID"
            );
        }

        let order =
            await Order.findOne({
                _id: orderId,

                companyId:
                    req.companyId
            });

        if (!order) {
            throw fail(
                404,
                "Order not found",
                "ORDER_NOT_FOUND"
            );
        }

        await owner(
            req,
            order.companyId
        );

        if (
            order.status !== "SUCCESS"
        ) {
            order =
                await reconcile(order);
        }

        if (!order) {
            throw fail(
                404,
                "Order not found",
                "ORDER_NOT_FOUND"
            );
        }

        return res.json(
            formatOrderResponse(order)
        );
    })
);

// Use the contracted rates, never the mutable plan catalogue.
function recurringQuote(sub, quantity) {
    const p = sub.pricingSnapshot;
    if (!p || !["per_employee","base_plus_employee"].includes(p.pricingType) || !Number.isSafeInteger(sub.purchasedSeats) || sub.purchasedSeats < 1 || p.discountPercent > 0) throw fail(409,"Subscription requires pricing migration or manual adjustment","SEAT_PRICING_UNAVAILABLE");
    const count = sub.purchasedSeats + quantity;
    if (!Number.isSafeInteger(count) || count > p.employeeLimit) throw fail(409,"Package capacity exceeded","PACKAGE_CAPACITY_EXCEEDED");
    return createPricingSnapshot({plan:{_id:sub.planId,name:sub.planName || p.planName || "Subscription",status:"active",currency:"INR",pricingType:p.pricingType,monthlyPrice:p.basePrice,yearlyPrice:p.basePrice,monthlyPricePerEmployee:p.pricePerEmployee,yearlyPricePerEmployee:p.pricePerEmployee,includedSeats:p.includedSeats ?? 0,minEmployees:p.minEmployees,employeeLimit:p.employeeLimit},employeeCount:count,billingCycle:sub.billingCycle,taxPercent:p.gstPercent ?? p.taxPercent ?? 0});
}
async function activeSeatSubscription(companyId, session) {
    const query = Subscription.findOne({companyId,status:{$in:["active","expiring"]},paymentStatus:"paid",startDate:{$lte:new Date()},endDate:{$gt:new Date()}}).sort({endDate:-1});
    if(session) query.session(session);
    const sub = await query;
    if(!sub) throw fail(409,"Active paid subscription required","SUBSCRIPTION_REQUIRED");
    return sub;
}
function seatQuote(sub, quantity, now) {
    const recurring = recurringQuote(sub,quantity);
    const p=sub.pricingSnapshot;
    const charge=prorate({rate:p.pricePerEmployee,quantity,start:sub.startDate,end:sub.endDate,now,taxPercent:p.gstPercent ?? p.taxPercent ?? 0});
    if(charge.totalAmount<=0) throw fail(409,"Seat charge rounds to zero; contact support","ZERO_SEAT_CHARGE");
    return {...charge,quantity,subscriptionId:String(sub._id),periodEnd:sub.endDate,quotedAt:now,recurring};
}
router.get("/subscription/current",protect,wrap(async(req,res)=>{
    const company=await owner(req,req.companyId);
    const sub=await activeSeatSubscription(company._id);
    const usedSeats=await require("../model/user").countDocuments({companyId:company._id});
    res.set("Cache-Control","no-store").json({success:true,subscription:sub,usedSeats,availableSeats:Math.max(0,(sub.purchasedSeats??sub.pricingSnapshot?.purchasedSeats??0)-usedSeats)});
}));
router.post("/seats/quote",protect,wrap(async(req,res)=>{
    const company=await owner(req,req.companyId);
    const quantity=normalizeEmployeeCount(req.body?.quantity);
    const sub=await activeSeatSubscription(company._id);
    res.set("Cache-Control","no-store").json({success:true,quote:seatQuote(sub,quantity,new Date())});
}));
router.post("/seats/purchase",protect,wrap(async(req,res)=>{
    const company=await owner(req,req.companyId);
    const quantity=normalizeEmployeeCount(req.body?.quantity);
    const key=getIdempotencyKey(req,company._id);
    cf();
    let order=await findOrderWithSession({idempotencyKey:key});
    if(!order){
        const session=await mongoose.startSession();
        try { await session.withTransaction(async()=>{
            await lockCompany(company._id,session);
            order=await Order.findOne({idempotencyKey:key}).session(session);
            if(order) return;
            const sub=await activeSeatSubscription(company._id,session);
            const pending=await Order.exists({companyId:company._id,orderType:"ADD_SEATS",status:{$in:["CREATED","PENDING"]}}).session(session);
            if(pending) throw fail(409,"Resolve existing seat order before purchasing again","SEAT_ORDER_PENDING");
            const now=new Date(req.body?.quotedAt);
            if(!Number.isFinite(+now)||Date.now()- +now>120000||+now>Date.now()) throw fail(409,"Refresh seat quote","QUOTE_EXPIRED");
            const q=seatQuote(sub,quantity,now);
            if(String(req.body?.subscriptionId)!==q.subscriptionId||toPaise(req.body?.expectedAmount)!==toPaise(q.totalAmount)) throw fail(409,"Seat quote changed","PRICE_MISMATCH");
            // One-time prorated charge represented as a fixed invoice line, not a recurring plan.
            const pricing=createPricingSnapshot({plan:{_id:sub.planId,name:sub.planName||sub.pricingSnapshot.planName||"Subscription",status:"active",currency:"INR",pricingType:"fixed",monthlyPrice:q.subtotal,yearlyPrice:q.subtotal,employeeLimit:quantity,minEmployees:1},employeeCount:quantity,billingCycle:sub.billingCycle,taxPercent:sub.pricingSnapshot.gstPercent??sub.pricingSnapshot.taxPercent??0});
            order=await Order.createFromPricing({companyId:company._id,planId:sub.planId,pricing,idempotencyKey:key,gateway:"cashfree",orderType:"ADD_SEATS",seatChange:{subscriptionId:sub._id,quantity,periodEnd:sub.endDate,quotedAt:now,recurringRate:sub.pricingSnapshot.pricePerEmployee},expiresAt:new Date(Math.min(Date.now()+30*60000,+sub.endDate)),session});
        }); } finally {await session.endSession();}
    }
    if(order.orderType!=="ADD_SEATS"||String(order.companyId)!==String(company._id)||order.seatChange.quantity!==quantity||toPaise(req.body?.expectedAmount)!==getOrderAmountInPaise(order)) throw fail(409,"Idempotency key mismatch","ORDER_TYPE_MISMATCH");
    if(order.status==="SUCCESS") return res.json(formatOrderResponse(order));
    if(!PAYABLE_ORDER_STATUSES.includes(order.status)) {order=await reconcile(order);if(order.status==="SUCCESS") return res.json(formatOrderResponse(order));throw fail(409,"Order no longer payable","ORDER_NOT_PAYABLE");}
    return openPaymentSession(order,company,res);
}));

/* =========================================================
   EXPORT ROUTER
========================================================= */

module.exports = router;
