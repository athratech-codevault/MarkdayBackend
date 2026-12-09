
require("dotenv").config();

const mongoose = require("mongoose");
const Plan = require("./model/PlanCollection");

/* =========================================================
   ENVIRONMENT CONFIGURATION
========================================================= */

const MONGO_URI = process.env.MONGO_URI;

const ENABLE_EMPLOYEE_PRICING =
    process.argv.includes("--enable-employee-pricing");

/* =========================================================
   PLAN CONFIGURATION

   IMPORTANT:
   Employee-based pricing must only be enabled after
   all payment and subscription routes are updated.
========================================================= */

const PLAN_CONFIG = [
    {
        name: "Free",

        legacyPricing: {
            pricingType: "fixed",
            monthlyPrice: 0,
            yearlyPrice: 0
        },

        employeePricing: {
            pricingType: "fixed",
            monthlyPrice: 0,
            yearlyPrice: 0,
            monthlyPricePerEmployee: 0,
            yearlyPricePerEmployee: 0
        },

        currency: "INR",

        minEmployees: 1,
        employeeLimit: 10,

        features: {
            attendance: true,
            employeeManagement: true,
            leaveManagement: false,
            payroll: false,
            gpsTracking: false,
            selfieAttendance: false,
            reports: false,
            multiBranch: false,
            apiAccess: false
        },

        status: "active"
    },

    {
        name: "Growth",

        legacyPricing: {
            pricingType: "fixed",
            monthlyPrice: 2999,
            yearlyPrice: 29999
        },

        employeePricing: {
            pricingType: "per_employee",
            monthlyPrice: 0,
            yearlyPrice: 0,
            monthlyPricePerEmployee: 49,
            yearlyPricePerEmployee: 499
        },

        currency: "INR",

        minEmployees: 1,
        employeeLimit: 100,

        features: {
            attendance: true,
            employeeManagement: true,
            leaveManagement: true,
            payroll: true,
            gpsTracking: true,
            selfieAttendance: true,
            reports: false,
            multiBranch: false,
            apiAccess: false
        },

        status: "active"
    },

    {
        name: "Business",

        legacyPricing: {
            pricingType: "fixed",
            monthlyPrice: 5999,
            yearlyPrice: 59999
        },

        employeePricing: {
            pricingType: "per_employee",
            monthlyPrice: 0,
            yearlyPrice: 0,
            monthlyPricePerEmployee: 99,
            yearlyPricePerEmployee: 999
        },

        currency: "INR",

        minEmployees: 1,
        employeeLimit: 250,

        features: {
            attendance: true,
            employeeManagement: true,
            leaveManagement: true,
            payroll: true,
            gpsTracking: true,
            selfieAttendance: true,
            reports: false,
            multiBranch: false,
            apiAccess: false
        },

        status: "active"
    }
];

/* =========================================================
   BUILD PLAN DOCUMENT
========================================================= */

const buildPlanData = (config) => {
    const pricing = ENABLE_EMPLOYEE_PRICING
        ? config.employeePricing
        : config.legacyPricing;

    return {
        name: config.name,

        ...pricing,

        currency: config.currency,

        minEmployees: config.minEmployees,
        employeeLimit: config.employeeLimit,

        features: {
            ...config.features
        },

        status: config.status
    };
};

/* =========================================================
   VALIDATE PLAN CONFIGURATION
========================================================= */

const validatePlanConfigurations = async () => {
    const names = new Set();

    for (const config of PLAN_CONFIG) {
        if (names.has(config.name)) {
            throw new Error(
                `Duplicate plan configuration: ${config.name}`
            );
        }

        names.add(config.name);

        const planData = buildPlanData(config);

        const plan = new Plan(planData);

        // Execute complete Mongoose document validation,
        // including cross-field validation middleware.
        await plan.validate();
    }

    console.log("Plan configurations validated successfully");
};

/* =========================================================
   DATABASE CONNECTION
========================================================= */

const connectDB = async () => {
    if (!MONGO_URI) {
        throw new Error(
            "MONGO_URI is missing from environment variables"
        );
    }

    await mongoose.connect(MONGO_URI, {
        serverSelectionTimeoutMS: 10000,
        connectTimeoutMS: 10000
    });

    console.log("MongoDB connected successfully");

    // Ensure the unique plan-name index is available.
    await Plan.init();
};

/* =========================================================
   CREATE MISSING PLAN

   Existing plans are not overwritten.
========================================================= */

const createMissingPlan = async (config) => {
    const planData = buildPlanData(config);

    try {
        const result = await Plan.updateOne(
            {
                name: config.name
            },
            {
                $setOnInsert: {
                    ...planData,
                    createdAt: new Date(),
                    updatedAt: new Date()
                }
            },
            {
                upsert: true,
                runValidators: true,
                setDefaultsOnInsert: true,

                // Prevent updating timestamps of existing plans.
                timestamps: false
            }
        );

        if (result.upsertedCount > 0) {
            console.log(`Created plan: ${config.name}`);

            return "created";
        }

        console.log(
            `Skipped existing plan: ${config.name}`
        );

        return "skipped";

    } catch (error) {
        // Handle a concurrent seed inserting the same plan.
        if (error.code === 11000) {
            const existing = await Plan.exists({
                name: config.name
            });

            if (existing) {
                console.log(
                    `Plan already exists: ${config.name}`
                );

                return "skipped";
            }
        }

        throw error;
    }
};

/* =========================================================
   MIGRATE EXISTING PLAN PRICING

   Only runs with:
   --enable-employee-pricing

   Existing features, limits, status and plan ID
   are preserved.
========================================================= */

const migratePlanPricing = async (config) => {
    const existingPlan = await Plan.findOne({
        name: config.name
    });

    if (!existingPlan) {
        return createMissingPlan(config);
    }

    // Preserve the Free plan and any custom configuration.
    if (config.name === "Free") {
        console.log("Skipped Free plan pricing migration");

        return "skipped";
    }

    const pricing = config.employeePricing;

    // Avoid resetting already migrated or custom-priced plans.
    if (
        existingPlan.pricingType === "per_employee" ||
        existingPlan.pricingType === "base_plus_employee"
    ) {
        console.log(
            `Skipped employee-based plan: ${config.name}`
        );

        return "skipped";
    }

    // Do not overwrite custom fixed-price configurations.
    if (
        existingPlan.monthlyPrice !==
            config.legacyPricing.monthlyPrice ||
        existingPlan.yearlyPrice !==
            config.legacyPricing.yearlyPrice
    ) {
        console.warn(
            `Skipped custom-priced plan: ${config.name}`
        );

        return "skipped";
    }

    existingPlan.pricingType = pricing.pricingType;

    existingPlan.monthlyPrice = pricing.monthlyPrice;

    existingPlan.yearlyPrice = pricing.yearlyPrice;

    existingPlan.monthlyPricePerEmployee =
        pricing.monthlyPricePerEmployee;

    existingPlan.yearlyPricePerEmployee =
        pricing.yearlyPricePerEmployee;

    existingPlan.currency =
        existingPlan.currency ?? config.currency;

    existingPlan.minEmployees =
        existingPlan.minEmployees ?? config.minEmployees;

    // Full document validation and save middleware.
    await existingPlan.save();

    console.log(
        `Migrated plan to employee pricing: ${config.name}`
    );

    return "updated";
};

/* =========================================================
   MAIN SEED FUNCTION
========================================================= */

const seedPlans = async () => {
    const summary = {
        created: 0,
        updated: 0,
        skipped: 0
    };

    try {
        console.log("Starting plan seed...");

        console.log(
            "Execution mode:",
            ENABLE_EMPLOYEE_PRICING
                ? "EMPLOYEE PRICING MIGRATION"
                : "SAFE SEED"
        );

        // Validate configuration before database writes.
        await validatePlanConfigurations();

        await connectDB();

        for (const config of PLAN_CONFIG) {
            const result = ENABLE_EMPLOYEE_PRICING
                ? await migratePlanPricing(config)
                : await createMissingPlan(config);

            summary[result]++;
        }

        console.log("\n================================");
        console.log("PLAN SEED SUMMARY");
        console.log("================================");

        console.table(summary);

        console.log(
            "Plan seed completed successfully"
        );

    } catch (error) {
        console.error(
            "Plan seed failed:",
            error.message
        );

        process.exitCode = 1;

    } finally {
        try {
            await mongoose.disconnect();

            console.log(
                "MongoDB connection closed"
            );

        } catch (error) {
            console.error(
                "Database disconnect failed:",
                error.message
            );

            process.exitCode = 1;
        }
    }
};

/* =========================================================
   EXECUTE SCRIPT
========================================================= */

seedPlans();
