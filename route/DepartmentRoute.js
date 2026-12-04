const express = require("express");
const router = express.Router();

const Department = require("../model/Department");
const { protect } = require("../middleware/auth");

router.post("/create", protect, async (req, res) => {
    console.log("REQ USER =>", req.user);
  try {

    // 🔥 ROLE CHECK
    if (!["admin", "hr_admin"].includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: "Only Admin and HR Admin can create departments",
      });
    }

    const { name, type, email } = req.body;

    if (!name) {
      return res.status(400).json({
        success: false,
        message: "Department name is required",
      });
    }

    // 🔥 FINANCE EMAIL VALIDATION
    if (type === "FINANCE" && !email) {
      return res.status(400).json({
        success: false,
        message: "Finance department email is required",
      });
    }

    const existingDepartment = await Department.findOne({
      companyId: req.user.companyId,
      name: name.trim(),
    });

    if (existingDepartment) {
      return res.status(400).json({
        success: false,
        message: "Department already exists",
      });
    }

    const department = await Department.create({
      companyId: req.user.companyId,
      name: name.trim(),
      type: type || "GENERAL",
      email,
      createdBy: req.user._id,
    });

    res.status(201).json({
      success: true,
      message: "Department created successfully",
      department,
    });

  } catch (error) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});



router.get("/all", protect, async (req, res) => {
  try {
    const departments = await Department.find({
      companyId: req.user.companyId,
      isActive: true,
    }).sort({ name: 1 });

    res.json({
      success: true,
      count: departments.length,
      departments,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});




router.get("/:id", protect, async (req, res) => {
  try {
    const department = await Department.findOne({
      _id: req.params.id,
      companyId: req.user.companyId,
    });

    if (!department) {
      return res.status(404).json({
        success: false,
        message: "Department not found",
      });
    }

    res.json({
      success: true,
      department,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});


router.delete("/:id", protect, async (req, res) => {
  try {
    const department = await Department.findOneAndUpdate(
      {
        _id: req.params.id,
        companyId: req.user.companyId,
      },
      {
        isActive: false,
      },
      {
        new: true,
      }
    );

    if (!department) {
      return res.status(404).json({
        success: false,
        message: "Department not found",
      });
    }

    res.json({
      success: true,
      message: "Department deleted successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

module.exports = router;