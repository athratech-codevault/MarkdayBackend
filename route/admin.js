
"use strict";

const express = require("express");
const mongoose = require("mongoose");
const crypto = require("crypto");
const bcrypt = require("bcrypt");
const ExcelJS = require("exceljs");

const router = express.Router();

/* =========================================================
   MODELS
========================================================= */

const User = require("../model/user");
const Attendance = require("../model/Attendance");
const Notification = require("../model/Notification");
const Profile = require("../model/empslry");
const Company = require("../model/Company");
const Subscription = require("../model/Subscription");
const Department = require("../model/Department");
const Payroll = require("../model/payroll");

/* =========================================================
   MIDDLEWARE
========================================================= */

const {
    protect,
    authorize
} = require("../middleware/auth");

const attachSubscription = require(
    "../middleware/attachSubscription"
);

const checkAccess = require(
    "../middleware/checkAccess"
);

/* =========================================================
   CONSTANTS
========================================================= */

const ADMIN_ROLES = [
    "admin",
    "hr_admin"
];

const MAX_EXPORT_DAYS = 366;

const MAX_EXPORT_ROWS = 50000;

const BCRYPT_ROUNDS = 12;

const TRANSACTION_OPTIONS = {
    readPreference: "primary",

    readConcern: {
        level: "snapshot"
    },

    writeConcern: {
        w: "majority"
    }
};

const EMPLOYEE_PRICING_TYPES = new Set([
    "per_employee",
    "base_plus_employee"
]);

const SAFE_USER_FIELDS =
    "_id empId name email phone gender dob " +
    "hireDate photo designation role department " +
    "shift reportingManager companyId";

const PROFILE_FIELDS =
    "users slry Des DOB Company_Name userAccount";

const ADMIN_ACCESS = [
    protect,
    authorize(...ADMIN_ROLES),
    attachSubscription
];

/* =========================================================
   ERROR HANDLING
========================================================= */

class AdminError extends Error {
    constructor(
        statusCode,
        message,
        code = "ADMIN_ERROR"
    ) {
        super(message);

        this.name = "AdminError";
        this.statusCode = statusCode;
        this.code = code;
    }
}

const fail = (
    statusCode,
    message,
    code
) => new AdminError(
    statusCode,
    message,
    code
);

const asyncHandler = (handler) => {
    return async (req, res) => {
        try {
            await handler(req, res);

        } catch (error) {
            console.error(
                "[AdminRoute]",
                {
                    name: error.name,
                    code: error.code
                }
            );

            if (res.headersSent) {
                return res.destroy();
            }

            if (error instanceof AdminError) {
                return res.status(
                    error.statusCode
                ).json({
                    success: false,

                    code: error.code,

                    error:
                        error.statusCode >= 500
                            ? "Server error"
                            : error.message,

                    message:
                        error.statusCode >= 500
                            ? "Server error"
                            : error.message
                });
            }

            if (error.code === 11000) {
                return res.status(409).json({
                    success: false,

                    code: "DUPLICATE_RECORD",

                    message:
                        "A record with the provided information already exists."
                });
            }

            if (
                error.name === "ValidationError" ||
                error.name === "CastError"
            ) {
                return res.status(400).json({
                    success: false,

                    code: "INVALID_DATA",

                    message:
                        "Invalid request data."
                });
            }

            return res.status(500).json({
                success: false,

                message: "Server error"
            });
        }
    };
};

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

const validateObjectId = (
    value,
    fieldName
) => {
    if (!isValidObjectId(value)) {
        throw fail(
            400,
            `Invalid ${fieldName}`,
            "INVALID_ID"
        );
    }

    return value;
};

const normalizeString = (
    value,
    fieldName,
    maxLength = 150
) => {
    if (typeof value !== "string") {
        throw fail(
            400,
            `Invalid ${fieldName}`,
            "INVALID_FIELD"
        );
    }

    const normalized = value.trim();

    if (
        !normalized ||
        normalized.length > maxLength
    ) {
        throw fail(
            400,
            `Invalid ${fieldName}`,
            "INVALID_FIELD"
        );
    }

    return normalized;
};

const normalizeEmail = (value) => {
    const email = normalizeString(
        value,
        "email",
        254
    ).toLowerCase();

    if (
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
        throw fail(
            400,
            "Invalid email address",
            "INVALID_EMAIL"
        );
    }

    return email;
};

const normalizePhone = (value) => {
    const phone = normalizeString(
        value,
        "phone",
        30
    );

    const digits = phone.replace(/\D/g, "");

    if (
        digits.length < 7 ||
        digits.length > 15 ||
        !/^\+?[\d\s()-]+$/.test(phone)
    ) {
        throw fail(
            400,
            "Invalid phone number",
            "INVALID_PHONE"
        );
    }

    return phone;
};

const validatePassword = (password) => {
    if (
        typeof password !== "string" ||
        password.length < 8 ||
        Buffer.byteLength(password, "utf8") > 72
    ) {
        throw fail(
            400,
            "Password must contain at least 8 characters and must not exceed 72 bytes.",
            "INVALID_PASSWORD"
        );
    }

    return password;
};

/* =========================================================
   COMPANY ISOLATION

   Company ID must come from authenticated identity.
========================================================= */

const getCompanyId = (req) => {
    const companyId =
        req.user?.companyId?._id ??
        req.user?.companyId ??
        req.companyId;

    if (!req.user || !isValidObjectId(companyId)) {
        throw fail(
            403,
            "Invalid company access",
            "INVALID_COMPANY"
        );
    }

    if (
        req.companyId != null &&
        String(req.companyId) !== String(companyId)
    ) {
        throw fail(
            403,
            "Company access denied",
            "COMPANY_ACCESS_DENIED"
        );
    }

    return companyId;
};

const getUserId = (req) => {
    const userId =
        req.user?._id ??
        req.user?.id;

    return validateObjectId(
        userId,
        "authenticated user"
    );
};

const getRole = (req) => {
    return req.user?.role ?? req.role;
};

const isAdmin = (req) => {
    return ADMIN_ROLES.includes(
        getRole(req)
    );
};

const getActiveCompany = async (
    companyId,
    session = null
) => {
    const query = Company.findOne({
        _id: companyId,

        status: "active",

        isDeleted: {
            $ne: true
        }
    });

    if (session) {
        query.session(session);
    }

    const company = await query.lean();

    if (!company) {
        throw fail(
            403,
            "Company unavailable",
            "COMPANY_UNAVAILABLE"
        );
    }

    return company;
};

/* =========================================================
   TRANSACTION SERVICE
========================================================= */

const withTransaction = async (handler) => {
    const session =
        await mongoose.startSession();

    try {
        let result;

        await session.withTransaction(
            async () => {
                result = await handler(session);
            },

            TRANSACTION_OPTIONS
        );

        return result;

    } finally {
        await session.endSession();
    }
};

/* =========================================================
   COMPANY WRITE LOCK

   Same locking mechanism as route/auth.js.

   All employee creation and subscription capacity
   changes must coordinate through this document.
========================================================= */

const acquireCompanyWriteLock = async (
    companyId,
    session
) => {
    const result =
        await Company.collection.updateOne(
            {
                _id: new mongoose.Types.ObjectId(
                    String(companyId)
                ),

                status: "active",

                isDeleted: {
                    $ne: true
                }
            },

            {
                $inc: {
                    employeeCapacityVersion: 1
                }
            },

            {
                session
            }
        );

    if (result.matchedCount !== 1) {
        throw fail(
            403,
            "Company unavailable",
            "COMPANY_UNAVAILABLE"
        );
    }
};

/* =========================================================
   PURCHASED EMPLOYEE CAPACITY
========================================================= */

const resolveEmployeeLimit = (
    subscription
) => {
    const snapshot =
        subscription.pricingSnapshot;

    const purchasedSeats =
        subscription.purchasedSeats ??
        snapshot?.purchasedSeats;

    if (purchasedSeats != null) {
        return isPositiveInteger(purchasedSeats)
            ? purchasedSeats
            : null;
    }

    const pricingType =
        snapshot?.pricingType ??
        subscription.planId?.pricingType ??
        "fixed";

    if (
        EMPLOYEE_PRICING_TYPES.has(pricingType) ||
        pricingType !== "fixed"
    ) {
        return null;
    }

    const legacyLimit =
        snapshot?.employeeLimit ??
        subscription.planId?.employeeLimit;

    return isPositiveInteger(legacyLimit)
        ? legacyLimit
        : null;
};

const getEmployeeCapacity = async (
    companyId,
    session = null
) => {
    const query = Subscription.findOne({
        companyId,

        status: "active"
    })
        .sort({
            startDate: -1,
            createdAt: -1
        })
        .populate({
            path: "planId",

            select:
                "name employeeLimit pricingType",

            ...(session
                ? {
                    options: {
                        session
                    }
                }
                : {})
        })
        .lean();

    if (session) {
        query.session(session);
    }

    const subscription = await query;

    if (!subscription) {
        throw fail(
            403,
            "No active subscription",
            "NO_ACTIVE_SUBSCRIPTION"
        );
    }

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
        throw fail(
            403,
            "Invalid subscription configuration",
            "INVALID_SUBSCRIPTION"
        );
    }

    if (
        startDate > now ||
        endDate <= now
    ) {
        throw fail(
            403,
            "Subscription is not currently active",
            "SUBSCRIPTION_EXPIRED"
        );
    }

    const isFreeTrial = [
        "FREE_TRIAL",
        "FREE_SIGNUP"
    ].includes(subscription.source);

    const paymentAllowed =
        subscription.paymentStatus === "paid" ||

        (
            isFreeTrial &&
            (
                subscription.paymentStatus === "pending" ||
                subscription.paymentStatus == null
            )
        );

    if (!paymentAllowed) {
        throw fail(
            403,
            "Subscription payment required",
            "SUBSCRIPTION_PAYMENT_REQUIRED"
        );
    }

    const purchasedSeats =
        resolveEmployeeLimit(subscription);

    if (!isPositiveInteger(purchasedSeats)) {
        throw fail(
            403,
            "Invalid purchased employee capacity",
            "INVALID_EMPLOYEE_CAPACITY"
        );
    }

    const countQuery =
        User.countDocuments({
            companyId
        });

    if (session) {
        countQuery.session(session);
    }

    const currentEmployees =
        await countQuery;

    return {
        subscriptionId:
            subscription._id,

        planName:
            subscription.planId?.name ?? null,

        purchasedSeats,

        currentEmployees,

        remainingSeats:
            Math.max(
                purchasedSeats - currentEmployees,
                0
            ),

        limitReached:
            currentEmployees >= purchasedSeats
    };
};

/* =========================================================
   LEGACY ATTENDANCE / PAYROLL TENANT FILTER

   The original Attendance and Payroll schemas do not
   contain companyId.

   Resolve records using globally unambiguous employee IDs.

   Never include legacy records belonging to employee IDs
   shared by multiple users.
========================================================= */

const getCompanyEmployeeIds = async (
    companyId,
    extraFilter = {}
) => {
    const employees = await User.find({
        ...extraFilter,

        companyId
    })
        .select("_id empId")
        .lean();

    const empIds = [
        ...new Set(
            employees
                .map((employee) => employee.empId)
                .filter(
                    (empId) =>
                        typeof empId === "string" &&
                        empId.length > 0
                )
        )
    ];

    if (!empIds.length) {
        return {
            employees,
            empIds: []
        };
    }

    const duplicateIds = await User.aggregate([
        {
            $match: {
                empId: {
                    $in: empIds
                }
            }
        },

        {
            $group: {
                _id: "$empId",

                count: {
                    $sum: 1
                }
            }
        },

        {
            $match: {
                count: {
                    $gt: 1
                }
            }
        }
    ]);

    const ambiguousIds = new Set(
        duplicateIds.map(
            (record) => record._id
        )
    );

    if (ambiguousIds.size > 0) {
        throw fail(
            409,
            "Duplicate employee IDs require administrative reconciliation.",
            "AMBIGUOUS_EMPLOYEE_IDS"
        );
    }

    return {
        employees,
        empIds
    };
};

/* =========================================================
   DATE HELPERS

   Preserve legacy M/D/YYYY attendance storage.

   Also support:
   MM/DD/YYYY
   YYYY-MM-DD
========================================================= */

const parseDate = (value) => {
    if (
        typeof value !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)
    ) {
        throw fail(
            400,
            "Invalid date format. Use YYYY-MM-DD",
            "INVALID_DATE"
        );
    }

    const date = new Date(
        `${value}T00:00:00.000Z`
    );

    if (
        Number.isNaN(date.getTime()) ||
        date.toISOString().slice(0, 10) !== value
    ) {
        throw fail(
            400,
            "Invalid calendar date",
            "INVALID_DATE"
        );
    }

    return date;
};

const getDateVariants = (date) => {
    const year = date.getUTCFullYear();

    const month =
        date.getUTCMonth() + 1;

    const day =
        date.getUTCDate();

    const paddedMonth =
        String(month).padStart(2, "0");

    const paddedDay =
        String(day).padStart(2, "0");

    return [
        ...new Set([
            `${month}/${day}/${year}`,

            `${paddedMonth}/${paddedDay}/${year}`,

            `${paddedMonth}/${day}/${year}`,

            `${month}/${paddedDay}/${year}`,

            `${year}-${paddedMonth}-${paddedDay}`
        ])
    ];
};

const getCompanyToday = (timezone) => {
    let formatter;

    try {
        formatter = new Intl.DateTimeFormat(
            "en-CA",
            {
                timeZone:
                    timezone || "Asia/Kolkata",

                year: "numeric",

                month: "2-digit",

                day: "2-digit"
            }
        );

    } catch {
        throw fail(
            500,
            "Invalid company timezone",
            "INVALID_COMPANY_TIMEZONE"
        );
    }

    const parts =
        formatter.formatToParts(new Date());

    const values = {};

    for (const part of parts) {
        values[part.type] = part.value;
    }

    return `${values.year}-${values.month}-${values.day}`;
};

const getDateRange = (
    date,
    fromDate,
    toDate
) => {
    if (date) {
        return {
            dates:
                getDateVariants(
                    parseDate(date)
                ),

            filename:
                `attendance_${date}.xlsx`
        };
    }

    if (!fromDate || !toDate) {
        throw fail(
            400,
            "Please provide either 'date' or 'fromDate' & 'toDate'",
            "DATE_REQUIRED"
        );
    }

    const start = parseDate(fromDate);

    const end = parseDate(toDate);

    if (start > end) {
        throw fail(
            400,
            "fromDate must not be after toDate",
            "INVALID_DATE_RANGE"
        );
    }

    const totalDays =
        Math.floor(
            (end.getTime() - start.getTime()) /
            86400000
        ) + 1;

    if (totalDays > MAX_EXPORT_DAYS) {
        throw fail(
            400,
            `Maximum export range is ${MAX_EXPORT_DAYS} days`,
            "DATE_RANGE_TOO_LARGE"
        );
    }

    const dateList = new Set();

    const current = new Date(start);

    while (current <= end) {
        for (
            const value of getDateVariants(current)
        ) {
            dateList.add(value);
        }

        current.setUTCDate(
            current.getUTCDate() + 1
        );
    }

    return {
        dates: [...dateList],

        filename:
            `attendance_${fromDate}_to_${toDate}.xlsx`
    };
};

/* =========================================================
   EXCEL HELPERS
========================================================= */

const createWorkbook = (
    sheetName,
    columns
) => {
    const workbook =
        new ExcelJS.Workbook();

    workbook.creator = "Markday";

    workbook.created = new Date();

    const worksheet =
        workbook.addWorksheet(sheetName);

    worksheet.columns = columns;

    worksheet.views = [
        {
            state: "frozen",
            ySplit: 1
        }
    ];

    const header = worksheet.getRow(1);

    header.height = 24;

    header.font = {
        bold: true,

        color: {
            argb: "FFFFFFFF"
        }
    };

    header.fill = {
        type: "pattern",

        pattern: "solid",

        fgColor: {
            argb: "FF1E293B"
        }
    };

    header.alignment = {
        vertical: "middle"
    };

    worksheet.autoFilter = {
        from: {
            row: 1,
            column: 1
        },

        to: {
            row: 1,
            column: columns.length
        }
    };

    return {
        workbook,
        worksheet
    };
};

const sendWorkbook = async (
    res,
    workbook,
    filename
) => {
    res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );

    res.setHeader(
        "Content-Disposition",
        `attachment; filename="${filename}"`
    );

    res.setHeader(
        "Cache-Control",
        "private, no-store"
    );

    res.setHeader(
        "X-Content-Type-Options",
        "nosniff"
    );

    await workbook.xlsx.write(res);

    return res.end();
};

const formatExportDate = (value) => {
    if (!value) {
        return "";
    }

    const date = new Date(value);

    return Number.isNaN(date.getTime())
        ? ""
        : date.toLocaleDateString(
            "en-GB",
            {
                timeZone: "UTC"
            }
        );
};

/* =========================================================
   PROFILE HELPERS
========================================================= */

const getProfiles = async (
    users,
    fields = PROFILE_FIELDS
) => {
    if (!users.length) {
        return new Map();
    }

    const userIds = users.map(
        (user) => user._id
    );

    const profiles = await Profile.find({
        users: {
            $in: userIds
        }
    })
        .select(fields)
        .lean();

    return new Map(
        profiles
            .filter((profile) => profile.users)
            .map((profile) => [
                String(profile.users),
                profile
            ])
    );
};

/* =========================================================
   ATTENDANCE SUMMARY SERVICE

   Count each employee once.

   Present and halfday count as present.
   Explicit absent records do not count as present.
========================================================= */

const getAttendanceSummary = async (
    companyId,
    timezone
) => {
    const today =
        getCompanyToday(timezone);

    const dates =
        getDateVariants(parseDate(today));

    const {
        employees,
        empIds
    } = await getCompanyEmployeeIds(
        companyId,
        {
            role: "employee"
        }
    );

    const totalEmployees =
        employees.length;

    const records = await Attendance.find({
        empId: {
            $in: empIds
        },

        date: {
            $in: dates
        }
    })
        .select("empId status")
        .lean();

    const employeeStatus = new Map();

    const priority = {
        absent: 0,
        leave: 1,
        halfday: 2,
        present: 3
    };

    for (const record of records) {
        if (
            !Object.prototype.hasOwnProperty.call(
                priority,
                record.status
            )
        ) {
            continue;
        }

        const previous =
            employeeStatus.get(record.empId);

        if (
            previous === undefined ||
            priority[record.status] >
                priority[previous]
        ) {
            employeeStatus.set(
                record.empId,
                record.status
            );
        }
    }

    let present = 0;

    let leave = 0;

    for (
        const status of employeeStatus.values()
    ) {
        if (
            status === "present" ||
            status === "halfday"
        ) {
            present++;

        } else if (status === "leave") {
            leave++;
        }
    }

    const absent = Math.max(
        totalEmployees - present - leave,
        0
    );

    const presentPercentage =
        totalEmployees > 0
            ? (
                (present / totalEmployees) * 100
            ).toFixed(2)
            : "0.00";

    return {
        date: today,

        totalEmployees,

        present,

        absent,

        leave,

        presentPercentage:
            `${presentPercentage}%`
    };
};

/* =========================================================
   1. POST /download

   Download company attendance Excel.
========================================================= */

router.post(
    "/download",

    protect,

    attachSubscription,

    checkAccess(
        "attendance.download",
        "attendance"
    ),

    asyncHandler(async (req, res) => {
        const companyId =
            getCompanyId(req);

        const {
            date,
            fromDate,
            toDate
        } = req.body || {};

        const {
            dates,
            filename
        } = getDateRange(
            date,
            fromDate,
            toDate
        );

        const { empIds } =
            await getCompanyEmployeeIds(
                companyId
            );

        const records =
            await Attendance.find({
                empId: {
                    $in: empIds
                },

                date: {
                    $in: dates
                }
            })
                .select(
                    "empId name date inTime outTime " +
                    "inLocation outLocation"
                )
                .limit(MAX_EXPORT_ROWS + 1)
                .lean();

        if (!records.length) {
            throw fail(
                404,
                "No records found for the given date(s)",
                "NO_ATTENDANCE_RECORDS"
            );
        }

        if (
            records.length > MAX_EXPORT_ROWS
        ) {
            throw fail(
                400,
                "Too many records. Select a smaller date range.",
                "EXPORT_LIMIT_EXCEEDED"
            );
        }

        const {
            workbook,
            worksheet
        } = createWorkbook(
            "Attendance",
            [
                {
                    header: "Emp ID",
                    key: "empId",
                    width: 15
                },
                {
                    header: "Name",
                    key: "name",
                    width: 20
                },
                {
                    header: "Date",
                    key: "date",
                    width: 15
                },
                {
                    header: "In Time",
                    key: "inTime",
                    width: 15
                },
                {
                    header: "Out Time",
                    key: "outTime",
                    width: 15
                },
                {
                    header: "In Location",
                    key: "inLocation",
                    width: 40
                },
                {
                    header: "Out Location",
                    key: "outLocation",
                    width: 40
                }
            ]
        );

        for (const record of records) {
            worksheet.addRow({
                empId: record.empId ?? "",

                name: record.name ?? "",

                date: record.date ?? "",

                inTime: record.inTime ?? "",

                outTime: record.outTime ?? "",

                inLocation:
                    record.inLocation ?? "",

                outLocation:
                    record.outLocation ?? ""
            });
        }

        return sendWorkbook(
            res,
            workbook,
            filename
        );
    })
);

/* =========================================================
   2. GET /attendance-summary-today
========================================================= */

router.get(
    "/attendance-summary-today",

    ...ADMIN_ACCESS,

    asyncHandler(async (req, res) => {
        const companyId =
            getCompanyId(req);

        const company =
            await getActiveCompany(companyId);

        const summary =
            await getAttendanceSummary(
                companyId,
                company.timezone
            );

        return res.json(summary);
    })
);

/* =========================================================
   3. GET /download-profiles

   Sensitive employee profile export.

   Restricted to company admin and HR admin.
========================================================= */

router.get(
    "/download-profiles",

    ...ADMIN_ACCESS,

    asyncHandler(async (req, res) => {
        const companyId =
            getCompanyId(req);

        const users = await User.find({
            companyId
        })
            .select(SAFE_USER_FIELDS)
            .limit(MAX_EXPORT_ROWS + 1)
            .lean();

        if (users.length > MAX_EXPORT_ROWS) {
            throw fail(
                400,
                "Employee export limit exceeded",
                "EXPORT_LIMIT_EXCEEDED"
            );
        }

        const profileMap =
            await getProfiles(users);

        const {
            workbook,
            worksheet
        } = createWorkbook(
            "Employee Profiles",
            [
                {
                    header: "Emp ID",
                    key: "empId",
                    width: 15
                },
                {
                    header: "Name",
                    key: "name",
                    width: 20
                },
                {
                    header: "Email",
                    key: "email",
                    width: 25
                },
                {
                    header: "Phone",
                    key: "phone",
                    width: 20
                },
                {
                    header: "Gender",
                    key: "gender",
                    width: 10
                },
                {
                    header: "DOB()",
                    key: "DOB",
                    width: 15
                },
                {
                    header: "Hire Date",
                    key: "hireDate",
                    width: 15
                },
                {
                    header: "Role",
                    key: "role",
                    width: 15
                },
                {
                    header: "Salary",
                    key: "slry",
                    width: 15
                },
                {
                    header: "Designation",
                    key: "Des",
                    width: 20
                },
                {
                    header: "Company Name",
                    key: "Company_Name",
                    width: 25
                },
                {
                    header: "Bank Name",
                    key: "bank_name",
                    width: 20
                },
                {
                    header: "Account Number",
                    key: "account_number",
                    width: 20
                },
                {
                    header: "IFSC Code",
                    key: "Ifsc_code",
                    width: 20
                }
            ]
        );

        worksheet.getColumn("account_number")
            .numFmt = "@";

        worksheet.getColumn("phone")
            .numFmt = "@";

        for (const user of users) {
            const profile =
                profileMap.get(
                    String(user._id)
                ) || {};

            worksheet.addRow({
                empId: user.empId ?? "",

                name: user.name ?? "",

                email: user.email ?? "",

                phone: user.phone ?? "",

                gender: user.gender ?? "",

                DOB:
                    formatExportDate(profile.DOB),

                hireDate:
                    formatExportDate(user.hireDate),

                role: user.role ?? "",

                slry: profile.slry ?? "",

                Des: profile.Des ?? "",

                Company_Name:
                    profile.Company_Name ?? "",

                bank_name:
                    profile.userAccount?.bank_name ?? "",

                account_number:
                    String(
                        profile.userAccount?.account_number ?? ""
                    ),

                Ifsc_code:
                    profile.userAccount?.Ifsc_code ?? ""
            });
        }

        return sendWorkbook(
            res,
            workbook,
            "employee_profiles.xlsx"
        );
    })
);

/* =========================================================
   4. GET /user

   Company employee listing.
========================================================= */

router.get(
    "/user",

    protect,

    attachSubscription,

    checkAccess(
        "employee.view",
        "employeeManagement"
    ),

    asyncHandler(async (req, res) => {
        const companyId =
            getCompanyId(req);

        const employees = await User.find({
            companyId
        })
            .select(
                "empId name email phone " +
                "hireDate photo designation"
            )
            .lean();

        const profileFields = isAdmin(req)
            ? PROFILE_FIELDS
            : "users Des Company_Name";

        const profileMap =
            await getProfiles(
                employees,
                profileFields
            );

        const result = employees.map(
            (employee) => ({
                ...employee,

                profile:
                    profileMap.get(
                        String(employee._id)
                    ) || null
            })
        );

        res.set(
            "Cache-Control",
            "private, no-store"
        );

        return res.json(result);
    })
);

/* =========================================================
   5. GET /attendances

   Admin can view company attendance.

   Employees can view their own attendance.
========================================================= */

router.get(
    "/attendances",

    protect,

    attachSubscription,

    asyncHandler(async (req, res) => {
        const companyId =
            getCompanyId(req);

        let requestedEmpId =
            req.query.empId;

        if (requestedEmpId !== undefined) {
            requestedEmpId = normalizeString(
                requestedEmpId,
                "employee ID",
                100
            );
        }

        let employeeFilter = {};

        if (!isAdmin(req)) {
            employeeFilter._id =
                getUserId(req);
        }

        if (requestedEmpId) {
            employeeFilter.empId =
                requestedEmpId;
        }

        const { empIds } =
            await getCompanyEmployeeIds(
                companyId,
                employeeFilter
            );

        if (
            requestedEmpId &&
            empIds.length === 0
        ) {
            throw fail(
                404,
                "Employee not found",
                "EMPLOYEE_NOT_FOUND"
            );
        }

        const records =
            await Attendance.find({
                empId: {
                    $in: empIds
                }
            })
                .sort({
                    date: 1
                })
                .select("-__v")
                .lean();

        return res.json(records);
    })
);

/* =========================================================
   6. GET /user/:empId

   Admin can access company employee profiles.

   Other users can access their own profile.
========================================================= */

router.get(
    "/user/:empId",

    protect,

    attachSubscription,

    asyncHandler(async (req, res) => {
        const companyId =
            getCompanyId(req);

        const empId = normalizeString(
            req.params.empId,
            "employee ID",
            100
        );

        const filter = {
            companyId,
            empId
        };

        if (!isAdmin(req)) {
            filter._id =
                getUserId(req);
        }

        const user =
            await User.findOne(filter)
                .select(
                    "empId name photo email designation"
                )
                .lean();

        if (!user) {
            throw fail(
                404,
                "User not found",
                "USER_NOT_FOUND"
            );
        }

        const profile =
            await Profile.findOne({
                users: user._id
            })
                .select(
                    "slry Des DOB Company_Name userAccount"
                )
                .lean();

        res.set(
            "Cache-Control",
            "private, no-store"
        );

        return res.json({
            ...user,

            profile: profile || null
        });
    })
);

/* =========================================================
   EMPLOYEE MANAGEMENT AUTHORIZATION

   HR admin cannot modify privileged accounts.

   Company owner cannot be deleted through this route.
========================================================= */

const validateTargetUser = (
    req,
    user
) => {
    if (
        getRole(req) !== "admin" &&
        ["admin", "hr_admin"].includes(user.role)
    ) {
        throw fail(
            403,
            "You cannot manage privileged accounts",
            "PRIVILEGED_ACCOUNT"
        );
    }
};

/* =========================================================
   7. PUT /user/:empId/update

   Explicit field allowlist prevents mass assignment.
========================================================= */

router.put(
    "/user/:empId/update",

    ...ADMIN_ACCESS,

    asyncHandler(async (req, res) => {
        const companyId =
            getCompanyId(req);

        const empId = normalizeString(
            req.params.empId,
            "employee ID",
            100
        );

        const body = req.body || {};

        const updateData = {};

        if (body.name !== undefined) {
            updateData.name =
                normalizeString(
                    body.name,
                    "name"
                );
        }

        if (body.email !== undefined) {
            updateData.email =
                normalizeEmail(body.email);
        }

        if (body.phone !== undefined) {
            updateData.phone =
                normalizePhone(body.phone);
        }

        if (body.gender !== undefined) {
            updateData.gender =
                normalizeString(
                    body.gender,
                    "gender",
                    50
                );
        }

        if (body.dob !== undefined) {
            parseDate(body.dob);

            updateData.dob =
                body.dob;
        }

        if (body.hireDate !== undefined) {
            const hireDate =
                new Date(body.hireDate);

            if (
                typeof body.hireDate !== "string" ||
                Number.isNaN(hireDate.getTime())
            ) {
                throw fail(
                    400,
                    "Invalid hire date",
                    "INVALID_HIRE_DATE"
                );
            }

            updateData.hireDate =
                hireDate;
        }

        if (body.shift !== undefined) {
            updateData.shift =
                normalizeString(
                    body.shift,
                    "shift",
                    100
                );
        }

        const departmentId =
            body.departmentId ??
            body.department;

        if (departmentId !== undefined) {
            updateData.department =
                validateObjectId(
                    departmentId,
                    "department ID"
                );
        }

        if (
            Object.keys(updateData).length === 0
        ) {
            throw fail(
                400,
                "No valid fields provided for update",
                "NO_VALID_UPDATE_FIELDS"
            );
        }

        const user =
            await withTransaction(
                async (session) => {
                    await acquireCompanyWriteLock(
                        companyId,
                        session
                    );

                    const target =
                        await User.findOne({
                            companyId,
                            empId
                        }).session(session);

                    if (!target) {
                        throw fail(
                            404,
                            "User not found",
                            "USER_NOT_FOUND"
                        );
                    }

                    validateTargetUser(
                        req,
                        target
                    );

                    if (updateData.department) {
                        const department =
                            await Department.exists({
                                _id: updateData.department,

                                companyId,

                                isActive: true
                            }).session(session);

                        if (!department) {
                            throw fail(
                                404,
                                "Department not found",
                                "DEPARTMENT_NOT_FOUND"
                            );
                        }
                    }

                    if (updateData.email) {
                        const duplicate =
                            await User.exists({
                                _id: {
                                    $ne: target._id
                                },

                                companyId,

                                email:
                                    updateData.email
                            }).session(session);

                        if (duplicate) {
                            throw fail(
                                409,
                                "Email already exists",
                                "DUPLICATE_EMAIL"
                            );
                        }
                    }

                    const updatedUser =
                        await User.findOneAndUpdate(
                            {
                                _id: target._id,

                                companyId
                            },

                            {
                                $set: updateData
                            },

                            {
                                new: true,

                                runValidators: true,

                                session
                            }
                        )
                            .select(SAFE_USER_FIELDS)
                            .lean();

                    await Notification.create(
                        [
                            {
                                title:
                                    "Profile updated",

                                message:
                                    "Your profile was updated successfully.",

                                type: "SUCCESS",

                                userId:
                                    target._id
                            }
                        ],

                        { session }
                    );

                    return updatedUser;
                }
            );

        return res.json({
            message:
                "User updated successfully",

            user
        });
    })
);

/* =========================================================
   8. DELETE /user/:empId/delete

   Preserve existing hard-delete behavior.

   Do not automatically delete historical payroll,
   attendance or profile records.
========================================================= */

router.delete(
    "/user/:empId/delete",

    ...ADMIN_ACCESS,

    asyncHandler(async (req, res) => {
        const companyId =
            getCompanyId(req);

        const empId = normalizeString(
            req.params.empId,
            "employee ID",
            100
        );

        const result =
            await withTransaction(
                async (session) => {
                    await acquireCompanyWriteLock(
                        companyId,
                        session
                    );

                    const company =
                        await getActiveCompany(
                            companyId,
                            session
                        );

                    const user =
                        await User.findOne({
                            companyId,
                            empId
                        }).session(session);

                    if (!user) {
                        throw fail(
                            404,
                            "User not found",
                            "USER_NOT_FOUND"
                        );
                    }

                    validateTargetUser(
                        req,
                        user
                    );

                    if (
                        String(user._id) ===
                        String(getUserId(req))
                    ) {
                        throw fail(
                            403,
                            "You cannot delete your own account",
                            "SELF_DELETE_DENIED"
                        );
                    }

                    if (
                        company.ownerId &&
                        String(company.ownerId) ===
                            String(user._id)
                    ) {
                        throw fail(
                            403,
                            "Company owner cannot be deleted",
                            "OWNER_DELETE_DENIED"
                        );
                    }

                    // Remove dangling manager references.
                    await User.updateMany(
                        {
                            companyId,

                            reportingManager:
                                user._id
                        },

                        {
                            $set: {
                                reportingManager: null
                            }
                        },

                        {
                            session
                        }
                    );

                    await Notification.create(
                        [
                            {
                                title:
                                    "Account deleted",

                                message:
                                    "Your account has been deleted from the system.",

                                type: "WARNING",

                                userId:
                                    user._id
                            }
                        ],

                        {
                            session
                        }
                    );

                    const deleted =
                        await User.deleteOne(
                            {
                                _id: user._id,

                                companyId
                            },

                            {
                                session
                            }
                        );

                    if (
                        deleted.deletedCount !== 1
                    ) {
                        throw fail(
                            409,
                            "Employee deletion conflict",
                            "DELETE_CONFLICT"
                        );
                    }

                    const currentEmployees =
                        await User.countDocuments({
                            companyId
                        }).session(session);

                    return {
                        currentEmployees
                    };
                }
            );

        return res.json({
            message:
                "User deleted successfully",

            currentEmployees:
                result.currentEmployees
        });
    })
);

/* =========================================================
   9. GET /notifications/:empId

   Notification schema uses userId, not empId.
========================================================= */

router.get(
    "/notifications/:empId",

    protect,

    asyncHandler(async (req, res) => {
        const companyId =
            getCompanyId(req);

        const empId = normalizeString(
            req.params.empId,
            "employee ID",
            100
        );

        const filter = {
            companyId,
            empId
        };

        if (!isAdmin(req)) {
            filter._id =
                getUserId(req);
        }

        const user =
            await User.findOne(filter)
                .select("_id")
                .lean();

        if (!user) {
            throw fail(
                404,
                "User not found",
                "USER_NOT_FOUND"
            );
        }

        const notifications =
            await Notification.find({
                userId: user._id
            })
                .sort({
                    createdAt: -1
                })
                .lean();

        return res.json(notifications);
    })
);

/* =========================================================
   10. GET /hr/employees

   Company-specific HR employee listing.
========================================================= */

router.get(
    "/hr/employees",

    ...ADMIN_ACCESS,

    asyncHandler(async (req, res) => {
        const companyId =
            getCompanyId(req);

        const employees =
            await User.find({
                companyId,

                role: "employee"
            })
                .select(SAFE_USER_FIELDS)
                .lean();

        return res.json(employees);
    })
);

/* =========================================================
   IMS API AUTHENTICATION

   Required environment variables:

   IMS_API_KEY
   IMS_COMPANY_ID

   The API key is restricted to one configured company.
========================================================= */

const authenticateIMS = (
    req,
    res,
    next
) => {
    const configuredKey =
        process.env.IMS_API_KEY;

    const configuredCompanyId =
        process.env.IMS_COMPANY_ID;

    if (
        !configuredKey ||
        configuredKey.length < 32 ||
        !isValidObjectId(configuredCompanyId)
    ) {
        return res.status(503).json({
            success: false,

            message:
                "IMS integration unavailable"
        });
    }

    const providedKey =
        req.get("x-api-key");

    if (
        typeof providedKey !== "string" ||
        providedKey.length > 1024
    ) {
        return res.status(401).json({
            success: false,

            error: "Unauthorized"
        });
    }

    const expected =
        crypto.createHash("sha256")
            .update(configuredKey)
            .digest();

    const actual =
        crypto.createHash("sha256")
            .update(providedKey)
            .digest();

    if (
        !crypto.timingSafeEqual(
            expected,
            actual
        )
    ) {
        return res.status(401).json({
            success: false,

            error: "Unauthorized"
        });
    }

    req.imsCompanyId =
        configuredCompanyId;

    return next();
};

/* =========================================================
   11. POST /api/hr/sync-employee

   Secure IMS employee synchronization.

   Preserves idempotent existing-user response.

   New employees require:
   - Valid company
   - Active subscription
   - Purchased employee capacity
   - Valid department
   - Secure password
========================================================= */

router.post(
    "/api/hr/sync-employee",

    authenticateIMS,

    asyncHandler(async (req, res) => {
        const {
            empId,
            name,
            email,
            phone,
            role = "employee",
            companyCode,
            departmentId,
            password
        } = req.body || {};

        const normalizedEmpId =
            normalizeString(
                empId,
                "employee ID",
                100
            );

        const normalizedCompanyCode =
            normalizeString(
                companyCode,
                "company code",
                100
            ).toUpperCase();

        const company =
            await Company.findOne({
                _id: req.imsCompanyId,

                companyCode:
                    normalizedCompanyCode,

                status: "active",

                isDeleted: {
                    $ne: true
                }
            })
                .select("_id companyCode")
                .lean();

        if (!company) {
            throw fail(
                403,
                "Company access denied",
                "COMPANY_ACCESS_DENIED"
            );
        }

        const companyId =
            company._id;

        // Preserve original idempotent behavior.
        const existing =
            await User.findOne({
                companyId,

                empId:
                    normalizedEmpId
            })
                .select("_id empId")
                .lean();

        if (existing) {
            return res.json({
                success: true,

                message: "Already exists",

                empId:
                    existing.empId
            });
        }

        // IMS must not create privileged accounts.
        if (
            !["employee", "manager"].includes(role)
        ) {
            throw fail(
                403,
                "Invalid role for IMS synchronization",
                "INVALID_SYNC_ROLE"
            );
        }

        const normalizedName =
            normalizeString(name, "name");

        const normalizedEmail =
            normalizeEmail(email);

        const normalizedPhone =
            normalizePhone(phone);

        const validatedDepartmentId =
            validateObjectId(
                departmentId,
                "department ID"
            );

        const hashedPassword =
            await bcrypt.hash(
                validatePassword(password),
                BCRYPT_ROUNDS
            );

        const result =
            await withTransaction(
                async (session) => {
                    await acquireCompanyWriteLock(
                        companyId,
                        session
                    );

                    // Recheck idempotency inside transaction.
                    const existingUser =
                        await User.findOne({
                            companyId,

                            empId:
                                normalizedEmpId
                        })
                            .select("_id empId")
                            .session(session)
                            .lean();

                    if (existingUser) {
                        return {
                            alreadyExists: true,

                            empId:
                                existingUser.empId
                        };
                    }

                    const capacity =
                        await getEmployeeCapacity(
                            companyId,
                            session
                        );

                    if (
                        capacity.remainingSeats < 1
                    ) {
                        throw fail(
                            403,
                            "Employee limit exceeded. Upgrade plan required.",
                            "EMPLOYEE_LIMIT_EXCEEDED"
                        );
                    }

                    const department =
                        await Department.exists({
                            _id:
                                validatedDepartmentId,

                            companyId,

                            isActive: true
                        }).session(session);

                    if (!department) {
                        throw fail(
                            404,
                            "Department not found",
                            "DEPARTMENT_NOT_FOUND"
                        );
                    }

                    const duplicate =
                        await User.exists({
                            $or: [
                                {
                                    empId:
                                        normalizedEmpId
                                },
                                {
                                    companyId,

                                    email:
                                        normalizedEmail
                                },
                                {
                                    phone:
                                        normalizedPhone
                                }
                            ]
                        }).session(session);

                    if (duplicate) {
                        throw fail(
                            409,
                            "Employee ID, email or phone already exists",
                            "DUPLICATE_USER"
                        );
                    }

                    const [newUser] =
                        await User.create(
                            [
                                {
                                    companyId,

                                    empId:
                                        normalizedEmpId,

                                    name:
                                        normalizedName,

                                    email:
                                        normalizedEmail,

                                    phone:
                                        normalizedPhone,

                                    role,

                                    department:
                                        validatedDepartmentId,

                                    password:
                                        hashedPassword,

                                    hireDate:
                                        new Date()
                                }
                            ],

                            {
                                session
                            }
                        );

                    return {
                        alreadyExists: false,

                        empId:
                            newUser.empId,

                        employeeCapacity: {
                            purchasedSeats:
                                capacity.purchasedSeats,

                            currentEmployees:
                                capacity.currentEmployees + 1,

                            remainingSeats:
                                Math.max(
                                    capacity.remainingSeats - 1,
                                    0
                                )
                        }
                    };
                }
            );

        if (result.alreadyExists) {
            return res.json({
                success: true,

                message: "Already exists",

                empId: result.empId
            });
        }

        return res.json({
            success: true,

            message:
                "Employee synced to Attendance Portal",

            empId:
                result.empId,

            employeeCapacity:
                result.employeeCapacity
        });
    })
);

/* =========================================================
   12. GET /employee-overview

   Company attendance and monthly payroll dashboard.
========================================================= */

router.get(
    "/employee-overview",

    ...ADMIN_ACCESS,

    asyncHandler(async (req, res) => {
        const companyId =
            getCompanyId(req);

        const company =
            await getActiveCompany(companyId);

        const summary =
            await getAttendanceSummary(
                companyId,
                company.timezone
            );

        const monthPrefix =
            summary.date.slice(0, 7);

        const { empIds } =
            await getCompanyEmployeeIds(
                companyId
            );

        let totalPayroll = 0;

        // Respect the subscription payroll feature.
        if (req.plan?.features?.payroll === true) {
            const payrollResult =
                await Payroll.aggregate([
                    {
                        $match: {
                            empId: {
                                $in: empIds
                            },

                            month: {
                                $regex:
                                    `^${monthPrefix}`
                            }
                        }
                    },

                    {
                        $group: {
                            _id: null,

                            totalPayroll: {
                                $sum: {
                                    $ifNull: [
                                        "$netPayable",
                                        0
                                    ]
                                }
                            }
                        }
                    }
                ]);

            totalPayroll =
                payrollResult[0]?.totalPayroll ?? 0;
        }

        const employeeCapacity =
            await getEmployeeCapacity(
                companyId
            );

        return res.json({
            totalEmployees:
                summary.totalEmployees,

            presentToday:
                summary.present,

            absentToday:
                summary.absent,

            leaveToday:
                summary.leave,

            payrollThisMonth:
                totalPayroll,

            payrollAvailable:
                req.plan?.features?.payroll === true,

            employeeCapacity: {
                planName:
                    employeeCapacity.planName,

                purchasedSeats:
                    employeeCapacity.purchasedSeats,

                currentEmployees:
                    employeeCapacity.currentEmployees,

                remainingSeats:
                    employeeCapacity.remainingSeats,

                limitReached:
                    employeeCapacity.limitReached,

                usagePercentage:
                    Math.round(
                        (
                            employeeCapacity.currentEmployees /
                            employeeCapacity.purchasedSeats
                        ) * 100
                    )
            }
        });
    })
);

/* =========================================================
   REPORTING MANAGER VALIDATION

   Prevent circular reporting relationships.
========================================================= */

const validateReportingHierarchy = async (
    companyId,
    employeeId,
    manager,
    session
) => {
    const visited = new Set();

    let current = manager;

    let depth = 0;

    while (current) {
        const currentId =
            String(current._id);

        if (
            currentId === String(employeeId) ||
            visited.has(currentId)
        ) {
            throw fail(
                400,
                "Circular reporting hierarchy is not allowed",
                "INVALID_REPORTING_HIERARCHY"
            );
        }

        visited.add(currentId);

        depth++;

        if (depth > 100) {
            throw fail(
                409,
                "Reporting hierarchy requires review",
                "REPORTING_HIERARCHY_LIMIT"
            );
        }

        if (!current.reportingManager) {
            break;
        }

        current =
            await User.findOne({
                _id: current.reportingManager,

                companyId
            })
                .select(
                    "_id reportingManager"
                )
                .session(session)
                .lean();
    }
};

/* =========================================================
   13. PUT /assign-tl

   Existing User schema supports manager, not tl.

   Accept manager and legacy tl accounts.
========================================================= */

router.put(
    "/assign-tl",

    ...ADMIN_ACCESS,

    asyncHandler(async (req, res) => {
        const companyId =
            getCompanyId(req);

        const {
            employeeId,
            tlId
        } = req.body || {};

        validateObjectId(
            employeeId,
            "employee ID"
        );

        validateObjectId(
            tlId,
            "TL ID"
        );

        if (
            String(employeeId) === String(tlId)
        ) {
            throw fail(
                400,
                "Employee cannot report to themselves",
                "INVALID_MANAGER"
            );
        }

        await withTransaction(
            async (session) => {
                await acquireCompanyWriteLock(
                    companyId,
                    session
                );

                const employee =
                    await User.findOne({
                        _id: employeeId,

                        companyId
                    }).session(session);

                if (!employee) {
                    throw fail(
                        404,
                        "Employee not found",
                        "EMPLOYEE_NOT_FOUND"
                    );
                }

                validateTargetUser(
                    req,
                    employee
                );

                const tl =
                    await User.findOne({
                        _id: tlId,

                        companyId
                    })
                        .select(
                            "_id role reportingManager"
                        )
                        .session(session)
                        .lean();

                if (
                    !tl ||
                    !["tl", "manager"].includes(tl.role)
                ) {
                    throw fail(
                        400,
                        "Invalid TL",
                        "INVALID_TL"
                    );
                }

                await validateReportingHierarchy(
                    companyId,
                    employee._id,
                    tl,
                    session
                );

                employee.reportingManager =
                    tl._id;

                await employee.save({
                    session
                });
            }
        );

        return res.json({
            success: true,

            message:
                "TL assigned successfully"
        });
    })
);

/* =========================================================
   14. GET /my-team

   Return only authenticated user's company team.
========================================================= */

router.get(
    "/my-team",

    protect,

    attachSubscription,

    asyncHandler(async (req, res) => {
        const companyId =
            getCompanyId(req);

        const userId =
            getUserId(req);

        const employees =
            await User.find({
                companyId,

                reportingManager:
                    userId
            })
                .select(SAFE_USER_FIELDS)
                .lean();

        return res.json({
            success: true,

            employees
        });
    })
);

/* =========================================================
   EXPORT ROUTER
========================================================= */

module.exports = router;
