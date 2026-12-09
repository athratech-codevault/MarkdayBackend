
"use strict";

const express = require("express");
const mongoose = require("mongoose");
const PDFDocument = require("pdfkit");
const path = require("path");
const fs = require("fs");

const router = express.Router();

/* =========================================================
   MODELS
========================================================= */

const Invoice = require("../model/Invoice");
const Company = require("../model/Company");

/* =========================================================
   MIDDLEWARE
========================================================= */

const {
    protect,
    authorize
} = require("../middleware/auth");

/* =========================================================
   CONFIGURATION
========================================================= */

const COLORS = Object.freeze({
    primary: "#172554",
    text: "#0F172A",
    muted: "#64748B",
    border: "#E2E8F0",
    surface: "#F8FAFC",
    success: "#15803D",
    successLight: "#F0FDF4",
    warning: "#B45309",
    warningLight: "#FFFBEB",
    danger: "#B91C1C",
    dangerLight: "#FEF2F2",
    white: "#FFFFFF"
});

const PAGE = Object.freeze({
    margin: 40,
    footerSpace: 65
});

const PRICING_TYPES = new Set([
    "fixed",
    "per_employee",
    "base_plus_employee"
]);

const FONT_REGULAR_PATH = path.join(
    __dirname,
    "../assets/fonts/NotoSans-Regular.ttf"
);

const FONT_BOLD_PATH = path.join(
    __dirname,
    "../assets/fonts/NotoSans-Bold.ttf"
);

/* =========================================================
   SUPPLIER CONFIGURATION

   Supplier information belongs to Markday,
   not the purchasing company.
========================================================= */

const getSupplierDetails = () => ({
    name:
        process.env.INVOICE_SUPPLIER_NAME ||
        "Markday",

    legalName:
        process.env.INVOICE_SUPPLIER_LEGAL_NAME ||
        "",

    address:
        process.env.INVOICE_SUPPLIER_ADDRESS ||
        "",

    email:
        process.env.INVOICE_SUPPLIER_EMAIL ||
        "",

    phone:
        process.env.INVOICE_SUPPLIER_PHONE ||
        "",

    website:
        process.env.INVOICE_SUPPLIER_WEBSITE ||
        "",

    gstin:
        process.env.INVOICE_SUPPLIER_GSTIN ||
        ""
});

/* =========================================================
   ERROR HANDLING
========================================================= */

class InvoiceError extends Error {
    constructor(statusCode, message, code) {
        super(message);

        this.name = "InvoiceError";
        this.statusCode = statusCode;
        this.code = code;
    }
}

const fail = (
    statusCode,
    message,
    code = "INVOICE_ERROR"
) => new InvoiceError(
    statusCode,
    message,
    code
);

/* =========================================================
   VALIDATION HELPERS
========================================================= */

const isValidObjectId = (value) => {
    return (
        value instanceof mongoose.Types.ObjectId ||

        (
            typeof value === "string" &&
            /^[a-fA-F0-9]{24}$/.test(value)
        )
    );
};

const isPositiveInteger = (value) => {
    return (
        Number.isSafeInteger(value) &&
        value > 0
    );
};

const cleanText = (
    value,
    fallback = "-",
    maxLength = 1000
) => {
    if (
        value === null ||
        value === undefined
    ) {
        return fallback;
    }

    if (
        typeof value !== "string" &&
        typeof value !== "number"
    ) {
        return fallback;
    }

    const result = String(value)
        .replace(
            /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,
            ""
        )
        .trim()
        .slice(0, maxLength);

    return result || fallback;
};

const firstDefined = (...values) => {
    return values.find(
        (value) =>
            value !== null &&
            value !== undefined
    );
};

const safeFilename = (value) => {
    const filename = cleanText(
        value,
        "invoice",
        120
    )
        .replace(
            /[^a-zA-Z0-9_-]/g,
            "_"
        )
        .replace(/^_+|_+$/g, "");

    return filename || "invoice";
};

/* =========================================================
   MONEY HELPERS

   All calculations are performed using integer paise.
========================================================= */

const toPaise = (
    value,
    fieldName = "amount"
) => {
    if (
        typeof value !== "number" &&
        typeof value !== "string"
    ) {
        throw fail(
            409,
            `Invalid invoice ${fieldName}`,
            "INVALID_INVOICE_AMOUNT"
        );
    }

    if (
        typeof value === "string" &&
        !/^\d+(\.\d{1,2})?$/.test(value)
    ) {
        throw fail(
            409,
            `Invalid invoice ${fieldName}`,
            "INVALID_INVOICE_AMOUNT"
        );
    }

    const amount = Number(value);

    const paise = Math.round(
        amount * 100
    );

    if (
        !Number.isFinite(amount) ||
        amount < 0 ||
        !Number.isSafeInteger(paise) ||
        Math.abs(
            amount * 100 - paise
        ) > 0.000001
    ) {
        throw fail(
            409,
            `Invalid invoice ${fieldName}`,
            "INVALID_INVOICE_AMOUNT"
        );
    }

    return paise;
};

const safeAdd = (...values) => {
    const result = values.reduce(
        (total, value) =>
            total + BigInt(value),

        0n
    );

    if (
        result >
        BigInt(Number.MAX_SAFE_INTEGER)
    ) {
        throw fail(
            409,
            "Invoice amount exceeds supported range",
            "AMOUNT_OVERFLOW"
        );
    }

    return Number(result);
};

const safeMultiply = (amount, quantity) => {
    const result =
        BigInt(amount) *
        BigInt(quantity);

    if (
        result >
        BigInt(Number.MAX_SAFE_INTEGER)
    ) {
        throw fail(
            409,
            "Invoice amount exceeds supported range",
            "AMOUNT_OVERFLOW"
        );
    }

    return Number(result);
};

const moneyFormatter =
    new Intl.NumberFormat("en-IN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });

const formatMoney = (
    paise,
    currencySymbol = "INR "
) => {
    return (
        currencySymbol +
        moneyFormatter.format(
            paise / 100
        )
    );
};

/* =========================================================
   DATE HELPERS
========================================================= */

const dateFormatter =
    new Intl.DateTimeFormat("en-IN", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "Asia/Kolkata"
    });

const formatDate = (value) => {
    if (!value) {
        return "-";
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return "-";
    }

    return dateFormatter.format(date);
};

const formatBillingCycle = (cycle) => {
    const value = cleanText(
        cycle,
        "Subscription",
        30
    ).toLowerCase();

    if (value === "monthly") {
        return "Monthly";
    }

    if (value === "yearly") {
        return "Yearly";
    }

    return cleanText(cycle);
};

/* =========================================================
   ADDRESS FORMATTER

   Supports legacy string addresses and structured
   billing addresses.
========================================================= */

const formatAddress = (address) => {
    if (!address) {
        return "";
    }

    if (typeof address === "string") {
        return cleanText(
            address,
            "",
            1000
        );
    }

    if (
        typeof address !== "object" ||
        Array.isArray(address)
    ) {
        return "";
    }

    return [
        address.addressLine1,
        address.addressLine2,
        address.street,
        address.city,
        address.state,
        address.pincode ??
            address.postalCode ??
            address.zipCode,
        address.country
    ]
        .map((value) =>
            cleanText(value, "", 200)
        )
        .filter(Boolean)
        .join(", ");
};

/* =========================================================
   AUTHENTICATED COMPANY ACCESS
========================================================= */

const getAuthenticatedCompanyId = (req) => {
    const companyId =
        req.user?.companyId?._id ??
        req.user?.companyId ??
        req.companyId;

    if (
        !req.user ||
        !isValidObjectId(companyId)
    ) {
        throw fail(
            403,
            "Company access denied",
            "COMPANY_ACCESS_DENIED"
        );
    }

    if (
        req.companyId != null &&
        String(req.companyId) !==
            String(companyId)
    ) {
        throw fail(
            403,
            "Company access denied",
            "COMPANY_ACCESS_DENIED"
        );
    }

    return companyId;
};

/* =========================================================
   PAYMENT STATUS CONFIGURATION
========================================================= */

const getPaymentStatus = (status) => {
    const normalized = cleanText(
        status,
        "pending",
        30
    ).toLowerCase();

    const statuses = {
        paid: {
            label: "PAID",
            color: COLORS.success,
            background: COLORS.successLight
        },

        pending: {
            label: "PENDING",
            color: COLORS.warning,
            background: COLORS.warningLight
        },

        overdue: {
            label: "OVERDUE",
            color: COLORS.danger,
            background: COLORS.dangerLight
        },

        failed: {
            label: "FAILED",
            color: COLORS.danger,
            background: COLORS.dangerLight
        },

        refunded: {
            label: "REFUNDED",
            color: COLORS.muted,
            background: COLORS.surface
        },

        cancelled: {
            label: "CANCELLED",
            color: COLORS.muted,
            background: COLORS.surface
        }
    };

    return {
        value: normalized,

        ...(
            statuses[normalized] ||
            {
                label: "UNKNOWN",
                color: COLORS.muted,
                background: COLORS.surface
            }
        )
    };
};

/* =========================================================
   INVOICE PRICING NORMALIZATION

   Supports:
   1. Legacy fixed-price invoices
   2. Per-employee invoices
   3. Base + per-employee invoices
   4. Historical pricing snapshots
   5. GST, discounts and late fees

   Never read current Plan prices here.
========================================================= */

const normalizeInvoicePricing = (invoice) => {
    const snapshot =
        invoice.pricingSnapshot || {};

    const pricingType =
        firstDefined(
            snapshot.pricingType,
            invoice.pricingType,
            "fixed"
        );

    if (!PRICING_TYPES.has(pricingType)) {
        throw fail(
            409,
            "Unsupported invoice pricing configuration",
            "INVALID_PRICING_TYPE"
        );
    }

    const currency = firstDefined(
        invoice.currency,
        snapshot.currency,
        "INR"
    );

    if (currency !== "INR") {
        throw fail(
            409,
            "Unsupported invoice currency",
            "INVALID_CURRENCY"
        );
    }

    const planName = cleanText(
        firstDefined(
            invoice.planName,
            snapshot.planName
        ),

        "Subscription Plan",

        150
    );

    const billingCycle =
        firstDefined(
            invoice.billingCycle,
            snapshot.billingCycle,
            "monthly"
        );

    const employeeCount =
        firstDefined(
            invoice.purchasedSeats,
            snapshot.purchasedSeats,
            invoice.employeeCount,
            snapshot.employeeCount,
            null
        );

    const items = [];

    let basePrice = 0;

    let pricePerEmployee = 0;

    let employeeCharges = 0;

    let subtotal = 0;

    /* -----------------------------------------------------
       LEGACY FIXED PRICING
    ----------------------------------------------------- */

    if (pricingType === "fixed") {
        subtotal = toPaise(
            firstDefined(
                snapshot.subtotal,
                invoice.subtotal,
                invoice.amount,
                0
            ),

            "subtotal"
        );

        basePrice = subtotal;

        items.push({
            description:
                invoice.type === "additional_seats" ? `Additional employee seats (${invoice.additionalSeats}) - prorated charge` : `${planName} - ${formatBillingCycle(billingCycle)} subscription`,

            quantity: 1,

            unitPrice: subtotal,

            amount: subtotal
        });
    }

    /* -----------------------------------------------------
       EMPLOYEE-BASED PRICING
    ----------------------------------------------------- */

    else {
        if (
            !isPositiveInteger(employeeCount)
        ) {
            throw fail(
                409,
                "Invoice employee quantity is invalid",
                "INVALID_EMPLOYEE_QUANTITY"
            );
        }

        basePrice = toPaise(
            firstDefined(
                snapshot.basePrice,
                invoice.basePrice,
                0
            ),

            "base price"
        );

        const storedRate = firstDefined(
            snapshot.pricePerEmployee,
            invoice.pricePerEmployee
        );

        if (storedRate === undefined) {
            throw fail(
                409,
                "Invoice employee pricing snapshot is missing",
                "MISSING_EMPLOYEE_PRICE"
            );
        }

        pricePerEmployee = toPaise(
            storedRate,
            "employee unit price"
        );

        if (
            pricingType === "per_employee" &&
            basePrice !== 0
        ) {
            throw fail(
                409,
                "Invoice base price does not match pricing type",
                "INVALID_BASE_PRICE"
            );
        }

        employeeCharges = safeMultiply(
            pricePerEmployee,
            Math.max(0, employeeCount - (snapshot.includedSeats ?? 0))
        );

        const storedEmployeeCharges =
            firstDefined(
                snapshot.employeeCharges,
                invoice.employeeCharges
            );

        if (
            storedEmployeeCharges !== undefined &&
            toPaise(
                storedEmployeeCharges,
                "employee charges"
            ) !== employeeCharges
        ) {
            throw fail(
                409,
                "Invoice employee charges require reconciliation",
                "EMPLOYEE_CHARGE_MISMATCH"
            );
        }

        subtotal = safeAdd(
            basePrice,
            employeeCharges
        );

        const storedSubtotal =
            firstDefined(
                snapshot.subtotal,
                invoice.subtotal
            );

        if (
            storedSubtotal !== undefined &&
            toPaise(
                storedSubtotal,
                "subtotal"
            ) !== subtotal
        ) {
            throw fail(
                409,
                "Invoice subtotal requires reconciliation",
                "SUBTOTAL_MISMATCH"
            );
        }

        if (
            pricingType ===
                "base_plus_employee" ||
            basePrice > 0
        ) {
            items.push({
                description:
                    `${planName} - Base subscription`,

                quantity: 1,

                unitPrice: basePrice,

                amount: basePrice
            });
        }

        items.push({
            description:
                `Employee licences - ${formatBillingCycle(billingCycle)}`,

            quantity: Math.max(0, employeeCount - (snapshot.includedSeats ?? 0)),

            unitPrice: pricePerEmployee,

            amount: employeeCharges
        });
    }

    /* -----------------------------------------------------
       DISCOUNT, GST AND LATE FEES
    ----------------------------------------------------- */

    const discount = toPaise(
        firstDefined(
            snapshot.discountAmount,
            invoice.discountAmount,
            invoice.discount,
            0
        ),

        "discount"
    );

    const tax = toPaise(
        firstDefined(
            snapshot.taxAmount,
            snapshot.gstAmount,
            invoice.taxAmount,
            invoice.gstAmount,
            invoice.tax,
            0
        ),

        "tax"
    );

    const lateFee = toPaise(
        firstDefined(
            invoice.lateFee,
            snapshot.lateFee,
            0
        ),

        "late fee"
    );

    const taxPercent = firstDefined(
        snapshot.taxPercent,
        snapshot.gstPercent,
        invoice.taxPercent,
        invoice.gstPercent,
        null
    );

    if (
        taxPercent != null &&
        (
            !Number.isFinite(Number(taxPercent)) ||
            Number(taxPercent) < 0 ||
            Number(taxPercent) > 100
        )
    ) {
        throw fail(
            409,
            "Invalid invoice tax percentage",
            "INVALID_TAX_PERCENTAGE"
        );
    }

    if (discount > subtotal) {
        throw fail(
            409,
            "Invoice discount exceeds subtotal",
            "INVALID_DISCOUNT"
        );
    }

    const taxableAmount =
        subtotal - discount;

    const calculatedTotal = safeAdd(
        taxableAmount,
        tax,
        lateFee
    );

    /* -----------------------------------------------------
       AUTHORITATIVE INVOICE TOTAL

       Preserve the issued invoice total.

       Do not silently rewrite historical financial data.
    ----------------------------------------------------- */

    const storedTotal = firstDefined(
        invoice.totalAmount,
        snapshot.totalAmount
    );

    const totalAmount =
        storedTotal !== undefined
            ? toPaise(
                storedTotal,
                "total amount"
            )
            : calculatedTotal;

    const hasPricingSnapshot =
        invoice.pricingSnapshot != null;

    if (
        totalAmount !== calculatedTotal &&
        (
            pricingType !== "fixed" ||
            hasPricingSnapshot
        )
    ) {
        throw fail(
            409,
            "Invoice total requires financial reconciliation",
            "INVOICE_TOTAL_MISMATCH"
        );
    }

    /*
       Legacy invoices may have an incomplete
       financial breakdown.

       Show an explicit adjustment instead of
       inventing GST or discount values.
    */

    const legacyAdjustment =
        totalAmount - calculatedTotal;

    /* -----------------------------------------------------
       PAYMENT AND OUTSTANDING BALANCE
    ----------------------------------------------------- */

    const paymentStatus =
        getPaymentStatus(
            invoice.paymentStatus
        );

    let paidAmount = 0;

    if (
        paymentStatus.value === "paid"
    ) {
        paidAmount = totalAmount;

    } else if (
        invoice.paidAmount != null
    ) {
        paidAmount = toPaise(
            invoice.paidAmount,
            "paid amount"
        );
    }

    if (paidAmount > totalAmount) {
        throw fail(
            409,
            "Invoice payment exceeds invoice total",
            "INVALID_PAID_AMOUNT"
        );
    }

    const isClosed = [
        "paid",
        "refunded",
        "cancelled"
    ].includes(
        paymentStatus.value
    );

    const amountDue = isClosed
        ? 0
        : totalAmount - paidAmount;

    return {
        currency,

        pricingType,

        planName,

        billingCycle,

        employeeCount:
            isPositiveInteger(employeeCount)
                ? employeeCount
                : null,

        items,

        basePrice,

        pricePerEmployee,

        employeeCharges,

        subtotal,

        discount,

        taxableAmount,

        tax,

        taxPercent,

        lateFee,

        legacyAdjustment,

        totalAmount,

        paidAmount,

        amountDue,

        paymentStatus
    };
};

/* =========================================================
   PDF FONT CONFIGURATION

   Optional Unicode fonts support the rupee symbol.

   Helvetica fallback uses INR instead of an unsupported
   currency glyph.
========================================================= */

const configureFonts = (doc) => {
    const customFontsAvailable =
        fs.existsSync(FONT_REGULAR_PATH) &&
        fs.existsSync(FONT_BOLD_PATH);

    if (customFontsAvailable) {
        doc.registerFont(
            "InvoiceRegular",
            FONT_REGULAR_PATH
        );

        doc.registerFont(
            "InvoiceBold",
            FONT_BOLD_PATH
        );

        return {
            regular: "InvoiceRegular",
            bold: "InvoiceBold",
            currencySymbol: "₹ "
        };
    }

    return {
        regular: "Helvetica",
        bold: "Helvetica-Bold",
        currencySymbol: "INR "
    };
};

/* =========================================================
   PDF LAYOUT ENGINE
========================================================= */

const createLayout = (
    doc,
    fonts
) => {
    const layout = {
        left: PAGE.margin,

        right:
            doc.page.width -
            PAGE.margin,

        width:
            doc.page.width -
            PAGE.margin * 2,

        y: PAGE.margin
    };

    layout.bottom = () =>
        doc.page.height -
        PAGE.footerSpace -
        PAGE.margin;

    layout.ensureSpace = (height) => {
        if (
            layout.y + height >
            layout.bottom()
        ) {
            doc.addPage();

            layout.y = PAGE.margin;

            doc
                .font(fonts.bold)
                .fontSize(12)
                .fillColor(COLORS.primary)
                .text(
                    "Invoice - continued",
                    layout.left,
                    layout.y,
                    {
                        width: layout.width
                    }
                );

            layout.y += 28;
        }
    };

    layout.line = () => {
        doc
            .save()
            .strokeColor(COLORS.border)
            .lineWidth(0.7)
            .moveTo(
                layout.left,
                layout.y
            )
            .lineTo(
                layout.right,
                layout.y
            )
            .stroke()
            .restore();
    };

    return layout;
};

/* =========================================================
   PDF HEADER
========================================================= */

const drawHeader = ({
    doc,
    layout,
    fonts,
    invoice,
    supplier,
    pricing
}) => {
    const brandWidth = 290;

    doc
        .font(fonts.bold)
        .fontSize(24)
        .fillColor(COLORS.primary)
        .text(
            cleanText(
                supplier.name,
                "Markday",
                80
            ),

            layout.left,
            layout.y,

            {
                width: brandWidth
            }
        );

    const brandBottom = doc.y;

    doc
        .font(fonts.bold)
        .fontSize(22)
        .fillColor(COLORS.text)
        .text(
            "INVOICE",

            layout.right - 180,
            layout.y,

            {
                width: 180,
                align: "right"
            }
        );

    const headingBottom = doc.y;

    layout.y =
        Math.max(
            brandBottom,
            headingBottom
        ) + 10;

    doc
        .font(fonts.regular)
        .fontSize(9)
        .fillColor(COLORS.muted)
        .text(
            "Attendance & Workforce Management",

            layout.left,
            layout.y,

            {
                width: 300
            }
        );

    const status =
        pricing.paymentStatus;

    const badgeWidth = 110;

    const badgeX =
        layout.right - badgeWidth;

    doc
        .roundedRect(
            badgeX,
            layout.y - 5,
            badgeWidth,
            24,
            5
        )
        .fill(status.background);

    doc
        .font(fonts.bold)
        .fontSize(10)
        .fillColor(status.color)
        .text(
            status.label,
            badgeX,
            layout.y + 2,

            {
                width: badgeWidth,
                align: "center"
            }
        );

    layout.y += 38;

    layout.line();

    layout.y += 20;
};

/* =========================================================
   INVOICE METADATA
========================================================= */

const drawInvoiceDetails = ({
    doc,
    layout,
    fonts,
    invoice,
    pricing
}) => {
    const rows = [
        [
            "Invoice number",
            cleanText(invoice.invoiceNumber)
        ],

        [
            "Date of issue",
            formatDate(invoice.invoiceDate)
        ],

        [
            "Due date",
            formatDate(invoice.dueDate)
        ],

        [
            "Billing cycle",
            formatBillingCycle(
                pricing.billingCycle
            )
        ],

        [
            "Plan name",
            pricing.planName
        ]
    ];

    if (pricing.employeeCount !== null) {
        rows.push([
            "Purchased seats",
            String(pricing.employeeCount)
        ]);
    }

    if (invoice.paidAt) {
        rows.push([
            "Payment date",
            formatDate(invoice.paidAt)
        ]);
    }

    for (const [label, value] of rows) {
        doc
            .font(fonts.regular)
            .fontSize(10);

        const valueHeight =
            doc.heightOfString(
                value,

                {
                    width:
                        layout.width - 145
                }
            );

        const rowHeight =
            Math.max(
                valueHeight,
                13
            ) + 8;

        layout.ensureSpace(rowHeight);

        doc
            .font(fonts.regular)
            .fillColor(COLORS.muted)
            .text(
                label,
                layout.left,
                layout.y,

                {
                    width: 135
                }
            );

        doc
            .font(fonts.bold)
            .fillColor(COLORS.text)
            .text(
                value,
                layout.left + 145,
                layout.y,

                {
                    width:
                        layout.width - 145
                }
            );

        layout.y += rowHeight;
    }

    layout.y += 15;
};

/* =========================================================
   SUPPLIER AND CUSTOMER DETAILS
========================================================= */

const drawPartyDetails = ({
    doc,
    layout,
    fonts,
    supplier,
    customer
}) => {
    const gap = 30;

    const columnWidth =
        (layout.width - gap) / 2;

    const rightX =
        layout.left +
        columnWidth +
        gap;

    const supplierInfo = [
        cleanText(supplier.name, "", 100),

        cleanText(
            supplier.legalName,
            "",
            150
        ),

        formatAddress(supplier.address),

        cleanText(supplier.email, "", 150),

        cleanText(supplier.phone, "", 40),

        cleanText(supplier.website, "", 150),

        supplier.gstin
            ? `GSTIN: ${cleanText(supplier.gstin)}`
            : ""
    ]
        .filter(Boolean)
        .join("\n");

    const customerInfo = [
        cleanText(
            customer.companyName,
            "Company",
            150
        ),

        formatAddress(
            customer.billingAddress ??
            customer.address
        ),

        cleanText(customer.email, "", 150),

        cleanText(customer.phone, "", 40),

        cleanText(customer.website, "", 150),

        customer.gstin ||
        customer.gstNumber ||
        customer.gst_number
            ? `GSTIN: ${cleanText(
                customer.gstin ??
                customer.gstNumber ??
                customer.gst_number
            )}`
            : ""
    ]
        .filter(Boolean)
        .join("\n");

    doc
        .font(fonts.regular)
        .fontSize(10);

    const supplierHeight =
        doc.heightOfString(
            supplierInfo,

            {
                width: columnWidth,
                lineGap: 3
            }
        );

    const customerHeight =
        doc.heightOfString(
            customerInfo,

            {
                width: columnWidth,
                lineGap: 3
            }
        );

    const sectionHeight =
        Math.max(
            supplierHeight,
            customerHeight
        ) + 35;

    layout.ensureSpace(
        sectionHeight
    );

    doc
        .font(fonts.bold)
        .fontSize(10)
        .fillColor(COLORS.primary)
        .text(
            "BILL FROM",
            layout.left,
            layout.y,

            {
                width: columnWidth
            }
        );

    doc.text(
        "BILL TO",
        rightX,
        layout.y,

        {
            width: columnWidth
        }
    );

    doc
        .font(fonts.regular)
        .fontSize(10)
        .fillColor(COLORS.text)
        .text(
            supplierInfo,
            layout.left,
            layout.y + 20,

            {
                width: columnWidth,
                lineGap: 3
            }
        );

    doc.text(
        customerInfo,
        rightX,
        layout.y + 20,

        {
            width: columnWidth,
            lineGap: 3
        }
    );

    layout.y += sectionHeight;
};

/* =========================================================
   PAYMENT SUMMARY
========================================================= */

const drawPaymentSummary = ({
    doc,
    layout,
    fonts,
    invoice,
    pricing
}) => {
    layout.ensureSpace(85);

    const status =
        pricing.paymentStatus.value;

    const isPaid =
        status === "paid";

    const isClosed = [
        "paid",
        "refunded",
        "cancelled"
    ].includes(status);

    const title = isPaid
        ? "Amount paid"
        : isClosed
            ? "Invoice total"
            : "Amount due";

    const amount = isPaid
        ? pricing.paidAmount
        : isClosed
            ? pricing.totalAmount
            : pricing.amountDue;

    const background = isPaid
        ? COLORS.successLight
        : COLORS.surface;

    doc
        .roundedRect(
            layout.left,
            layout.y,
            layout.width,
            72,
            6
        )
        .fill(background);

    doc
        .font(fonts.regular)
        .fontSize(10)
        .fillColor(COLORS.muted)
        .text(
            title,
            layout.left + 14,
            layout.y + 12
        );

    doc
        .font(fonts.bold)
        .fontSize(21)
        .fillColor(
            isPaid
                ? COLORS.success
                : COLORS.text
        )
        .text(
            formatMoney(
                amount,
                fonts.currencySymbol
            ),

            layout.left + 14,
            layout.y + 30,

            {
                width:
                    layout.width - 28
            }
        );

    layout.y += 85;
};

/* =========================================================
   INVOICE ITEMS TABLE
========================================================= */

const drawItemsTable = ({
    doc,
    layout,
    fonts,
    pricing
}) => {
    const descriptionWidth =
        layout.width - 260;

    const columns = {
        description: {
            x: layout.left + 8,
            width: descriptionWidth - 12
        },

        quantity: {
            x:
                layout.left +
                descriptionWidth,

            width: 40
        },

        unitPrice: {
            x:
                layout.left +
                descriptionWidth +
                45,

            width: 100
        },

        amount: {
            x:
                layout.left +
                descriptionWidth +
                150,

            width: 102
        }
    };

    const drawTableHeader = () => {
        doc
            .rect(
                layout.left,
                layout.y,
                layout.width,
                30
            )
            .fill(COLORS.primary);

        doc
            .font(fonts.bold)
            .fontSize(9)
            .fillColor(COLORS.white);

        doc.text(
            "Description",
            columns.description.x,
            layout.y + 10,

            {
                width:
                    columns.description.width
            }
        );

        doc.text(
            "Qty",
            columns.quantity.x,
            layout.y + 10,

            {
                width:
                    columns.quantity.width,

                align: "right"
            }
        );

        doc.text(
            "Unit price",
            columns.unitPrice.x,
            layout.y + 10,

            {
                width:
                    columns.unitPrice.width,

                align: "right"
            }
        );

        doc.text(
            "Amount",
            columns.amount.x,
            layout.y + 10,

            {
                width:
                    columns.amount.width,

                align: "right"
            }
        );

        layout.y += 30;
    };

    layout.ensureSpace(75);

    drawTableHeader();

    for (const item of pricing.items) {
        doc
            .font(fonts.regular)
            .fontSize(10);

        const descriptionHeight =
            doc.heightOfString(
                item.description,

                {
                    width:
                        columns.description.width
                }
            );

        const rowHeight =
            Math.max(
                descriptionHeight + 20,
                38
            );

        if (
            layout.y + rowHeight >
            layout.bottom()
        ) {
            layout.ensureSpace(
                rowHeight + 30
            );

            drawTableHeader();
        }

        const rowY =
            layout.y + 10;

        doc
            .font(fonts.regular)
            .fontSize(10)
            .fillColor(COLORS.text);

        doc.text(
            item.description,

            columns.description.x,
            rowY,

            {
                width:
                    columns.description.width
            }
        );

        doc.text(
            String(item.quantity),

            columns.quantity.x,
            rowY,

            {
                width:
                    columns.quantity.width,

                align: "right"
            }
        );

        doc.text(
            formatMoney(
                item.unitPrice,
                fonts.currencySymbol
            ),

            columns.unitPrice.x,
            rowY,

            {
                width:
                    columns.unitPrice.width,

                align: "right"
            }
        );

        doc.text(
            formatMoney(
                item.amount,
                fonts.currencySymbol
            ),

            columns.amount.x,
            rowY,

            {
                width:
                    columns.amount.width,

                align: "right"
            }
        );

        layout.y += rowHeight;

        layout.line();
    }

    layout.y += 20;
};

/* =========================================================
   TOTALS SECTION
========================================================= */

const drawTotals = ({
    doc,
    layout,
    fonts,
    pricing
}) => {
    const rows = [
        {
            label: "Subtotal",
            amount: pricing.subtotal
        }
    ];

    if (pricing.discount > 0) {
        rows.push({
            label: "Discount",
            amount: pricing.discount,
            negative: true
        });

        rows.push({
            label: "Taxable amount",
            amount: pricing.taxableAmount
        });
    }

    if (
        pricing.tax > 0 ||
        pricing.taxPercent != null
    ) {
        rows.push({
            label:
                pricing.taxPercent != null
                    ? `Tax (${pricing.taxPercent}%)`
                    : "Tax",

            amount: pricing.tax
        });
    }

    if (pricing.lateFee > 0) {
        rows.push({
            label: "Late fee",
            amount: pricing.lateFee
        });
    }

    if (
        pricing.legacyAdjustment !== 0
    ) {
        rows.push({
            label: "Legacy adjustment",

            amount: Math.abs(
                pricing.legacyAdjustment
            ),

            negative:
                pricing.legacyAdjustment < 0
        });
    }

    rows.push({
        label: "Total",
        amount: pricing.totalAmount,
        bold: true
    });

    if (
        pricing.paidAmount > 0 &&
        ![
            "refunded",
            "cancelled"
        ].includes(
            pricing.paymentStatus.value
        )
    ) {
        rows.push({
            label: "Amount paid",
            amount: pricing.paidAmount
        });
    }

    rows.push({
        label: "Amount due",
        amount: pricing.amountDue,
        bold: true,
        highlighted: true
    });

    const labelX =
        layout.right - 290;

    const valueX =
        layout.right - 145;

    for (const row of rows) {
        const rowHeight =
            row.highlighted
                ? 34
                : 24;

        layout.ensureSpace(rowHeight);

        if (row.highlighted) {
            doc
                .roundedRect(
                    labelX - 8,
                    layout.y,
                    298,
                    rowHeight,
                    4
                )
                .fill(COLORS.surface);
        }

        const textY =
            layout.y +
            (
                row.highlighted
                    ? 10
                    : 5
            );

        doc
            .font(
                row.bold
                    ? fonts.bold
                    : fonts.regular
            )
            .fontSize(
                row.highlighted
                    ? 11
                    : 10
            )
            .fillColor(
                row.bold
                    ? COLORS.text
                    : COLORS.muted
            );

        doc.text(
            row.label,
            labelX,
            textY,

            {
                width: 140
            }
        );

        const formattedAmount =
            (
                row.negative
                    ? "- "
                    : ""
            ) +
            formatMoney(
                row.amount,
                fonts.currencySymbol
            );

        doc.text(
            formattedAmount,
            valueX,
            textY,

            {
                width: 145,
                align: "right"
            }
        );

        layout.y += rowHeight;
    }

    layout.y += 20;
};

/* =========================================================
   PAYMENT DETAILS
========================================================= */

const drawPaymentDetails = ({
    doc,
    layout,
    fonts,
    invoice,
    company,
    pricing
}) => {
    const rows = [
        [
            "Payment status",
            pricing.paymentStatus.label
        ],

        [
            "Payment method",
            cleanText(
                invoice.paymentMethod
            )
        ],

        [
            "Transaction ID",
            cleanText(
                invoice.transactionId ??
                invoice.gatewayPaymentId
            )
        ],

        [
            "Company code",
            cleanText(
                company.companyCode
            )
        ]
    ];

    if (
        invoice.billingPeriodStart ||
        invoice.billingPeriodEnd
    ) {
        rows.push([
            "Billing period",

            `${formatDate(
                invoice.billingPeriodStart
            )} - ${formatDate(
                invoice.billingPeriodEnd
            )}`
        ]);
    }

    layout.ensureSpace(45);

    doc
        .font(fonts.bold)
        .fontSize(11)
        .fillColor(COLORS.primary)
        .text(
            "Payment information",
            layout.left,
            layout.y
        );

    layout.y += 22;

    for (const [label, value] of rows) {
        doc
            .font(fonts.regular)
            .fontSize(9);

        const rowHeight =
            Math.max(
                doc.heightOfString(
                    value,

                    {
                        width:
                            layout.width - 135
                    }
                ),

                12
            ) + 7;

        layout.ensureSpace(rowHeight);

        doc
            .fillColor(COLORS.muted)
            .text(
                label,
                layout.left,
                layout.y,

                {
                    width: 125
                }
            );

        doc
            .fillColor(COLORS.text)
            .text(
                value,
                layout.left + 135,
                layout.y,

                {
                    width:
                        layout.width - 135
                }
            );

        layout.y += rowHeight;
    }

    layout.y += 15;

    layout.ensureSpace(35);

    doc
        .font(fonts.regular)
        .fontSize(10)
        .fillColor(COLORS.muted)
        .text(
            "Thank you for choosing our services.",
            layout.left,
            layout.y,

            {
                width: layout.width
            }
        );

    layout.y = doc.y + 10;
};

/* =========================================================
   PAGE FOOTER
========================================================= */

const drawPageFooters = ({
    doc,
    fonts,
    invoice,
    supplier
}) => {
    const range =
        doc.bufferedPageRange();

    for (
        let index = range.start;
        index < range.start + range.count;
        index++
    ) {
        doc.switchToPage(index);

        const left =
            PAGE.margin;

        const right =
            doc.page.width -
            PAGE.margin;

        const width =
            right - left;

        const footerY =
            doc.page.height - 72;

        doc
            .save()
            .strokeColor(COLORS.border)
            .lineWidth(0.7)
            .moveTo(left, footerY)
            .lineTo(right, footerY)
            .stroke()
            .restore();

        doc
            .font(fonts.regular)
            .fontSize(8)
            .fillColor(COLORS.muted)
            .text(
                `${cleanText(supplier.name)} | ${cleanText(invoice.invoiceNumber)}`,

                left,
                footerY + 9,

                {
                    width: width - 100,
                    lineBreak: false
                }
            );

        doc.text(
            `Page ${index - range.start + 1} of ${range.count}`,

            right - 95,
            footerY + 9,

            {
                width: 95,
                align: "right",
                lineBreak: false
            }
        );

        doc.text(
            "This is a computer-generated invoice.",

            left,
            footerY + 22,

            {
                width,
                align: "center",
                lineBreak: false
            }
        );
    }
};

/* =========================================================
   GENERATE PDF BUFFER

   Generate the document before sending HTTP headers.

   This prevents returning partially generated invoices
   when PDF generation fails.
========================================================= */

const generateInvoicePDF = ({
    invoice,
    company,
    pricing,
    supplier
}) => {
    return new Promise(
        (resolve, reject) => {
            const doc = new PDFDocument({
                size: "A4",

                margin: PAGE.margin,

                bufferPages: true,

                compress: true,

                info: {
                    Title:
                        `Invoice ${cleanText(invoice.invoiceNumber)}`,

                    Author:
                        cleanText(supplier.name),

                    Subject:
                        "Subscription invoice",

                    Creator:
                        "Markday Billing System"
                }
            });

            const chunks = [];

            doc.on(
                "data",
                (chunk) => {
                    chunks.push(chunk);
                }
            );

            doc.once(
                "error",
                reject
            );

            doc.once(
                "end",
                () => {
                    resolve(
                        Buffer.concat(chunks)
                    );
                }
            );

            try {
                const fonts =
                    configureFonts(doc);

                const layout =
                    createLayout(
                        doc,
                        fonts
                    );

                const context = {
                    doc,
                    fonts,
                    layout,
                    invoice,
                    company,
                    pricing,
                    supplier
                };

                drawHeader(context);

                drawInvoiceDetails(context);

                drawPartyDetails({
                    ...context,

                    customer:
                        company
                });

                drawPaymentSummary(context);

                drawItemsTable(context);

                drawTotals(context);

                drawPaymentDetails(context);

                drawPageFooters(context);

                doc.end();

            } catch (error) {
                doc.destroy();

                reject(error);
            }
        }
    );
};

/* =========================================================
   GET /pdf/:id

   Secure invoice PDF download.

   IMPORTANT:
   Do not use attachSubscription here.

   Expired customers must still be able to download
   previously issued invoices.
========================================================= */

router.get(
    "/pdf/:id",

    protect,

    authorize(
        "admin",
        "hr_admin"
    ),

    async (req, res) => {
        try {
            const invoiceId =
                req.params.id;

            if (
                !isValidObjectId(invoiceId)
            ) {
                return res.status(400).json({
                    success: false,

                    code: "INVALID_INVOICE_ID",

                    message: "Invalid invoice ID"
                });
            }

            const companyId =
                getAuthenticatedCompanyId(req);

            /*
               Tenant isolation is enforced directly
               inside the database query.

               Never fetch invoices using only their ID.
            */

            const invoice =
                await Invoice.findOne({
                    _id: invoiceId,

                    companyId
                }).lean();

            if (!invoice) {
                return res.status(404).json({
                    success: false,

                    message:
                        "Invoice not found"
                });
            }

            const company =
                await Company.findOne({
                    _id: companyId,

                    isDeleted: {
                        $ne: true
                    }
                })
                    .select(
                        "companyName companyCode " +
                        "address billingAddress " +
                        "email phone website " +
                        "gstin gstNumber gst_number"
                    )
                    .lean();

            if (!company) {
                return res.status(404).json({
                    success: false,

                    message:
                        "Company not found"
                });
            }

            /*
               Prefer historical customer information
               if it was stored at invoice creation.
            */

            const customerSnapshot =
                invoice.customerSnapshot ??
                invoice.billingSnapshot;

            const customerDetails =
                customerSnapshot &&
                typeof customerSnapshot === "object"
                    ? {
                        ...company,

                        ...customerSnapshot
                    }
                    : company;

            /*
               Prefer historical supplier information.
            */

            const supplier =
                invoice.supplierSnapshot &&
                typeof invoice.supplierSnapshot === "object"
                    ? {
                        ...getSupplierDetails(),

                        ...invoice.supplierSnapshot
                    }
                    : getSupplierDetails();

            const pricing =
                normalizeInvoicePricing(
                    invoice
                );

            const pdfBuffer =
                await generateInvoicePDF({
                    invoice,

                    company:
                        customerDetails,

                    pricing,

                    supplier
                });

            const filename =
                `${safeFilename(
                    invoice.invoiceNumber
                )}.pdf`;

            res.status(200);

            res.setHeader(
                "Content-Type",
                "application/pdf"
            );

            res.setHeader(
                "Content-Disposition",
                `attachment; filename="${filename}"`
            );

            res.setHeader(
                "Content-Length",
                pdfBuffer.length
            );

            res.setHeader(
                "Cache-Control",
                "private, no-store, max-age=0"
            );

            res.setHeader(
                "Pragma",
                "no-cache"
            );

            res.setHeader(
                "X-Content-Type-Options",
                "nosniff"
            );

            return res.end(pdfBuffer);

        } catch (error) {
            console.error(
                "[InvoicePDF]",
                {
                    name: error.name,
                    code: error.code,
                    invoiceId: req.params.id
                }
            );

            if (res.headersSent) {
                return res.destroy();
            }

            if (
                error instanceof InvoiceError
            ) {
                return res.status(
                    error.statusCode
                ).json({
                    success: false,

                    code: error.code,

                    message:
                        error.statusCode >= 500
                            ? "Unable to generate invoice"
                            : error.message
                });
            }

            if (
                error.name === "CastError"
            ) {
                return res.status(400).json({
                    success: false,

                    message:
                        "Invalid invoice ID"
                });
            }

            return res.status(500).json({
                success: false,

                message:
                    "Unable to generate invoice PDF"
            });
        }
    }
);

/* =========================================================
   EXPORT ROUTER
========================================================= */

module.exports = router;
