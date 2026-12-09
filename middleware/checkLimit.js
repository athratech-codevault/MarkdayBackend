
"use strict";

const mongoose = require("mongoose");

const Subscription = require("../model/Subscription");
const Employee = require("../model/user");

/* =========================================================
   CONSTANTS
========================================================= */

const EMPLOYEE_PRICING_TYPES = new Set([
    "per_employee",
    "base_plus_employee"
]);

/* =========================================================
   VALIDATION HELPERS
========================================================= */

const isValidObjectId = (value) => {
    if (value instanceof mongoose.Types.ObjectId) {
        return true;
    }

    return (
        typeof value === "string" &&
        /^[a-fA-F0-9]{24}$/.test(value)
    );
};

const isValidEmployeeLimit = (value) => {
    return (
        Number.isSafeInteger(value) &&
        value > 0
    );
};

/* =========================================================
   RESOLVE EMPLOYEE CAPACITY

   Priority:

   1. Subscription purchased seats
   2. Saved pricing snapshot purchased seats
   3. Saved fixed-plan employee limit
   4. Legacy plan employee limit

   Employee-based subscriptions must never fall back
   to the maximum plan capacity.
========================================================= */

const resolveEmployeeLimit = (subscription) => {
    const snapshot = subscription.pricingSnapshot;

    const purchasedSeats =
        subscription.purchasedSeats ??
        snapshot?.purchasedSeats;

    // New subscription: use purchased employee capacity.
    if (purchasedSeats != null) {
        return isValidEmployeeLimit(purchasedSeats)
            ? purchasedSeats
            : null;
    }

    const pricingType =
        snapshot?.pricingType ??
        subscription.planId?.pricingType ??
        "fixed";

    // Employee-based subscription without purchased
    // capacity must not receive the entire plan limit.
    if (EMPLOYEE_PRICING_TYPES.has(pricingType)) {
        return null;
    }

    if (pricingType !== "fixed") {
        return null;
    }

    // Preserve the historical fixed-plan capacity.
    const legacyLimit =
        snapshot?.employeeLimit ??
        subscription.planId?.employeeLimit;

    return isValidEmployeeLimit(legacyLimit)
        ? legacyLimit
        : null;
};

/* =========================================================
   EMPLOYEE LIMIT MIDDLEWARE
========================================================= */

const checkEmployeeLimit = async (req, res, next) => {
    try {
        /* -------------------------------------------------
           1. Validate authenticated user
        ------------------------------------------------- */

        if (!req.user) {
            return res.status(401).json({
                success: false,
                code: "AUTHENTICATION_REQUIRED",
                message: "Authentication required."
            });
        }

        /* -------------------------------------------------
           2. Resolve authenticated company

           Never accept companyId from req.body.
        ------------------------------------------------- */

        const companyId =
            req.user.companyId?._id ??
            req.user.companyId ??
            req.companyId;

        if (!isValidObjectId(companyId)) {
            return res.status(403).json({
                success: false,
                code: "INVALID_COMPANY",
                message: "Invalid company access."
            });
        }

        // Prevent inconsistent tenant information.
        if (
            req.companyId != null &&
            String(req.companyId) !== String(companyId)
        ) {
            return res.status(403).json({
                success: false,
                code: "COMPANY_ACCESS_DENIED",
                message: "Company access denied."
            });
        }

        /* -------------------------------------------------
           3. Get current active subscription

           Select only fields required for this middleware.
        ------------------------------------------------- */

        const subscription = await Subscription.findOne({
            companyId,
            status: "active"
        })
            .sort({
                startDate: -1,
                createdAt: -1
            })
            .select(
                "_id " +
                "companyId " +
                "planId " +
                "status " +
                "paymentStatus " +
                "source " +
                "startDate " +
                "endDate " +
                "purchasedSeats " +
                "employeeCount " +
                "pricingSnapshot"
            )
            .populate({
                path: "planId",
                select:
                    "_id name employeeLimit pricingType"
            })
            .lean();

        /* -------------------------------------------------
           4. Validate subscription availability
        ------------------------------------------------- */

        if (!subscription) {
            return res.status(403).json({
                success: false,
                code: "NO_ACTIVE_SUBSCRIPTION",
                message: "No active subscription.",
                upgradeRequired: true
            });
        }

        /* -------------------------------------------------
           5. Validate subscription dates

           Do not rely only on cron jobs to expire
           subscriptions.
        ------------------------------------------------- */

        const now = Date.now();

        const startDate = subscription.startDate
            ? new Date(subscription.startDate).getTime()
            : NaN;

        const endDate = subscription.endDate
            ? new Date(subscription.endDate).getTime()
            : NaN;

        if (
            !Number.isFinite(startDate) ||
            !Number.isFinite(endDate) ||
            endDate <= startDate
        ) {
            console.error(
                "[EmployeeLimit] Invalid subscription dates:",
                String(subscription._id)
            );

            return res.status(403).json({
                success: false,
                code: "INVALID_SUBSCRIPTION",
                message:
                    "Subscription configuration is invalid. Please contact support."
            });
        }

        if (startDate > now) {
            return res.status(403).json({
                success: false,
                code: "SUBSCRIPTION_NOT_STARTED",
                message:
                    "Your subscription has not started yet."
            });
        }

        if (endDate <= now) {
            return res.status(403).json({
                success: false,
                code: "SUBSCRIPTION_EXPIRED",
                message:
                    "Your subscription has expired. Please renew your plan.",
                renewalRequired: true
            });
        }

        /* -------------------------------------------------
           6. Validate payment status

           Preserve active free-trial access.

           Paid subscriptions must have a paid status.
        ------------------------------------------------- */

        const isFreeTrial =
            subscription.source === "FREE_TRIAL" ||
            subscription.source === "FREE_SIGNUP";

        const paymentStatus =
            subscription.paymentStatus;

        const isPaymentAllowed =
            paymentStatus === "paid" ||
            (
                isFreeTrial &&
                (
                    paymentStatus === "pending" ||
                    paymentStatus == null
                )
            );

        if (!isPaymentAllowed) {
            return res.status(403).json({
                success: false,
                code: "SUBSCRIPTION_PAYMENT_REQUIRED",
                message:
                    "Subscription payment is incomplete or invalid.",
                paymentRequired: true
            });
        }

        /* -------------------------------------------------
           7. Resolve purchased employee capacity
        ------------------------------------------------- */

        const limit =
            resolveEmployeeLimit(subscription);

        if (!isValidEmployeeLimit(limit)) {
            console.error(
                "[EmployeeLimit] Invalid employee capacity:",
                {
                    companyId: String(companyId),
                    subscriptionId:
                        String(subscription._id)
                }
            );

            return res.status(403).json({
                success: false,
                code: "INVALID_EMPLOYEE_CAPACITY",
                message:
                    "Employee capacity is not configured correctly. Please contact support."
            });
        }

        /* -------------------------------------------------
           8. Count existing employees

           Preserve original counting behavior.

           All user documents belonging to the company
           count toward its employee capacity.
        ------------------------------------------------- */

        const count = await Employee.countDocuments({
            companyId
        });

        /* -------------------------------------------------
           9. Calculate available seats
        ------------------------------------------------- */

        const remainingSeats = Math.max(
            limit - count,
            0
        );

        const usagePercentage = Math.round(
            (count / limit) * 100
        );

        /* -------------------------------------------------
           10. Attach employee capacity information

           Available to downstream controllers without
           requiring another subscription lookup.
        ------------------------------------------------- */

        req.employeeLimit = limit;

        req.employeeCount = count;

        req.remainingEmployeeSeats =
            remainingSeats;

        req.employeeCapacity = {
            companyId: String(companyId),

            subscriptionId:
                String(subscription._id),

            planId:
                subscription.planId?._id ?? null,

            planName:
                subscription.planId?.name ?? null,

            purchasedSeats: limit,

            currentEmployees: count,

            remainingSeats,

            usagePercentage,

            limitReached: count >= limit,

            subscriptionEnd:
                subscription.endDate
        };

        /* -------------------------------------------------
           11. Enforce employee capacity
        ------------------------------------------------- */

        if (count >= limit) {
            return res.status(403).json({
                success: false,

                code: "EMPLOYEE_LIMIT_EXCEEDED",

                message:
                    "Employee limit exceeded. Upgrade plan required.",

                upgradeRequired: true,

                data: {
                    planName:
                        subscription.planId?.name ?? null,

                    employeeLimit: limit,

                    purchasedSeats: limit,

                    currentEmployees: count,

                    remainingSeats: 0,

                    usagePercentage
                }
            });
        }

        /* -------------------------------------------------
           12. Continue employee creation
        ------------------------------------------------- */

        return next();

    } catch (error) {
        // Avoid exposing database errors or internal
        // configuration details to the frontend.
        console.error(
            "[EmployeeLimit] Middleware error:",
            {
                name: error.name,
                code: error.code
            }
        );

        return res.status(500).json({
            success: false,
            code: "EMPLOYEE_LIMIT_CHECK_FAILED",
            message: "Limit check error."
        });
    }
};

/* =========================================================
   EXPORT MIDDLEWARE

   Existing import compatibility preserved.
========================================================= */

module.exports = checkEmployeeLimit;
