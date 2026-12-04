const express = require("express");
const Employee = require("../model/user");
const Attendance = require("../model/Attendance");
const router = express.Router();
const ExcelJS = require("exceljs");
const Notification = require("../model/Notification");
const Profile = require("../model/empslry");
// const { protect, authorize } = require("../middleware/auth");
const { protect } = require("../middleware/auth");
const attachSubscription = require("../middleware/attachSubscription");
const checkAccess = require("../middleware/checkAccess");
const User = require("../model/user");
router.post(
  "/download",
  protect,
  attachSubscription,
  checkAccess("attendance.download", "attendance"),
  async (req, res) => {
    try {
      let { date, fromDate, toDate } = req.body;
      let records = [];

      //  Single Date
      if (date) {
        const inputDate = new Date(date);
        if (isNaN(inputDate)) {
          return res
            .status(400)
            .json({ message: "Invalid date format. Use YYYY-MM-DD" });
        }

        const formattedWithZero = inputDate.toLocaleDateString("en-US");
        const formattedWithoutZero = `${inputDate.getMonth() + 1}/${inputDate.getDate()}/${inputDate.getFullYear()}`;

        records = await Attendance.find({
          date: { $in: [formattedWithZero, formattedWithoutZero] },
        });
      }

      // Date custom
      else if (fromDate && toDate) {
        const start = new Date(fromDate);
        const end = new Date(toDate);

        if (isNaN(start) || isNaN(end)) {
          return res
            .status(400)
            .json({ message: "Invalid date range format. Use YYYY-MM-DD" });
        }

        let dateList = [];
        let current = new Date(start);
        while (current <= end) {
          let withZero = current.toLocaleDateString("en-US");
          let withoutZero = `${current.getMonth() + 1}/${current.getDate()}/${current.getFullYear()}`;
          dateList.push(withZero, withoutZero);
          current.setDate(current.getDate() + 1);
        }

        records = await Attendance.find({ date: { $in: dateList } });
      } else {
        return res
          .status(400)
          .json({
            message: "Please provide either 'date' or 'fromDate' & 'toDate'",
          });
      }

      if (!records.length) {
        return res
          .status(404)
          .json({ message: "No records found for the given date(s)" });
      }

      // Excel export
      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet("Attendance");

      worksheet.columns = [
        { header: "Emp ID", key: "empId", width: 15 },
        { header: "Name", key: "name", width: 20 },
        { header: "Date", key: "date", width: 15 },
        { header: "In Time", key: "inTime", width: 15 },
        { header: "Out Time", key: "outTime", width: 15 },
        { header: "In Location", key: "inLocation", width: 40 },
        { header: "Out Location", key: "outLocation", width: 40 },
      ];

      records.forEach((r) => worksheet.addRow(r));

      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      res.setHeader(
        "Content-Disposition",
        `attachment; filename=attendance_${date || fromDate + "_to_" + toDate}.xlsx`,
      );

      await workbook.xlsx.write(res);
      res.end();
    } catch (err) {
      console.error("Download error:", err);
      res.status(500).json({ message: "Server error" });
    }
  },
);

router.get("/attendance-summary-today", async (req, res) => {
  try {
    // ✅ Current Date
    const today = new Date();

    const formattedWithZero = today.toLocaleDateString("en-US");
    const formattedWithoutZero = `${today.getMonth() + 1}/${today.getDate()}/${today.getFullYear()}`;

    // ✅ Total Employees
    const totalEmployees = await Employee.countDocuments({ role: "employee" });

    // ✅ Today Attendance Records
    const attendanceRecords = await Attendance.find({
      date: { $in: [formattedWithZero, formattedWithoutZero] },
    });

    let present = 0;
    let leave = 0;

    attendanceRecords.forEach((record) => {
      if (record.status === "leave") {
        leave++;
      } else {
        present++;
      }
    });

    const absent = totalEmployees - present - leave;

    const presentPercentage =
      totalEmployees > 0
        ? ((present / totalEmployees) * 100).toFixed(2)
        : "0.00";

    res.json({
      date: today.toISOString().split("T")[0],
      totalEmployees,
      present,
      absent,
      leave,
      presentPercentage: `${presentPercentage}%`,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error" });
  }
});
// ------------------ DOWNLOAD PROFILES ------------------

router.get("/download-profiles", async (req, res) => {
  try {
    const users = await Employee.find().lean();
    const userIds = users.map((u) => u._id);
    const profiles = await Profile.find({ users: { $in: userIds } }).lean();

    const profileMap = {};
    profiles.forEach((p) => {
      profileMap[p.users.toString()] = p;
    });

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet("Employee Profiles");

    worksheet.columns = [
      { header: "Emp ID", key: "empId", width: 15 },
      { header: "Name", key: "name", width: 20 },
      { header: "Email", key: "email", width: 25 },
      { header: "Phone", key: "phone", width: 20 },
      { header: "Gender", key: "gender", width: 10 },
      { header: "DOB()", key: "DOB", width: 15 },
      { header: "Hire Date", key: "hireDate", width: 15 },
      { header: "Role", key: "role", width: 15 },
      { header: "Salary", key: "slry", width: 15 },
      { header: "Designation", key: "Des", width: 20 },
      { header: "Company Name", key: "Company_Name", width: 25 },
      { header: "Bank Name", key: "bank_name", width: 20 },
      { header: "Account Number", key: "account_number", width: 20 },
      { header: "IFSC Code", key: "Ifsc_code", width: 20 },
    ];

    users.forEach((u) => {
      const p = profileMap[u._id.toString()] || {};
      worksheet.addRow({
        empId: u.empId || "",
        name: u.name || "",
        email: u.email || "",
        phone: u.phone || "",
        gender: u.gender || "",
        DOB: p.DOB ? new Date(p.DOB).toLocaleDateString("en-GB") : "",
        hireDate: u.hireDate
          ? new Date(u.hireDate).toLocaleDateString("en-GB")
          : "",
        role: u.role || "",
        slry: p.slry || "",
        Des: p.Des || "",
        Company_Name: p.Company_Name || "",
        bank_name: p.userAccount?.bank_name || "",
        account_number: p.userAccount?.account_number || "",
        Ifsc_code: p.userAccount?.Ifsc_code || "",
      });
    });

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      "attachment; filename=employee_profiles.xlsx",
    );

    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error("Download error:", err);
    res.status(500).json({ message: "Server error" });
  }
});

// ------------------ USERS ------------------

router.get(
  "/user",
  protect,
  attachSubscription,
  checkAccess("employee.view", "employee"),
  async (req, res) => {
    try {
      const employees = await Employee.find({})
        .select("empId name email phone hireDate photo designation")
        .lean();

      const employeeIds = employees.map((e) => e._id);
      const profiles = await Profile.find({ users: { $in: employeeIds } })
        .select("users slry Des DOB Company_Name userAccount")
        .lean();

      const profileMap = {};
      profiles.forEach((p) => {
        profileMap[p.users.toString()] = p;
      });

      const result = employees.map((e) => ({
        ...e,
        profile: profileMap[e._id.toString()] || null,
      }));

      res.json(result);
    } catch (err) {
      console.error(err);
      res.status(500).json({ success: false, message: "Server error" });
    }
  },
);

// ------------------ ATTENDANCE ------------------

router.get("/attendances", async (req, res) => {
  try {
    const { empId } = req.query;
    const query = empId ? { empId } : {};

    const records = await Attendance.find(query)
      .sort({ date: 1 })
      .select("-__v")
      .lean();

    res.json(records);
  } catch (err) {
    console.error("Error fetching attendance:", err);
    res.status(500).json({ success: false, message: "Server error" });
  }
});

// ------------------ USER BY EMPID ------------------

router.get("/user/:empId", async (req, res) => {
  try {
    const empId = req.params.empId;

    const user = await Employee.findOne({ empId })
      .select("empId name photo email designation")
      .lean();

    if (!user) return res.status(404).json({ error: "User not found" });

    const profile = await Profile.findOne({ users: user._id })
      .select("slry Des DOB Company_Name userAccount")
      .lean();

    res.json({
      ...user,
      profile: profile || null,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Error fetching user data" });
  }
});

// ------------------ UPDATE USER ------------------

router.put("/user/:empId/update", async (req, res) => {
  try {
    const empId = req.params.empId;
    let updateData = req.body;
    const blockeddata = ["empId", "password", "photo"];
    blockeddata.forEach((field) => delete updateData[field]);

    if (Object.keys(updateData).length === 0) {
      return res
        .status(400)
        .json({ error: "No valid fields provided for update" });
    }

    const user = await Employee.findOneAndUpdate(
      { empId },
      { $set: updateData },
      { new: true },
    );

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    await Notification.create({
      empId: user.empId,
      message: `Your profile was updated successfully.`,
    });

    res.json({ message: "User updated successfully", user });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Error updating user" });
  }
});

// ------------------ DELETE USER ------------------

router.delete("/user/:empId/delete", async (req, res) => {
  try {
    const empId = req.params.empId;
    const user = await Employee.findOneAndDelete({ empId });

    if (!user) return res.status(404).json({ error: "User not found" });

    await Notification.create({
      empId,
      message: `Your account has been deleted from the system.`,
    });

    res.json({ message: "User deleted successfully" });
  } catch (err) {
    res.status(500).json({ error: "Error deleting user" });
  }
});

router.get("/notifications/:empId", async (req, res) => {
  try {
    const { empId } = req.params;
    const notifications = await Notification.find({ empId }).sort({
      createdAt: -1,
    });
    res.json(notifications);
  } catch (err) {
    res.status(500).json({ error: "Error fetching notifications" });
  }
});

router.get("/hr/employees", async (req, res) => {
  const employees = await User.find({
    companyCode: req.user.companyCode,
    role: "employee",
  });

  res.json(employees);
});
router.post("/api/hr/sync-employee", async (req, res) => {
  if (req.headers["x-api-key"] !== "ims-secret") {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const { empId, name, email, phone, role, companyCode } = req.body;

  const existing = await User.findOne({ empId, companyCode });

  if (existing) {
    return res.json({ message: "Already exists" });
  }

  const newUser = new User({
    empId,
    name,
    email,
    phone,
    role,
    companyCode,
    password: "123456",
    hireDate: new Date(),
  });

  await newUser.save();

  res.json({ message: "Employee synced to Attendance Portal" });
});

router.get("/employee-overview", async (req, res) => {
  try {
    const today = new Date();

    const formattedWithZero = today.toLocaleDateString("en-US");
    const formattedWithoutZero = `${today.getMonth() + 1}/${today.getDate()}/${today.getFullYear()}`;

    // ✅ Total Employees
    const totalEmployees = await Employee.countDocuments({
      role: "employee",
    });

    // ✅ Attendance Today
    const attendanceRecords = await Attendance.find({
      date: { $in: [formattedWithZero, formattedWithoutZero] },
    });

    let present = 0;
    let leave = 0;

    attendanceRecords.forEach((r) => {
      if (r.status === "leave") {
        leave++;
      } else {
        present++;
      }
    });

    const absent = totalEmployees - present - leave;

    // ✅ Payroll This Month
    const Payroll = require("../model/payroll");

    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, "0");
    const monthPrefix = `${year}-${month}`;

    const payrolls = await Payroll.find({
      month: { $regex: `^${monthPrefix}` },
    });

    let totalPayroll = 0;

    payrolls.forEach((p) => {
      totalPayroll += p.netPayable || 0;
    });

    res.json({
      totalEmployees,
      presentToday: present,
      absentToday: absent,
      leaveToday: leave,
      payrollThisMonth: totalPayroll,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Server error" });
  }
});

router.put("/assign-tl", protect, async (req, res) => {
  try {
    const { employeeId, tlId } = req.body;

    const employee = await User.findById(employeeId);
    const tl = await User.findById(tlId);

    if (!employee) {
      return res.status(404).json({
        success: false,
        message: "Employee not found",
      });
    }

    if (!tl || tl.role !== "tl") {
      return res.status(400).json({
        success: false,
        message: "Invalid TL",
      });
    }

    employee.reportingManager = tl._id;

    await employee.save();

    res.json({
      success: true,
      message: "TL assigned successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

//this is for tl
router.get("/my-team", protect, async (req, res) => {
  try {
    const employees = await User.find({
      reportingManager: req.user._id,
    });

    res.json({
      success: true,
      employees,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

module.exports = router;
