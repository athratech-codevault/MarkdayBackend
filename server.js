
"use strict";

/* =========================================================
   ENVIRONMENT CONFIGURATION
========================================================= */

require("dotenv").config();

/* =========================================================
   DNS CONFIGURATION
========================================================= */

const dns = require("node:dns");
const { isIP } = require("node:net");

const configureDNS = () => {
    const value = process.env.DNS_SERVERS?.trim();

    if (!value) return;

    const servers = [
        ...new Set(
            value
                .split(",")
                .map((server) => server.trim())
                .filter(Boolean)
        )
    ];

    if (
        !servers.length ||
        servers.some((server) => !isIP(server))
    ) {
        throw new Error(
            "DNS_SERVERS must contain valid IP addresses"
        );
    }

    dns.setServers(servers);

    console.log(
        "DNS servers configured:",
        dns.getServers()
    );
};

// Configure DNS before loading database dependencies.
configureDNS();

/* =========================================================
   CORE DEPENDENCIES
========================================================= */

const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const morgan = require("morgan");
const path = require("path");
const http = require("http");
const crypto = require("crypto");

/* =========================================================
   APPLICATION CONFIGURATION
========================================================= */

const app = express();

const IS_PRODUCTION =
    process.env.NODE_ENV === "production";

const PORT = Number(process.env.PORT || 8000);

const HOST = process.env.HOST || "0.0.0.0";

const BODY_LIMIT =
    process.env.REQUEST_BODY_LIMIT || "50mb";

const WEBHOOK_PATH = "/api/billing/webhook";

const SHUTDOWN_TIMEOUT = 15000;

let isShuttingDown = false;
let isServerReady = false;
let redisConnected = false;

/* =========================================================
   HTTP SERVER
========================================================= */

const server = http.createServer(app);

server.keepAliveTimeout = 65000;
server.headersTimeout = 70000;
server.requestTimeout = 120000;

/* =========================================================
   SOCKET.IO
========================================================= */

const { initSocket } = require("./util/socket");

/* =========================================================
   REDIS
========================================================= */

const { connectRedis } = require("./config/redis");

/* =========================================================
   ENVIRONMENT VALIDATION
========================================================= */

const validateEnvironment = () => {
    const requiredVariables = [
        "MONGO_URI",
        "JWT_SECRET",
        "JWT_REFRESH_SECRET"
    ];

    if (IS_PRODUCTION) {
        requiredVariables.push(
            "CASHFREE_APP_ID",
            "CASHFREE_SECRET_KEY",
            "CORS_ORIGINS"
        );
    }

    const missingVariables = requiredVariables.filter(
        (key) =>
            typeof process.env[key] !== "string" ||
            !process.env[key].trim()
    );

    if (missingVariables.length > 0) {
        throw new Error(
            `Missing environment variables: ${missingVariables.join(", ")}`
        );
    }

    if (
        !Number.isInteger(PORT) ||
        PORT < 1 ||
        PORT > 65535
    ) {
        throw new Error("Invalid server PORT");
    }

    if (
        process.env.JWT_SECRET ===
        process.env.JWT_REFRESH_SECRET
    ) {
        throw new Error(
            "JWT_SECRET and JWT_REFRESH_SECRET must be different"
        );
    }

    if (IS_PRODUCTION) {
        if (
            Buffer.byteLength(process.env.JWT_SECRET) < 32 ||
            Buffer.byteLength(process.env.JWT_REFRESH_SECRET) < 32
        ) {
            throw new Error(
                "Production JWT secrets must contain at least 32 bytes"
            );
        }
    }

    const gstPercent = Number(
        process.env.BILLING_GST_PERCENT ?? 0
    );

    if (
        !Number.isFinite(gstPercent) ||
        gstPercent < 0 ||
        gstPercent > 100 ||
        Math.abs(
            gstPercent * 100 -
            Math.round(gstPercent * 100)
        ) > 0.000001
    ) {
        throw new Error(
            "Invalid BILLING_GST_PERCENT configuration"
        );
    }

    const trustProxyHops = Number(
        process.env.TRUST_PROXY_HOPS || 0
    );

    if (
        !Number.isInteger(trustProxyHops) ||
        trustProxyHops < 0 ||
        trustProxyHops > 10
    ) {
        throw new Error(
            "Invalid TRUST_PROXY_HOPS configuration"
        );
    }

    console.log("Environment configuration validated");
};

/* =========================================================
   EXPRESS SECURITY SETTINGS
========================================================= */

app.disable("x-powered-by");

const trustProxyHops = Number(
    process.env.TRUST_PROXY_HOPS || 0
);

if (
    Number.isInteger(trustProxyHops) &&
    trustProxyHops > 0 &&
    trustProxyHops <= 10
) {
    app.set("trust proxy", trustProxyHops);
}

/* =========================================================
   CORS CONFIGURATION
========================================================= */

const configuredOrigins = (
    process.env.CORS_ORIGINS || ""
)
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

const developmentOrigins = [
    "https://markday.athratech.com",
    "http://localhost:3000",
    "http://localhost:3001",
    "http://localhost:4173",
    "http://localhost:5173",
    "http://localhost:5174",
    "http://127.0.0.1:3000",
    "http://127.0.0.1:5173"
];

const allowedOrigins = new Set(
    IS_PRODUCTION
        ? configuredOrigins
        : [
            ...configuredOrigins,
            ...developmentOrigins
        ]
);

const corsOptions = {
    origin(origin, callback) {
        // Allow native apps and server-to-server requests.
        if (!origin) {
            return callback(null, true);
        }

        if (allowedOrigins.has(origin)) {
            return callback(null, true);
        }

        const error = new Error(
            "Origin is not allowed"
        );

        error.status = 403;
        error.code = "CORS_NOT_ALLOWED";

        return callback(error);
    },

    credentials: true,

    methods: [
        "GET",
        "POST",
        "PUT",
        "PATCH",
        "DELETE",
        "OPTIONS",
        "HEAD"
    ],

    exposedHeaders: [
        "Content-Disposition",
        "Content-Length",
        "Retry-After",
        "X-Request-ID"
    ],

    maxAge: 86400,

    optionsSuccessStatus: 204
};

app.use(cors(corsOptions));

/* =========================================================
   BASIC SECURITY HEADERS
========================================================= */

app.use((req, res, next) => {
    res.setHeader(
        "X-Content-Type-Options",
        "nosniff"
    );

    res.setHeader(
        "X-Frame-Options",
        "DENY"
    );

    res.setHeader(
        "Referrer-Policy",
        "no-referrer"
    );

    next();
});

/* =========================================================
   REQUEST TRACKING
========================================================= */

app.use((req, res, next) => {
    const requestId = crypto.randomUUID();

    req.requestId = requestId;

    res.setHeader(
        "X-Request-ID",
        requestId
    );

    next();
});

/* =========================================================
   REQUEST LOGGING
========================================================= */

morgan.token("safe-path", (req) => {
    return (
        req.originalUrl ||
        req.url ||
        "/"
    ).split("?")[0];
});

morgan.token(
    "request-id",
    (req) => req.requestId || "-"
);

const logFormat = IS_PRODUCTION
    ? ":method :safe-path :status :response-time ms requestId=:request-id"
    : ":method :safe-path :status :response-time ms";

app.use(
    morgan(logFormat, {
        skip: (req, res) =>
            req.path === "/health" &&
            res.statusCode === 200
    })
);

/* =========================================================
   GRACEFUL SHUTDOWN REQUEST GUARD
========================================================= */

app.use((req, res, next) => {
    if (
        isShuttingDown &&
        req.path !== "/health"
    ) {
        res.setHeader("Connection", "close");
        res.setHeader("Retry-After", "5");

        return res.status(503).json({
            success: false,
            message: "Server temporarily unavailable"
        });
    }

    next();
});

/* =========================================================
   CASHFREE WEBHOOK BODY HANDLING
========================================================= */

const isCashfreeWebhook = (req) => {
    const requestPath = (
        req.originalUrl ||
        req.url ||
        ""
    )
        .split("?")[0]
        .replace(/\/+$/, "")
        .toLowerCase();

    return (
        req.method === "POST" &&
        requestPath === WEBHOOK_PATH
    );
};

/*
   Preserve original webhook request bytes.
   Reject unsupported content encoding.
*/

app.use((req, res, next) => {
    if (!isCashfreeWebhook(req)) {
        return next();
    }

    const encoding = (
        req.get("Content-Encoding") ||
        "identity"
    ).toLowerCase();

    if (encoding !== "identity") {
        return res.status(415).json({
            success: false,
            message: "Unsupported webhook content encoding"
        });
    }

    if (!req.is("application/json")) {
        return res.status(415).json({
            success: false,
            message: "Webhook requires application/json"
        });
    }

    next();
});

/* =========================================================
   DEDICATED WEBHOOK JSON PARSER
========================================================= */

const webhookJsonParser = express.json({
    limit: "1mb",

    strict: true,

    inflate: false,

    verify(req, res, buffer) {
        req.rawBody = Buffer.from(buffer);
    }
});

/* =========================================================
   GENERAL JSON PARSER
========================================================= */

const generalJsonParser = express.json({
    limit: BODY_LIMIT,
    strict: true
});

/* =========================================================
   SELECT REQUEST PARSER
========================================================= */

app.use((req, res, next) => {
    if (isCashfreeWebhook(req)) {
        return webhookJsonParser(
            req,
            res,
            next
        );
    }

    return generalJsonParser(
        req,
        res,
        next
    );
});

/* =========================================================
   URL-ENCODED REQUESTS
========================================================= */

app.use(
    express.urlencoded({
        extended: true,
        limit: BODY_LIMIT,
        parameterLimit: 10000
    })
);

/* =========================================================
   STATIC UPLOADS
========================================================= */

app.use(
    "/upload",

    express.static(
        path.join(__dirname, "upload"),

        {
            dotfiles: "deny",

            index: false,

            redirect: false,

            etag: true,

            lastModified: true,

            maxAge: 0,

            setHeaders(res, filePath) {
                res.setHeader(
                    "X-Content-Type-Options",
                    "nosniff"
                );

                res.setHeader(
                    "Cache-Control",
                    "private, no-cache"
                );

                res.setHeader(
                    "Content-Security-Policy",
                    "default-src 'none'; sandbox"
                );

                const extension = path
                    .extname(filePath)
                    .toLowerCase();

                const activeContent = [
                    ".html",
                    ".htm",
                    ".svg",
                    ".xml",
                    ".js",
                    ".mjs",
                    ".xhtml"
                ];

                if (activeContent.includes(extension)) {
                    res.setHeader(
                        "Content-Disposition",
                        "attachment"
                    );
                }
            }
        }
    )
);

/* =========================================================
   ROUTE IMPORTS
========================================================= */

const authRoutes = require("./route/auth");

const attendanceRoutes = require("./route/attendanc");

const adminRoutes = require("./route/admin");

const LeaveRoutes = require("./route/Leave");

const emp_pay = require("./route/emp_pay");

const holidayRoutes = require("./route/holidayRoutes");

const track_location = require("./route/livelocation");

const payroll = require("./route/payrolls");

const profile = require("./route/profile");

const company = require("./route/companyRoute");

const hrtoute = require("./route/hrroute");

const notificationRoutes = require("./route/notificationroute");

const Departmentcheck = require("./route/DepartmentRoute");

const Setting = require("./route/settingRoute");

const invoicepdf = require("./route/invoice");

const billingRoutes = require("./route/billing");

/* =========================================================
   REGISTER ALL EXISTING ROUTES
========================================================= */

app.use("/api/auth", authRoutes);

app.use("/api/billing", billingRoutes);

app.use("/api/attendanc", attendanceRoutes);

app.use("/api/admin", adminRoutes);

app.use("/api/leave", LeaveRoutes);

app.use("/api/emp", emp_pay);

app.use("/api/holidays", holidayRoutes);

app.use("/api/track-location", track_location);

app.use("/api/payroll", payroll);

app.use("/profile", profile);

app.use("/create-com", company);

app.use("/hrroute", hrtoute);

app.use("/settings/v1", Setting);

app.use("/api/notifications", notificationRoutes);

app.use("/department", Departmentcheck);

app.use("/get-invoicepdf", invoicepdf);

/* =========================================================
   DEFAULT ROUTE
========================================================= */

app.get("/", (req, res) => {
    return res.json({
        success: true,
        message: "Attendance Backend Running 🚀"
    });
});

/* =========================================================
   HEALTH CHECK
========================================================= */

app.get("/health", (req, res) => {
    const mongoStatus =
        mongoose.connection.readyState === 1;

    const healthy =
        mongoStatus &&
        redisConnected &&
        isServerReady &&
        !isShuttingDown;

    res.setHeader(
        "Cache-Control",
        "no-store"
    );

    return res
        .status(healthy ? 200 : 503)
        .json({
            success: healthy,

            server: isShuttingDown
                ? "SHUTTING_DOWN"
                : "UP",

            mongodb: mongoStatus
                ? "UP"
                : "DOWN",

            redis: redisConnected
                ? "INITIALIZED"
                : "DOWN",

            ready: healthy
        });
});

/* =========================================================
   LIVENESS CHECK
========================================================= */

app.get("/live", (req, res) => {
    res.setHeader(
        "Cache-Control",
        "no-store"
    );

    return res.status(200).json({
        success: true,
        status: "UP"
    });
});

/* =========================================================
   404 HANDLER
========================================================= */

app.use((req, res) => {
    return res.status(404).json({
        success: false,

        code: "ROUTE_NOT_FOUND",

        message: "Requested endpoint not found",

        requestId: req.requestId
    });
});

/* =========================================================
   GLOBAL ERROR HANDLER
========================================================= */

app.use((error, req, res, next) => {
    if (res.headersSent) {
        return next(error);
    }

    const originalStatus = Number(
        error.statusCode ||
        error.status ||
        500
    );

    let statusCode =
        Number.isInteger(originalStatus) &&
        originalStatus >= 400 &&
        originalStatus <= 599
            ? originalStatus
            : 500;

    let code = "INTERNAL_SERVER_ERROR";

    let message =
        "An unexpected server error occurred";

    /* INVALID JSON */

    if (error.type === "entity.parse.failed") {
        statusCode = 400;
        code = "INVALID_JSON";
        message = "Invalid JSON request body";
    }

    /* REQUEST TOO LARGE */

    else if (
        error.type === "entity.too.large" ||
        statusCode === 413
    ) {
        statusCode = 413;
        code = "PAYLOAD_TOO_LARGE";
        message = "Request body exceeds the allowed size";
    }

    /* CORS ERROR */

    else if (error.code === "CORS_NOT_ALLOWED") {
        statusCode = 403;
        code = "CORS_NOT_ALLOWED";
        message = "Request origin is not allowed";
    }

    /* MONGOOSE VALIDATION ERROR */

    else if (error.name === "ValidationError") {
        statusCode = 400;
        code = "VALIDATION_ERROR";
        message = "Invalid request data";
    }

    /* INVALID MONGODB IDENTIFIER */

    else if (error.name === "CastError") {
        statusCode = 400;
        code = "INVALID_IDENTIFIER";
        message = "Invalid resource identifier";
    }

    /* DUPLICATE DATABASE RECORD */

    else if (error.code === 11000) {
        statusCode = 409;
        code = "DUPLICATE_RECORD";
        message = "A conflicting record already exists";
    }

    /* JWT ERRORS */

    else if (
        error.name === "JsonWebTokenError" ||
        error.name === "TokenExpiredError"
    ) {
        statusCode = 401;
        code = "INVALID_TOKEN";
        message = "Invalid or expired authentication token";
    }

    /* MULTER ERRORS */

    else if (error.name === "MulterError") {
        statusCode =
            error.code === "LIMIT_FILE_SIZE"
                ? 413
                : 400;

        code =
            error.code === "LIMIT_FILE_SIZE"
                ? "FILE_TOO_LARGE"
                : "UPLOAD_ERROR";

        message =
            error.code === "LIMIT_FILE_SIZE"
                ? "Uploaded file exceeds the allowed size"
                : "Invalid file upload";
    }

    /* OTHER CLIENT ERRORS */

    else if (statusCode < 500) {
        const clientErrors = {
            400: "Invalid request",
            401: "Authentication required",
            403: "Access denied",
            404: "Resource not found",
            405: "Method not allowed",
            409: "Request conflict",
            415: "Unsupported content type",
            422: "Unable to process request",
            429: "Too many requests"
        };

        code = `HTTP_${statusCode}`;

        message =
            clientErrors[statusCode] ||
            "Unable to process request";
    }

    /* SAFE ERROR LOGGING */

    console.error("[Application Error]", {
        requestId: req.requestId,

        method: req.method,

        path: (
            req.originalUrl ||
            req.url ||
            ""
        ).split("?")[0],

        statusCode,

        name: error.name,

        code
    });

    return res.status(statusCode).json({
        success: false,
        code,
        message,
        requestId: req.requestId
    });
});

/* =========================================================
   MONGODB CONNECTION EVENTS
========================================================= */

mongoose.connection.on("connected", () => {
    console.log("MongoDB connection established");
});

mongoose.connection.on("disconnected", () => {
    console.warn("MongoDB disconnected");
});

mongoose.connection.on("reconnected", () => {
    console.log("MongoDB reconnected");
});

mongoose.connection.on("error", (error) => {
    console.error(
        "MongoDB connection error:",
        error.name,
        error.code || ""
    );
});

/* =========================================================
   HTTP CONNECTION TRACKING
========================================================= */

const activeConnections = new Set();

server.on("connection", (socket) => {
    activeConnections.add(socket);

    socket.once("close", () => {
        activeConnections.delete(socket);
    });
});

/* =========================================================
   START HTTP SERVER
========================================================= */

const listenServer = () => {
    return new Promise((resolve, reject) => {
        const onError = (error) => {
            server.removeListener(
                "listening",
                onListening
            );

            reject(error);
        };

        const onListening = () => {
            server.removeListener(
                "error",
                onError
            );

            resolve();
        };

        server.once("error", onError);

        server.once("listening", onListening);

        server.listen(PORT, HOST);
    });
};

/* =========================================================
   APPLICATION STARTUP
========================================================= */

const startServer = async () => {
    try {
        /* 1. Validate environment */

        validateEnvironment();

        /* 2. Connect MongoDB */

        await mongoose.connect(
            process.env.MONGO_URI,

            {
                maxPoolSize: 30,

                minPoolSize: 2,

                serverSelectionTimeoutMS: 10000,

                connectTimeoutMS: 10000,

                socketTimeoutMS: 45000,

                maxIdleTimeMS: 60000
            }
        );

        console.log("MongoDB Connected");

        /* 3. Connect Redis */

        await connectRedis();

        redisConnected = true;

        console.log(
            "Redis initialization completed"
        );

        /* 4. Initialize Socket.IO */

        await initSocket(server);

        console.log("Socket.IO Initialized");

        /* 5. Start subscription cron */

        const enableCron =
            process.env.ENABLE_SUBSCRIPTION_CRON !== "false";

        if (enableCron) {
            require("./cron/subscriptionCron");

            console.log(
                "Subscription Cron Started"
            );
        } else {
            console.log(
                "Subscription Cron Disabled"
            );
        }

        /* 6. Start HTTP server */

        if (isShuttingDown) {
            throw new Error(
                "Startup interrupted by shutdown"
            );
        }

        await listenServer();

        isServerReady = true;

        console.log(
            `Server running on ${HOST}:${PORT}`
        );

        console.log(
            `Environment: ${process.env.NODE_ENV || "development"}`
        );

    } catch (error) {
        console.error(
            "Server Startup Error:",
            error.name,
            error.code || "",
            error.message
        );

        await shutdown(
            "STARTUP_FAILURE",
            1
        );
    }
};

/* =========================================================
   GRACEFUL SHUTDOWN
========================================================= */

const shutdown = async (
    signal,
    exitCode = 0
) => {
    if (isShuttingDown) {
        return;
    }

    isShuttingDown = true;
    isServerReady = false;

    console.log(
        `Shutdown initiated: ${signal}`
    );

    const forceShutdown = setTimeout(() => {
        console.error(
            "Shutdown deadline exceeded"
        );

        for (const socket of activeConnections) {
            socket.destroy();
        }

        process.exit(1);

    }, SHUTDOWN_TIMEOUT);

    forceShutdown.unref();

    try {
        /* Stop accepting HTTP requests */

        if (server.listening) {
            await new Promise((resolve, reject) => {
                server.close((error) => {
                    if (error) {
                        return reject(error);
                    }

                    resolve();
                });

                if (
                    typeof server.closeIdleConnections ===
                    "function"
                ) {
                    server.closeIdleConnections();
                }
            });
        }

        console.log("HTTP Server Closed");

        /* Disconnect MongoDB */

        if (mongoose.connection.readyState !== 0) {
            await mongoose.disconnect();
        }

        console.log(
            "MongoDB Connection Closed"
        );

        redisConnected = false;

        clearTimeout(forceShutdown);

        console.log(
            "Application Shutdown Completed"
        );

        process.exit(exitCode);

    } catch (error) {
        console.error(
            "Shutdown Error:",
            error.name,
            error.code || ""
        );

        clearTimeout(forceShutdown);

        for (const socket of activeConnections) {
            socket.destroy();
        }

        process.exit(1);
    }
};

/* =========================================================
   PROCESS SIGNALS
========================================================= */

process.once("SIGTERM", () => {
    void shutdown("SIGTERM");
});

process.once("SIGINT", () => {
    void shutdown("SIGINT");
});

/* =========================================================
   UNHANDLED PROCESS ERRORS
========================================================= */

process.on("unhandledRejection", (reason) => {
    console.error(
        "Unhandled Promise Rejection:",
        reason?.name || "UnknownError",
        reason?.code || ""
    );

    void shutdown(
        "UNHANDLED_REJECTION",
        1
    );
});

process.on("uncaughtException", (error) => {
    console.error(
        "Uncaught Exception:",
        error.name,
        error.code || ""
    );

    void shutdown(
        "UNCAUGHT_EXCEPTION",
        1
    );
});

/* =========================================================
   START APPLICATION
========================================================= */

if (require.main === module) {
    void startServer();
}

/* =========================================================
   EXPORTS
========================================================= */

module.exports = {
    app,
    server,
    startServer,
    shutdown
};
