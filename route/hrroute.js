const mongoose = require("mongoose");

const express = require("express");
const router = express.Router();

const HiringRequest = require("../model/HiringRequest");
const User=require('../model/user')
const Department = require("../model/Department");
const sendMail = require("../util/sendMail");
const { protect } = require("../middleware/auth");
const PERMISSIONS = require("../util/permissions");


//recustive form bhrne k liye 
router.post("/create-vacency", protect, async (req, res) => {
  try {
    const role = req.user.role.toUpperCase();

    if (!["ADMIN", "TL"].includes(role)) {
      return res.status(403).json({
        success: false,
        message: "Only Admin and TL can create hiring requests",
      });
    }

    const {
      department,
      jobTitle,
      vacancies,
      employmentType,
      experience,
      requiredQualification,
      skills,
      reasonForHiring,
      jobDescription,
      justificationType,
      previousEmployeeName,
      lastWorkingDay,
      budgetFrom,
      budgetTo,
      priority,
    } = req.body;

    const request = await HiringRequest.create({
      companyId: req.user.companyId,

      requestedBy: req.user._id,
      requestedByRole: role,

      departmentHeadName: req.user.name,
      departmentHeadDesignation: req.user.designation,
      departmentHeadDepartment: req.user.department,

      department,
      jobTitle,
      vacancies,
      employmentType,
      experience,
      requiredQualification,
      skills,
      reasonForHiring,
      jobDescription,
      justificationType,
      previousEmployeeName,
      lastWorkingDay,
      budgetFrom,
      budgetTo,
      priority,

      status: "PENDING",
    });

    const financeDepartment = await Department.findOne({
      companyId: req.user.companyId,
      type: "FINANCE",
      isActive: true,
    });

    if (financeDepartment?.email) {
      try {
        await sendMail({
          to: financeDepartment.email,
          subject: `New Hiring Request - ${request.jobTitle}`,
          html: `
          <div style="font-family:Arial">

          <h2>New Hiring Request</h2>

          <table border="1" cellpadding="8" cellspacing="0" style="border-collapse:collapse">

          <tr>
          <td><b>Requested By</b></td>
          <td>${req.user.name}</td>
          </tr>

          <tr>
          <td><b>Role</b></td>
          <td>${role}</td>
          </tr>

          <tr>
          <td><b>Department</b></td>
          <td>${department}</td>
          </tr>

          <tr>
          <td><b>Position</b></td>
          <td>${jobTitle}</td>
          </tr>

          <tr>
          <td><b>Required Count</b></td>
          <td>${vacancies}</td>
          </tr>

          <tr>
          <td><b>Employment Type</b></td>
          <td>${employmentType}</td>
          </tr>

          <tr>
          <td><b>Experience</b></td>
          <td>${experience || "-"}</td>
          </tr>

          <tr>
          <td><b>Qualification</b></td>
          <td>${requiredQualification || "-"}</td>
          </tr>

          <tr>
          <td><b>Skills</b></td>
          <td>${skills?.join(", ") || "-"}</td>
          </tr>

          <tr>
          <td><b>Reason For Hiring</b></td>
          <td>${reasonForHiring || "-"}</td>
          </tr>

          <tr>
          <td><b>Request Type</b></td>
          <td>${justificationType}</td>
          </tr>

          <tr>
          <td><b>Budget</b></td>
          <td>${budgetFrom || "-"} - ${budgetTo || "-"}</td>
          </tr>

          <tr>
          <td><b>Priority</b></td>
          <td>${priority}</td>
          </tr>

          <tr>
          <td><b>Status</b></td>
          <td>${request.status}</td>
          </tr>

          </table>

          <br>

          <h3>Job Description</h3>

          <p>${jobDescription || "-"}</p>

          </div>
          `,
        });
      } catch (err) {
        console.log(err);
      }
    }

    res.status(201).json({
      success: true,
      message: "Hiring request created successfully",
      request,
    });
  } catch (error) {
    console.log(error);

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

//saari request ko dekhne k liye hr s
router.get("/hr/all-request-requ", protect, async (req, res) => {
  try {
    // Only HR can access
    if (req.user.role.toUpperCase() !== "HR") {
      return res.status(403).json({
        success: false,
        message: "Only HR can access this API",
      });
    }

    const requests = await HiringRequest.find({
      companyId: req.user.companyId,
    })
      .populate(
        "requestedBy",
        "name employeeId designation department"
      )
      .sort({ createdAt: -1 });

    res.status(200).json({
      success: true,
      totalRequests: requests.length,
      requests,
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});


// kisi bhi request ko in details dekhne k liye 

router.get("/hr/request/:id", protect, async (req, res) => {
  try {
    if (req.user.role.toUpperCase() !== "HR") {
      return res.status(403).json({
        success: false,
        message: "Only HR can access this API",
      });
    }

    const request = await HiringRequest.findOne({
      _id: req.params.id,
      companyId: req.user.companyId,
    })
      .populate(
        "requestedBy",
        "name employeeId designation department profilePhoto"
      )
      .populate(
        "financeApprovedBy",
        "name employeeId designation"
      )
      .populate(
        "finalApprovedBy",
        "name employeeId designation"
      );

    if (!request) {
      return res.status(404).json({
        success: false,
        message: "Hiring request not found",
      });
    }

    res.status(200).json({
      success: true,
      request,
    });
  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});



router.put("/hr/send-to-finance/:id", protect, async (req, res) => {
  try {
    if (req.user.role.toUpperCase() !== "HR") {
      return res.status(403).json({
        success: false,
        message: "Only HR can perform this action",
      });
    }

    const request = await HiringRequest.findOne({
      _id: req.params.id,
      companyId: req.user.companyId,
    });

    if (!request) {
      return res.status(404).json({
        success: false,
        message: "Hiring request not found",
      });
    }

    request.status = "FINANCE_REVIEW";
    request.sentToFinanceBy = req.user._id;
    request.sentToFinanceAt = new Date();

    await request.save();

    res.json({
      success: true,
      message: "Request sent to Finance successfully",
      request,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});

router.put("/finance/approve/:id", protect, async (req, res) => {
  try {
    if (req.user.role.toUpperCase() !== "FINANCE") {
      return res.status(403).json({
        success: false,
        message: "Only Finance can approve",
      });
    }

    const request = await HiringRequest.findOne({
      _id: req.params.id,
      companyId: req.user.companyId,
    });

    if (!request) {
      return res.status(404).json({
        success: false,
        message: "Hiring request not found",
      });
    }

    request.status = "FINANCE_APPROVED";
    request.financeApprovedBy = req.user._id;
    request.financeApprovedAt = new Date();

    await request.save();

    res.json({
      success: true,
      message: "Budget approved successfully",
      request,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});

router.put("/finance/reject/:id", protect, async (req, res) => {
  try {
    if (req.user.role.toUpperCase() !== "FINANCE") {
      return res.status(403).json({
        success: false,
        message: "Only Finance can reject",
      });
    }

    const request = await HiringRequest.findOne({
      _id: req.params.id,
      companyId: req.user.companyId,
    });

    if (!request) {
      return res.status(404).json({
        success: false,
        message: "Hiring request not found",
      });
    }

    request.status = "FINANCE_REJECTED";
    request.financeRejectedBy = req.user._id;
    request.financeRejectedAt = new Date();
    request.financeRemark = req.body.remark || "";

    await request.save();

    res.json({
      success: true,
      message: "Budget rejected successfully",
      request,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});

router.get("/permissions/:role", (req, res) => {
  try {
    const role = req.params.role.toUpperCase();

    return res.status(200).json({
      success: true,

      role,

      availablePermissions: PERMISSIONS[role] || [],
    });
  } catch (err) {
    return res.status(500).json({
      success: false,

      message: err.message,
    });
  }
});

// ======================================

// 2. ASSIGN PERMISSIONS TO USER

// ======================================

router.put(
  "/users/:employeeCode/permissions",

  async (req, res) => {
    try {
      const { employeeCode } = req.params;

      const { permissions } = req.body;

      if (!Array.isArray(permissions)) {
        return res.status(400).json({
          success: false,

          message: "permissions must be an array",
        });
      }

      const user = await User.findOne({
        employeeCode,
      });

      if (!user) {
        return res.status(404).json({
          success: false,

          message: "User not found",
        });
      }

      const role = user.role.toUpperCase();

      const allowedPermissions = PERMISSIONS[role] || [];

      const invalidPermissions = permissions.filter(
        (item) =>
          !allowedPermissions.includes(item) &&
          !allowedPermissions.includes("*"),
      );

      if (invalidPermissions.length > 0) {
        return res.status(400).json({
          success: false,

          message: "Some permissions are not allowed for this role",

          invalidPermissions,
        });
      }

      user.permissions = permissions;

      await user.save();

      return res.status(200).json({
        success: true,

        message: "Permissions assigned successfully",

        employeeCode: user.employeeCode,

        role: user.role,

        permissions: user.permissions,
      });
    } catch (err) {
      return res.status(500).json({
        success: false,

        message: err.message,
      });
    }
  },
);

// ======================================

// 3. GET ASSIGNED PERMISSIONS OF USER

// ======================================

router.get("/users/:employeeCode/permissions", async (req, res) => {
  try {
    const { employeeCode } = req.params;

    let user = null;

    // 1. Search by employeeCode
    user = await User.findOne({
      employeeCode: employeeCode,
    }).select(
      "employeeCode name role permissions"
    );

    // 2. If not found and param is a valid ObjectId, search by _id
    if (!user && mongoose.Types.ObjectId.isValid(employeeCode)) {
      user = await User.findById(employeeCode).select(
        "employeeCode name role permissions"
      );
    }

    // 3. User not found
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // 4. Success
    return res.status(200).json({
      success: true,
      employeeCode: user.employeeCode,
      name: user.name,
      role: user.role,
      permissions: user.permissions || [],
    });
  } catch (err) {
    console.error(err);

    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});

module.exports = router;
