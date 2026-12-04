const express = require("express");
const router = express.Router();

const Leave = require("../model/leave");
const User = require("../model/user");
const Holiday = require("../model/holidays");
const Notification = require("../model/Notification");

const sendPushNotification = require("../util/sendPushNotification");
const checkAccess = require("../middleware/checkAccess");

// ===============================
// APPLY LEAVE
// ===============================
router.post("/apply", checkAccess("leave.apply"), async (req, res) => {
  try {
    const { empId, empName, startDate, endDate, reason, leaveType } = req.body;

    // ==========================================
    // 1. BASIC VALIDATION
    // ==========================================
    if (!empId || !empName || !startDate || !endDate || !reason) {
      return res.status(400).json({
        success: false,
        error: "All fields are required",
      });
    }

    // ==========================================
    // 2. EMPLOYEE CHECK
    // ==========================================
    const employee = await User.findOne({ empId });

    if (!employee) {
      return res.status(404).json({
        success: false,
        error: "Employee not found",
      });
    }

    // ==========================================
    // 3. DATE PARSING
    // ==========================================
    const start = new Date(startDate);
    const end = new Date(endDate);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      return res.status(400).json({
        success: false,
        error: "Invalid date format",
      });
    }

    // ==========================================
    // 4. NORMALIZE DATES
    // ==========================================
    const requestedStart = new Date(start);
    requestedStart.setHours(0, 0, 0, 0);

    const requestedEnd = new Date(end);
    requestedEnd.setHours(23, 59, 59, 999);

    // ==========================================
    // 5. END DATE CANNOT BE BEFORE START DATE
    // ==========================================
    if (requestedEnd < requestedStart) {
      return res.status(400).json({
        success: false,
        error: "End date cannot be before start date",
      });
    }

    // ==========================================
    // 6. PAST DATE NOT ALLOWED
    // ==========================================
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    if (requestedStart < today) {
      return res.status(400).json({
        success: false,
        error: "You cannot apply leave for a past date",
      });
    }

    // ==========================================
    // 7. MAXIMUM LEAVE RANGE
    // OPTIONAL - production safety
    // ==========================================
    const durationDays =
      Math.ceil((requestedEnd - requestedStart) / (1000 * 60 * 60 * 24)) + 1;

    if (durationDays > 30) {
      return res.status(400).json({
        success: false,
        error: "You cannot apply leave for more than 30 days at once",
      });
    }

    // ==========================================
    // 8. EXISTING LEAVE / DUPLICATE DATE CHECK
    // ==========================================
    const overlappingLeave = await Leave.findOne({
      employeeId: empId,

      // Rejected leave should NOT block re-application
      status: {
        $in: ["pending", "approved"],
      },

      // Existing leave overlaps requested range
      startDate: {
        $lte: requestedEnd,
      },

      endDate: {
        $gte: requestedStart,
      },
    });

    if (overlappingLeave) {
      return res.status(400).json({
        success: false,
        error: "Leave already exists for one or more selected dates",
        existingLeave: {
          startDate: overlappingLeave.startDate,
          endDate: overlappingLeave.endDate,
          status: overlappingLeave.status,
        },
      });
    }

    // ==========================================
    // 9. OPTIONAL LEAVE
    // ==========================================
    let paidDays = 0;
    let unpaidDays = durationDays;
    let leaveTypeSummary = "unpaid";

    if (leaveType === "optional_leave") {
      // Optional leave = only one day
      if (durationDays !== 1) {
        return res.status(400).json({
          success: false,
          error: "Optional leave can only be for 1 day",
        });
      }

      const optionalHoliday = await Holiday.findOne({
        date: {
          $gte: requestedStart,
          $lte: requestedEnd,
        },
        category: "optional",
      });

      if (!optionalHoliday) {
        return res.status(400).json({
          success: false,
          error: "Selected date is not an optional holiday",
        });
      }

      // ==========================================
      // OPTIONAL LEAVE YEAR LIMIT
      // ==========================================
      const yearStart = new Date(requestedStart.getFullYear(), 0, 1);

      yearStart.setHours(0, 0, 0, 0);

      const yearEnd = new Date(requestedStart.getFullYear(), 11, 31);

      yearEnd.setHours(23, 59, 59, 999);

      const usedOptionalLeaves = await Leave.countDocuments({
        employeeId: empId,

        leaveType: "optional_leave",

        status: {
          $in: ["pending", "approved"],
        },

        startDate: {
          $gte: yearStart,
          $lte: yearEnd,
        },
      });

      if (usedOptionalLeaves >= 2) {
        return res.status(400).json({
          success: false,
          error: "Only 2 optional leaves are allowed in a year",
        });
      }

      paidDays = 1;
      unpaidDays = 0;
      leaveTypeSummary = "optional_leave";
    } else {
      // ==========================================
      // 10. PAID LEAVE ELIGIBILITY
      // ==========================================
      const hireDate = new Date(employee.hireDate);

      const sixMonthsPassed = today - hireDate >= 183 * 24 * 60 * 60 * 1000;

      if (sixMonthsPassed) {
        const paidLeaveRemaining = Math.max(
          (employee.paidLeave?.total || 0) - (employee.paidLeave?.used || 0),
          0,
        );

        paidDays = Math.min(durationDays, paidLeaveRemaining);

        unpaidDays = durationDays - paidDays;

        leaveTypeSummary =
          paidDays > 0 && unpaidDays > 0
            ? "partially paid"
            : paidDays > 0
              ? "paid"
              : "unpaid";
      }
    }

    // ==========================================
    // 11. CREATE LEAVE
    // ==========================================
    const newLeave = new Leave({
      employeeId: empId,
      employeeName: empName,

      startDate: requestedStart,
      endDate: requestedEnd,

      reason,

      status: "pending",

      approveBy: "",

      appliedAt: new Date(),

      leaveType: leaveTypeSummary,

      paidDays,

      unpaidDays,
    });

    await newLeave.save();

    // ==========================================
    // 12. NOTIFICATION
    // ==========================================
    const io = req.app.get("io");

    const admins = await User.find({
      role: {
        $in: ["admin", "hr_admin"],
      },
    });

    for (const admin of admins) {
      const notification = await Notification.create({
        title: "New Leave Request",

        message: `${empName} applied for leave`,

        type: "LEAVE",

        userId: admin._id,
      });

      // Realtime notification
      if (io) {
        io.to(admin._id.toString()).emit("notification", notification);
      }

      // Android push notification
      if (admin.fcmToken) {
        await sendPushNotification(
          admin.fcmToken,
          "New Leave Request",
          `${empName} applied for leave`,
        );
      }
    }

    // ==========================================
    // 13. RESPONSE
    // ==========================================
    return res.status(201).json({
      success: true,

      message: `Leave request submitted as ${leaveTypeSummary}.`,

      leave: newLeave,
    });
  } catch (error) {
    console.error("Apply Leave Error:", error);

    return res.status(500).json({
      success: false,
      error: "Failed to apply for leave.",
    });
  }
});

// Get leaves by employee code
router.get("/my/:employeeId", checkAccess("leave.view"),async (req, res) => {
  try {
    const { employeeId } = req.params;
    const employee = await User.findOne({ empId: employeeId });

    if (!employee) {
      return res.status(404).json({ error: "Employee not found" });
    }

    const leaves = await Leave.find({ employeeId: employee.empId }).sort({
      appliedAt: -1,
    });

    const approvedLeaves = await Leave.find({
      employeeId: employee.empId,
      status: "approved",
    });

    let usedPaidLeave = 0;
    let usedOptionalLeave = 0;

    for (const leave of approvedLeaves) {
      const start = new Date(leave.startDate);
      const end = new Date(leave.endDate);

      if (end >= start) {
        const duration = Math.ceil((end - start) / (1000 * 60 * 60 * 24)) + 1;

        if (leave.leaveType === "paid") {
          usedPaidLeave += duration;
        }

        if (leave.leaveType === "optional_leave") {
          usedOptionalLeave += 1;
        }
      }
    }

    const hireDate = new Date(employee.hireDate);
    const today = new Date();
    const sixMonthsPassed = today - hireDate >= 183 * 24 * 60 * 60 * 1000;

    const totalPaidLeave = sixMonthsPassed ? employee.paidLeave?.total || 0 : 0;
    const cappedUsedLeave = Math.min(usedPaidLeave, totalPaidLeave);
    const remainingPaidLeave = totalPaidLeave - cappedUsedLeave;

    res.json({
      leaves,
      paidLeave: {
        total: totalPaidLeave,
        used: cappedUsedLeave,
        remaining: remainingPaidLeave,
      },
      optionalLeave: {
        total: 2,
        used: usedOptionalLeave,
        remaining: Math.max(2 - usedOptionalLeave, 0),
      },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Unable to fetch leave requests." });
  }
});

// View all pending leaves
router.get("/pending", async (req, res) => {
  try {
    const leaves = await Leave.find({ status: "pending" }).sort({
      appliedAt: -1,
    });
    res.json(leaves);
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch pending leaves." });
  }
});

// Approve leave
router.patch("/:id/approve", checkAccess("leave.approve"), async (req, res) => {
  try {
    const { hrComment } = req.body;

    // ==========================================
    // 1. FIND LEAVE
    // ==========================================

    const leave = await Leave.findById(req.params.id);

    if (!leave) {
      return res.status(404).json({
        success: false,
        error: "Leave not found",
      });
    }

    // ==========================================
    // 2. CHECK ALREADY APPROVED
    // ==========================================

    if (leave.status === "approved") {
      return res.status(400).json({
        success: false,
        error: "Leave already approved",
      });
    }

    // ==========================================
    // 3. APPROVER
    // ==========================================

    const approver = req.user;

    if (!approver || !approver._id) {
      return res.status(401).json({
        success: false,
        error: "Unauthorized",
      });
    }

    // ==========================================
    // 4. ADMIN / HR ADMIN
    // ==========================================

    const isAdmin =
      approver.role === "admin" ||
      approver.role === "hr_admin";

    // ==========================================
    // 5. FIND EMPLOYEE
    // ==========================================

    const employee = await User.findOne({
      empId: leave.employeeId,
    });

    if (!employee) {
      return res.status(404).json({
        success: false,
        error: "Employee not found",
      });
    }

    // ==========================================
    // 6. TL / REPORTING MANAGER CHECK
    // ==========================================

    if (!isAdmin) {
      // Employee's reporting manager
      const reportingManagerId =
        employee.reportingManager?.toString();

      // Current logged-in user's ID
      const approverId = approver._id.toString();

      // TL / Reporting Manager must match
      if (!reportingManagerId || reportingManagerId !== approverId) {
        return res.status(403).json({
          success: false,
          error:
            "You are not the assigned Reporting Manager of this employee",
        });
      }
    }

    // ==========================================
    // 7. APPROVER NAME
    // ==========================================

    const approveBy =
      approver.name ||
      approver.fullName ||
      approver.empName ||
      approver.empId ||
      "Unknown";

    // ==========================================
    // 8. APPROVE LEAVE
    // ==========================================

    leave.status = "approved";
    leave.approveBy = approveBy;
    leave.hrComment = hrComment || "";

    await leave.save();

    // ==========================================
    // 9. RESPONSE
    // ==========================================

    return res.status(200).json({
      success: true,
      message: "Leave approved successfully",
      data: leave,
    });

  } catch (error) {
    console.error("Approve Leave Error:", error);

    return res.status(500).json({
      success: false,
      error: "Failed to approve leave.",
    });
  }
});

router.patch(
  "/:id/approve-manager-leave",
  checkAccess("leave.approve"),
  async (req, res) => {
    try {
      const { hrComment } = req.body;

      // ==========================================
      // 1. FIND LEAVE
      // ==========================================

      const leave = await Leave.findById(req.params.id);

      if (!leave) {
        return res.status(404).json({
          success: false,
          error: "Leave not found",
        });
      }

      // ==========================================
      // 2. CHECK STATUS
      // ==========================================

      if (leave.status !== "pending") {
        return res.status(400).json({
          success: false,
          error: `Leave is already ${leave.status}`,
        });
      }

      // ==========================================
      // 3. APPROVER
      // ==========================================

      const approver = req.user;

      if (!approver?._id) {
        return res.status(401).json({
          success: false,
          error: "Unauthorized",
        });
      }

      // ==========================================
      // 4. FIND LEAVE APPLICANT
      // ==========================================

      const employee = await User.findOne({
        empId: leave.employeeId,
      });

      if (!employee) {
        return res.status(404).json({
          success: false,
          error: "Employee not found",
        });
      }

      // ==========================================
      // 5. CHECK APPLICANT ROLE
      // ==========================================

      const allowedApplicantRoles = [
        "manager",
      ];

      if (!allowedApplicantRoles.includes(employee.role)) {
        return res.status(400).json({
          success: false,
          error: "This API is only for Manager/TL leave approval",
        });
      }

      // ==========================================
      // 6. CHECK APPROVER
      // ==========================================

      const isAdmin =
        approver.role === "admin" ||
        approver.role === "hr_admin";

      const isReportingManager =
        employee.reportingManager &&
        employee.reportingManager.toString() ===
          approver._id.toString();

      if (!isAdmin && !isReportingManager) {
        return res.status(403).json({
          success: false,
          error:
            "Only the Reporting Manager, Admin or HR Admin can approve this leave",
        });
      }

      // ==========================================
      // 7. APPROVER NAME
      // ==========================================

      const approveBy =
        approver.name ||
        approver.fullName ||
        approver.empName ||
        approver.empId ||
        "Unknown";

      // ==========================================
      // 8. APPROVE LEAVE
      // ==========================================

      leave.status = "approved";
      leave.approveBy = approveBy;
      leave.hrComment = hrComment || "";

      await leave.save();

      // ==========================================
      // 9. RESPONSE
      // ==========================================

      return res.status(200).json({
        success: true,
        message: "Manager/TL leave approved successfully",
        data: leave,
      });

    } catch (error) {
      console.error("Manager Leave Approval Error:", error);

      return res.status(500).json({
        success: false,
        error: "Failed to approve manager/TL leave.",
      });
    }
  }
);
// Reject leave
router.patch(
  "/:id/reject",
  checkAccess("leave.approve"),
  async (req, res) => {
    try {
      const { hrComment } = req.body || {};

      // ==========================================
      // 1. FIND LEAVE
      // ==========================================

      const leave = await Leave.findById(req.params.id);

      if (!leave) {
        return res.status(404).json({
          success: false,
          error: "Leave not found",
        });
      }

      // ==========================================
      // 2. CHECK STATUS
      // ==========================================

      if (leave.status !== "pending") {
        return res.status(400).json({
          success: false,
          error: `Leave is already ${leave.status}`,
        });
      }

      // ==========================================
      // 3. APPROVER
      // ==========================================

      const approver = req.user;

      if (!approver?._id) {
        return res.status(401).json({
          success: false,
          error: "Unauthorized",
        });
      }

      // ==========================================
      // 4. ADMIN / HR ADMIN
      // ==========================================

      const isAdmin =
        approver.role === "admin" ||
        approver.role === "hr_admin";

      // ==========================================
      // 5. FIND EMPLOYEE
      // ==========================================

      const employee = await User.findOne({
        empId: leave.employeeId,
      });

      if (!employee) {
        return res.status(404).json({
          success: false,
          error: "Employee not found",
        });
      }

      // ==========================================
      // 6. REPORTING MANAGER CHECK
      // ==========================================

      if (!isAdmin) {
        const reportingManagerId =
          employee.reportingManager?.toString();

        const approverId =
          approver._id.toString();

        if (
          !reportingManagerId ||
          reportingManagerId !== approverId
        ) {
          return res.status(403).json({
            success: false,
            error:
              "You are not the assigned Reporting Manager of this employee",
          });
        }
      }

      // ==========================================
      // 7. APPROVER NAME
      // ==========================================

      const approveBy =
        approver.name ||
        approver.fullName ||
        approver.empName ||
        approver.empId ||
        "Unknown";

      // ==========================================
      // 8. REJECT LEAVE
      // ==========================================

      leave.status = "rejected";
      leave.approveBy = approveBy;
      leave.hrComment = hrComment || "";

      await leave.save();

      // ==========================================
      // 9. RESPONSE
      // ==========================================

      return res.status(200).json({
        success: true,
        message: "Leave rejected successfully",
        data: leave,
      });

    } catch (error) {
      console.error("Reject Leave Error:", error);

      return res.status(500).json({
        success: false,
        error: "Failed to reject leave.",
      });
    }
  }
);

router.patch(
  "/:id/reject-manager-leave",
  checkAccess("leave.approve"),
  async (req, res) => {
    try {
      const { hrComment } = req.body || {};

      // ==========================================
      // 1. FIND LEAVE
      // ==========================================

      const leave = await Leave.findById(req.params.id);

      if (!leave) {
        return res.status(404).json({
          success: false,
          error: "Leave not found",
        });
      }

      // ==========================================
      // 2. CHECK STATUS
      // ==========================================

      if (leave.status !== "pending") {
        return res.status(400).json({
          success: false,
          error: `Leave is already ${leave.status}`,
        });
      }

      // ==========================================
      // 3. APPROVER
      // ==========================================

      const approver = req.user;

      if (!approver?._id) {
        return res.status(401).json({
          success: false,
          error: "Unauthorized",
        });
      }

      // ==========================================
      // 4. FIND LEAVE APPLICANT
      // ==========================================

      const employee = await User.findOne({
        empId: leave.employeeId,
      });

      if (!employee) {
        return res.status(404).json({
          success: false,
          error: "Employee not found",
        });
      }

      // ==========================================
      // 5. CHECK APPLICANT ROLE
      // ==========================================

      const allowedApplicantRoles = [
        "manager",
      ];

      if (!allowedApplicantRoles.includes(employee.role)) {
        return res.status(400).json({
          success: false,
          error:
            "This API is only for Manager/TL leave rejection",
        });
      }

      // ==========================================
      // 6. CHECK APPROVER
      // ==========================================

      const isAdmin =
        approver.role === "admin" ||
        approver.role === "hr_admin";

      const isReportingManager =
        employee.reportingManager &&
        employee.reportingManager.toString() ===
          approver._id.toString();

      if (!isAdmin && !isReportingManager) {
        return res.status(403).json({
          success: false,
          error:
            "Only the Reporting Manager, Admin or HR Admin can reject this leave",
        });
      }

      // ==========================================
      // 7. APPROVER NAME
      // ==========================================

      const approveBy =
        approver.name ||
        approver.fullName ||
        approver.empName ||
        approver.empId ||
        "Unknown";

      // ==========================================
      // 8. REJECT LEAVE
      // ==========================================

      leave.status = "rejected";
      leave.approveBy = approveBy;
      leave.hrComment = hrComment || "";

      await leave.save();

      // ==========================================
      // 9. RESPONSE
      // ==========================================

      return res.status(200).json({
        success: true,
        message: "Manager/TL leave rejected successfully",
        data: leave,
      });

    } catch (error) {
      console.error(
        "Manager Leave Rejection Error:",
        error
      );

      return res.status(500).json({
        success: false,
        error: "Failed to reject manager/TL leave.",
      });
    }
  }
);

router.get("/all", async (req, res) => {
  try {
    const leaves = await Leave.find().sort({ appliedAt: -1 });
    res.json(leaves);
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch all leave records." });
  }
});

router.get("/check/:employeeId", async (req, res) => {
  try {
    const { date } = req.query;

    const isOnLeave = await Leave.findOne({
      employeeId: req.params.employeeId,
      status: "approved",
      startDate: { $lte: date },
      endDate: { $gte: date },
    });

    res.json({ onLeave: !!isOnLeave });
  } catch (error) {
    res.status(500).json({ error: "Failed to check leave status." });
  }
});

router.patch("/:id/remark", async (req, res) => {
  try {
    const { id } = req.params;
    const { hrComment } = req.body;

    if (!hrComment || hrComment.trim() === "") {
      return res.status(400).json({ error: "Remark is required" });
    }

    const leave = await Leave.findByIdAndUpdate(
      id,
      { hrComment: hrComment.trim() },
      { new: true },
    );

    if (!leave) {
      return res.status(404).json({ error: "Leave not found" });
    }

    res.json({ message: "Remark updated", leave });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Failed to update remark." });
  }
});

module.exports = router;
