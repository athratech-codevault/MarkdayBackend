const express = require("express");
const router = express.Router();
const Payroll = require("../model/payroll"); 
const Employee = require("../model/user"); 
const Attendance = require("../model/Attendance");
const MonthlySummary= require('../model/recodattendance')
const ExcelJS = require("exceljs");
const Profile = require("../model/empslry");
const Holiday = require('../model/holidays'); 
const { protect, authorize } = require("../middleware/auth");
async function getProfileByEmpId(empId) {
  try {
    const employee = await Employee.findOne({ empId });

    console.log("EMPLOYEE:", employee);

    if (!employee) return null;

    // Try all possible fields
    let profile =
      await Profile.findOne({ user: employee._id });

    if (!profile) {
      profile =
        await Profile.findOne({ users: employee._id });
    }

    if (!profile) {
      profile =
        await Profile.findOne({ empId: empId });
    }

    if (!profile) {
      profile =
        await Profile.findOne({ user: empId });
    }

    console.log("PROFILE:", profile);

    return profile;
  } catch (error) {
    console.error("Profile fetch error:", error);
    return null;
  }
}

const monthNames = [
  "January","February","March","April","May","June",
  "July","August","September","October","November","December"
];

async function calculateWorkingDays(year, month) {
  const startDate = new Date(year, month - 1, 1);
  const endDate = new Date(year, month, 0, 23, 59, 59);

  const holidays = await Holiday.find({
    date: { $gte: startDate, $lte: endDate }
  });

  const holidayDates = holidays.map(h => h.date.toISOString().split("T")[0]);

  let workingDays = 0;
  const daysInMonth = new Date(year, month, 0).getDate();

  for (let day = 1; day <= daysInMonth; day++) {
    const date = new Date(year, month - 1, day);
    const dayOfWeek = date.getDay(); // 0 = Sunday

    if (dayOfWeek === 0) continue; 
    const dateString = date.toISOString().split("T")[0];
    if (holidayDates.includes(dateString)) continue;

    workingDays++;
  }

  return workingDays;
}



// ================= Get All Payroll List ==================
router.get("/list", async (req, res) => {
  try {
    // Get payrolls latest first
    const payrolls = await Payroll.find()
      .sort({ createdAt: -1 })
      .lean();

    // Get employees
    const employees = await Employee.find()
      .select("empId name")
      .lean();

    // Employee Map
    const employeeMap = employees.reduce((acc, emp) => {
      acc[emp.empId] = emp.name;
      return acc;
    }, {});

    const data = payrolls.map((p) => ({
      _id: p._id,

      // Employee
      empId: p.empId,
      name: employeeMap[p.empId] || "Unknown",

      // Payroll
      month: p.month,

      // Attendance
      totalOfficeDays: p.totalOfficeDays || 0,
      presentDays: p.presentDays || 0,
      leaveDays: p.leaveDays || 0,
      absentDays: p.absentDays || 0,

      // Rest Day / Holiday
      holidayDays:
        p.holidayDays ||
        p.restDays ||
        p.weekOffDays ||
        0,

      // OT
      overtimeHours:
        p.overtimeHours ||
        p.otHours ||
        0,

      overtimeAmount:
        p.overtimeAmount ||
        p.otAmount ||
        0,

      // Salary
      salary: p.salary || 0,
      perDayCost: p.perDayCost || 0,

      // Payable Days
      payableDays:
        p.payableDays ||
        (
          (p.presentDays || 0) +
          (p.leaveDays || 0) +
          (p.holidayDays || 0)
        ),

      // Gross
      grossSalary:
        p.grossSalary ||
        p.gross ||
        0,

      // Deductions
      advance: p.advance || 0,
      food: p.food || 0,
      stay: p.stay || 0,

      // Final
      netPayable:
        p.netPayable ||
        p.netPay ||
        0,

      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    }));

    return res.status(200).json({
      success: true,
      count: data.length,
      payrolls: data,
    });

  } catch (error) {
    console.error("Payroll List Error:", error);

    return res.status(500).json({
      success: false,
      message: "Error fetching payroll list",
      error: error.message,
    });
  }
});
// ================= Download Payroll Excel ==================
router.get("/download/:month", async (req, res) => {
  try {
    const { month } = req.params;

    if (!/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({
        success: false,
        message: "Month format must be YYYY-MM",
      });
    }

    let [year, m] = month.split("-");
    const prefix = `${year}-${m}`;
    const formattedMonth = `${monthNames[parseInt(m) - 1]}-${year}`;

    const payrolls = await Payroll.find({ month: prefix }).lean();
    const employees = await Employee.find().lean();

    const payrollMap = new Map();
    payrolls.forEach((p) => payrollMap.set(p.empId, p));

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet(`Payroll-${formattedMonth}`);

    worksheet.columns = [
      // ================= EMPLOYEE =================
      { header: "Employee ID", key: "empId", width: 15 },
      { header: "Employee Name", key: "name", width: 25 },
      { header: "Designation", key: "designation", width: 20 },
      { header: "Company", key: "company", width: 20 },

      // ================= BANK =================
      { header: "Bank Name", key: "bankName", width: 20 },
      { header: "Account Number", key: "accountNumber", width: 25 },
      { header: "IFSC Code", key: "ifsc", width: 15 },

      // ================= SALARY =================
      { header: "Salary", key: "salary", width: 15 },
      { header: "Per Day", key: "perDayPayment", width: 15 },
      { header: "Per Hour", key: "perHourPayment", width: 15 },

      // ================= DAYS =================
      { header: "Days In Month", key: "daysInMonth", width: 15 },

      { header: "Working Days", key: "workingDays", width: 15 },
      { header: "Non Working Paid", key: "nonWorkingPaidDays", width: 20 },
      { header: "Payable Days", key: "payableDays", width: 15 },

      { header: "Present", key: "presentDays", width: 12 },
      { header: "Leave", key: "leaveDays", width: 12 },
      { header: "Absent", key: "absentDays", width: 12 },
      { header: "Sunday", key: "sundayDays", width: 12 },
      { header: "Holiday", key: "holidayDays", width: 12 },

      // ================= SALARY BREAKDOWN =================
      { header: "Attendance Salary", key: "attendanceSalary", width: 20 },
      { header: "Food", key: "food", width: 12 },
      { header: "Stay", key: "stay", width: 12 },
      { header: "OT", key: "ot", width: 12 },
      { header: "Advance", key: "advance", width: 12 },

      { header: "Net Payable", key: "netPayable", width: 15 },
    ];

    let totalNetPayable = 0;

    for (const emp of employees) {
      const payroll = payrollMap.get(emp.empId) || {};

      const present = Number(payroll.presentDays || 0);
      const leave = Number(payroll.leaveDays || 0);
      const absent = Number(payroll.absentDays || 0);
      const sunday = Number(payroll.sundayDays || 0);
      const holiday = Number(payroll.holidayDays || 0);

      const workingDays = present + leave;
      const nonWorkingPaidDays = sunday + holiday;
      const payableDays = present + leave + sunday + holiday;

      const netPayable = Number(payroll.netPayable || 0);
      totalNetPayable += netPayable;

      worksheet.addRow({
        // EMPLOYEE
        empId: emp.empId,
        name: emp.name,
        designation: payroll.designation || "",
        company: payroll.companyName || "",

        // BANK (FIXED BACK)
        bankName: payroll.bankName || "",
        accountNumber: payroll.accountNumber || "",
        ifsc: payroll.ifscCode || "",

        // SALARY
        salary: payroll.salary || 0,
        perDayPayment: payroll.dailySalary || 0,
        perHourPayment: payroll.hourlyRate || 0,

        // DAYS
        daysInMonth: payroll.daysInMonth || 0,

        workingDays,
        nonWorkingPaidDays,
        payableDays,

        presentDays: present,
        leaveDays: leave,
        absentDays: absent,
        sundayDays: sunday,
        holidayDays: holiday,

        // SALARY BREAKDOWN
        attendanceSalary: payroll.attendanceSalary || 0,
        food: payroll.food || 0,
        stay: payroll.stay || 0,
        ot: payroll.overtimeAmount || 0,
        advance: payroll.advance || 0,

        netPayable,
      });
    }

    // HEADER STYLE
    const headerRow = worksheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: "FFFFFF" } };
    headerRow.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "1F4E78" },
    };
    headerRow.alignment = {
      vertical: "middle",
      horizontal: "center",
    };

    worksheet.views = [{ state: "frozen", ySplit: 1 }];
    worksheet.autoFilter = {
      from: "A1",
      to: "W1",
    };

    // TOTAL ROW
    const totalRow = worksheet.addRow({
      name: "TOTAL",
      netPayable: totalNetPayable,
    });

    totalRow.font = { bold: true };

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );

    res.setHeader(
      "Content-Disposition",
      `attachment; filename=Payroll-${formattedMonth}.xlsx`
    );

    await workbook.xlsx.write(res);
    res.end();

  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to generate payroll",
      error: error.message,
    });
  }
});

// ================= Create Payroll ==================
router.post("/create-aproll/:empId", async (req, res) => {
  try {
    const empId = req.params.empId;

    const employee = await Employee.findOne({ empId });
    if (!employee) return res.status(404).json({ message: "Employee not found" });

    const profile = await getProfileByEmpId(empId);
    if (!profile) return res.status(404).json({ message: "Profile not found" });

    const salary = Number(profile.slry || 0);

    let {
      month,
      advance = 0,
      food = 0,
      stay = 0,
      overtimeHours = 0,
    } = req.body;

    if (!month) {
      return res.status(400).json({ message: "Month required" });
    }

    let [year, monthNumber] = month.split("-");
    year = Number(year);
    monthNumber = Number(monthNumber);

    const prefix = `${year}-${String(monthNumber).padStart(2, "0")}`;

    const summary = await MonthlySummary.findOne({ empId, month: prefix });
    if (!summary) return res.status(404).json({ message: "Attendance not found" });

    const daysInMonth = new Date(year, monthNumber, 0).getDate();

    const presentDays = Number(summary.present || 0);
    const absentDays = Number(summary.absent || 0);
    const leaveDays = Number(summary.leave || 0);

    // =========================
    // SUNDAY CALCULATION
    // =========================
    let sundayDays = 0;
    for (let i = 1; i <= daysInMonth; i++) {
      const d = new Date(year, monthNumber - 1, i);
      if (d.getDay() === 0) sundayDays++;
    }

    // =========================
    // HOLIDAY FROM DB
    // =========================
    const holidayDays = await Holiday.countDocuments({ month: prefix });

    // =========================
    // FIX FUNCTION
    // =========================
    const fix = (n) => Number(Number(n).toFixed(2));

    // =========================
    // SALARY CALCULATION
    // =========================
    const dailySalary = fix(salary / daysInMonth);
    const hourlyRate = fix(dailySalary / 8);

    const attendanceSalary = fix(presentDays * dailySalary);

    const sundayHolidaySalary = fix(
      (sundayDays + holidayDays) * dailySalary
    );

    const foodAmount = fix(Number(food) * presentDays);

    const stayAmount = fix(Number(stay || 0));

    const overtimeAmount = fix(
      Number(overtimeHours || 0) * hourlyRate
    );

    const grossSalary = fix(
      attendanceSalary +
      sundayHolidaySalary +
      foodAmount +
      stayAmount +
      overtimeAmount
    );

    const netPayable = fix(grossSalary - Number(advance || 0));

    // =========================
    // DAYS LOGIC (FINAL FIX)
    // =========================

    const workingDays = presentDays + leaveDays;

    const nonWorkingPaidDays = sundayDays + holidayDays;

    const payableDays =
      presentDays + leaveDays + sundayDays + holidayDays;

    const totalOfficeDays = daysInMonth - sundayDays - holidayDays;

    const bankName = profile?.userAccount?.bank_name || "";
const accountNumber = profile?.userAccount?.account_number || "";
const ifscCode = profile?.userAccount?.Ifsc_code || "";

    // =========================
    // SAVE PAYROLL
    // =========================
    const payroll = new Payroll({
      empId,
      month: prefix,

      salary,
      daysInMonth,

      dailySalary,
      hourlyRate,

      totalOfficeDays,

      presentDays,
      absentDays,
      leaveDays,

      holidayDays,
      sundayDays,

      workingDays,
      nonWorkingPaidDays,
      payableDays,   // ✅ FINAL FIX ADDED

      attendanceSalary,
      sundayHolidaySalary,

      food: foodAmount,
      stay: stayAmount,

      overtimeHours,
      overtimeAmount,

      advance,

      grossSalary,
      netPayable,
       bankName,
  accountNumber,
  ifscCode,
    });

    await payroll.save();

    return res.status(201).json({
      message: "Payroll created successfully",
      payroll,
    });

  } catch (error) {
    return res.status(500).json({
      message: "Failed to create payroll",
      error: error.message,
    });
  }
});

// ================= Get Payroll by empId ===========================
router.get("/payroll/:empId", async (req, res) => {
  try {
    const { empId } = req.params;

    const payrolls = await Payroll.find({ empId })
      .sort({ month: -1 })
      .lean();

    if (!payrolls.length) {
      return res.status(404).json({
        success: false,
        message: `No payroll found for ${empId}`,
      });
    }

    const totalNetPayable = payrolls.reduce(
      (sum, item) => sum + (item.netPayable || 0),
      0
    );

    const totalGrossSalary = payrolls.reduce(
      (sum, item) => sum + (item.grossSalary || 0),
      0
    );

    const totalOvertime = payrolls.reduce(
      (sum, item) => sum + (item.overtimeAmount || 0),
      0
    );

    return res.status(200).json({
      success: true,
      employee: empId,

      summary: {
        totalPayrolls: payrolls.length,
        totalGrossSalary: Number(
          totalGrossSalary.toFixed(2)
        ),
        totalOvertime: Number(
          totalOvertime.toFixed(2)
        ),
        totalNetPayable: Number(
          totalNetPayable.toFixed(2)
        ),
      },

      payrolls,
    });
  } catch (error) {
    console.error("Payroll Fetch Error:", error);

    return res.status(500).json({
      success: false,
      message: "Error fetching payroll",
      error: error.message,
    });
  }
});

// ================= Update Payroll =================================
router.put("/:id/payroll", async (req, res) => {
  try {
    const {
      totalOfficeDays,
      presentDays,
      absentDays,
      paidLeaveDays,
      leaveDays,
      salary,
      advance,
      food,
    } = req.body;

    let perDayCost = 0;
    let netPayable = 0;

    // ✅ Safe calculation
    if (salary && totalOfficeDays) {
      perDayCost = salary / totalOfficeDays;

      // ✅ Total payable days logic
      const effectiveDays =
        (presentDays || 0) +
        (paidLeaveDays || 0); // paid leave = paid days

      const payableForDays = perDayCost * effectiveDays;

      // ❌ deductions
      const deductions =
        (advance || 0) +
        (food || 0);

      netPayable = payableForDays - deductions;
    }

    const updated = await Payroll.findByIdAndUpdate(
      req.params.id,
      {
        ...req.body,
        perDayCost,
        netPayable,
      },
      { new: true }
    );

    res.json({
      message: "Payroll updated successfully",
      updated,
    });
  } catch (error) {
    res.status(500).json({
      message: "Error updating payroll",
      error: error.message,
    });
  }
});

// ================= Delete Payroll ==================
router.delete("/emp/:empId/:month", async (req, res) => {
  try {
    const { empId, month } = req.params;
    const deleted = await Payroll.findOneAndDelete({ empId, month });
    if (!deleted) {
      return res.status(404).json({ message: `No payroll found for ${empId} in ${month}` });
    }
    res.json({ message: `Payroll for ${empId} (${month}) deleted`, deleted });
  } catch (error) {
    res.status(500).json({ message: "Error deleting payroll", error });
  }
});

module.exports = router;
