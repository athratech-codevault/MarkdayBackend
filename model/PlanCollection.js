
const mongoose = require("mongoose");

/* =========================================================
   REUSABLE VALIDATORS
========================================================= */

const isValidMoney = (value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return false;
    }

    if (value < 0) {
        return false;
    }

    const amountInPaise = Math.round(value * 100);

    return (
        Number.isSafeInteger(amountInPaise) &&
        Math.abs(value * 100 - amountInPaise) < 0.000001
    );
};

const isPositiveInteger = (value) => {
    return Number.isSafeInteger(value) && value > 0;
};

/* =========================================================
   PLAN SCHEMA
========================================================= */

const planSchema = new mongoose.Schema(
    {
        /* =================================================
           BASIC PLAN DETAILS
        ================================================= */

        name: {
            type: String,
            required: true,
            unique: true,
            trim: true
        },

        /* =================================================
           PRICING TYPE

           fixed:
           Existing fixed-price plans.

           per_employee:
           Employee count × per-employee price.

           base_plus_employee:
           Base plan price + employee charges.
        ================================================= */

        pricingType: {
            type: String,
            enum: [
                "fixed",
                "per_employee",
                "base_plus_employee"
            ],
            default: "fixed",
            required: true
        },

        /* =================================================
           EXISTING BASE PLAN PRICING
        ================================================= */

        monthlyPrice: {
            type: Number,
            required: true,
            min: 0,
            validate: {
                validator: isValidMoney,
                message: "Invalid monthly plan price"
            }
        },

        yearlyPrice: {
            type: Number,
            required: true,
            min: 0,
            validate: {
                validator: isValidMoney,
                message: "Invalid yearly plan price"
            }
        },

        /* =================================================
           NEW PER-EMPLOYEE PRICING

           Monthly price:
           Charge per employee for one month.

           Yearly price:
           Charge per employee for one complete year.
        ================================================= */

        monthlyPricePerEmployee: {
            type: Number,
            min: 0,
            required: function () {
                return [
                    "per_employee",
                    "base_plus_employee"
                ].includes(this.pricingType);
            },
            validate: {
                validator: isValidMoney,
                message: "Invalid monthly price per employee"
            }
        },

        yearlyPricePerEmployee: {
            type: Number,
            min: 0,
            required: function () {
                return [
                    "per_employee",
                    "base_plus_employee"
                ].includes(this.pricingType);
            },
            validate: {
                validator: isValidMoney,
                message: "Invalid yearly price per employee"
            }
        },

        /* =================================================
           CURRENCY
        ================================================= */

        currency: {
            type: String,
            enum: ["INR"],
            default: "INR",
            required: true
        },

        /* =================================================
           EMPLOYEE LIMIT CONFIGURATION
        ================================================= */

        minEmployees: {
            type: Number,
            default: 1,
            required: true,
            min: 1,
            validate: {
                validator: isPositiveInteger,
                message: "Minimum employees must be a positive integer"
            }
        },

        includedSeats: { type: Number, default: 0, min: 0, validate: Number.isSafeInteger },

        employeeLimit: {
            type: Number,
            required: true,
            min: 1,
            validate: {
                validator: isPositiveInteger,
                message: "Employee limit must be a positive integer"
            }
        },

        /* =================================================
           EXISTING PLAN FEATURES

           All existing features are preserved.
        ================================================= */

        features: {
            attendance: {
                type: Boolean,
                default: true
            },

            employeeManagement: {
                type: Boolean,
                default: true
            },

            leaveManagement: {
                type: Boolean,
                default: true
            },

            payroll: {
                type: Boolean,
                default: false
            },

            gpsTracking: {
                type: Boolean,
                default: false
            },

            selfieAttendance: {
                type: Boolean,
                default: false
            },

            reports: {
                type: Boolean,
                default: false
            },

            multiBranch: {
                type: Boolean,
                default: false
            },

            apiAccess: {
                type: Boolean,
                default: false
            }
        },

        /* =================================================
           PLAN STATUS
        ================================================= */

        status: {
            type: String,
            enum: [
                "active",
                "inactive"
            ],
            default: "active"
        }
    },
    {
        timestamps: true
    }
);

/* =========================================================
   CROSS-FIELD VALIDATION
========================================================= */

planSchema.pre("validate", function () {
    const pricingType = this.pricingType || "fixed";
    if (this.includedSeats > this.employeeLimit || (pricingType === "per_employee" && this.includedSeats !== 0)) this.invalidate("includedSeats", "Invalid included seats for plan");

    // Minimum employees cannot exceed the maximum limit.
    if (
        Number.isFinite(this.minEmployees) &&
        Number.isFinite(this.employeeLimit) &&
        this.minEmployees > this.employeeLimit
    ) {
        this.invalidate(
            "minEmployees",
            "Minimum employees cannot exceed employee limit"
        );
    }

    // Employee-based plans require explicit employee rates.
    if (
        pricingType === "per_employee" ||
        pricingType === "base_plus_employee"
    ) {
        if (!isValidMoney(this.monthlyPricePerEmployee)) {
            this.invalidate(
                "monthlyPricePerEmployee",
                "A valid monthly per-employee price is required"
            );
        }

        if (!isValidMoney(this.yearlyPricePerEmployee)) {
            this.invalidate(
                "yearlyPricePerEmployee",
                "A valid yearly per-employee price is required"
            );
        }
    }

    // Pure per-employee plans must not include a base fee.
    if (pricingType === "per_employee") {
        if (this.monthlyPrice !== 0) {
            this.invalidate(
                "monthlyPrice",
                "Monthly base price must be zero for per-employee plans"
            );
        }

        if (this.yearlyPrice !== 0) {
            this.invalidate(
                "yearlyPrice",
                "Yearly base price must be zero for per-employee plans"
            );
        }
    }
});

/* =========================================================
   PLAN INDEXES
========================================================= */

planSchema.index({ status: 1 });

/* =========================================================
   EXPORT MODEL

   Existing model name preserved.
========================================================= */

module.exports = mongoose.model(
    "Plan",
    planSchema
);
