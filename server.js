const express = require("express");
const mongoose = require("mongoose");
const cors = require("cors");
const dotenv = require("dotenv");
const morgan = require("morgan");
const path = require("path");
const bodyParser = require("body-parser");
const http = require("http");

dotenv.config();

const app = express();
const PORT = process.env.PORT || 8000;

// =====================================================
// CREATE HTTP SERVER
// =====================================================

const server = http.createServer(app);

// =====================================================
// SOCKET
// =====================================================

const { initSocket } = require("./util/socket");

// Initialize Socket ONLY ONCE
initSocket(server);

// =====================================================
// REDIS
// =====================================================

const { connectRedis } = require("./config/redis");

// =====================================================
// MIDDLEWARE
// =====================================================

app.use(cors());

app.use(morgan("dev"));

app.use(express.json({ verify(req, res, buf) {
  if (req.originalUrl.split("?")[0] === "/api/billing/webhook") req.rawBody = Buffer.from(buf);
} }));

app.use(
  express.urlencoded({
    extended: true,
  }),
);

app.use(
  bodyParser.json({
    limit: "50mb",
  }),
);

app.use(
  bodyParser.urlencoded({
    limit: "50mb",
    extended: true,
  }),
);

app.use("/upload", express.static(path.join(__dirname, "upload")));

// =====================================================
// ROUTES
// =====================================================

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

// =====================================================
// USE ROUTES
// =====================================================

app.use("/api/auth", authRoutes);
app.use("/api/billing", require("./route/billing"));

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

// =====================================================
// DEFAULT ROUTE
// =====================================================

app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "Attendance Backend Running 🚀",
  });
});

// =====================================================
// HEALTH CHECK
// =====================================================

app.get("/health", async (req, res) => {
  try {
    const mongoStatus = mongoose.connection.readyState === 1;

    return res.status(mongoStatus ? 200 : 503).json({
      success: mongoStatus,
      server: "UP",
      mongodb: mongoStatus ? "UP" : "DOWN",
    });
  } catch (error) {
    return res.status(503).json({
      success: false,
      server: "UP",
      mongodb: "DOWN",
    });
  }
});

// =====================================================
// START SERVER
// =====================================================

const startServer = async () => {
  try {
    // -------------------------------------------------
    // MongoDB
    // -------------------------------------------------

    await mongoose.connect(process.env.MONGO_URI);

    console.log("✅ MongoDB Connected");

    // -------------------------------------------------
    // Redis
    // -------------------------------------------------

    await connectRedis();

    console.log("✅ Redis Connected");

    // -------------------------------------------------
    // Cron Jobs
    // -------------------------------------------------

    require("./cron/subscriptionCron");

    console.log("✅ Subscription Cron Started");

    // -------------------------------------------------
    // Start HTTP Server
    // -------------------------------------------------

    server.listen(PORT, () => {
      console.log(`🚀 Server running on port ${PORT}`);
    });
  } catch (error) {
    console.error("❌ Server Startup Error:", error.message);

    process.exit(1);
  }
};

// =====================================================
// START APPLICATION
// =====================================================

startServer();
