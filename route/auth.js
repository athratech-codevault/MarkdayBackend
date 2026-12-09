const {saveEmployee} = require("../services/employeeCapacity");
const express = require('express');
const 
router = express.Router();
const User = require('../model/user');
const bcrypt = require('bcrypt');
const jwt = require("jsonwebtoken");
const Company = require("../model/Company");
const safeUser = u => { const obj = u.toObject(); delete obj.password; return obj; };
const companyAllowed = u => Company.exists({_id:u.companyId,status:"active",isDeleted:{$ne:true}});
const Department = require("../model/Department");

const { protect, authorize } = require("../middleware/auth");
const checkEmployeeLimit = require("../middleware/checkLimit"); 
const {  loginLimiter, registerLimiter}= require('../middleware/rateLimiter')

router.post(
  "/admin/create-user",registerLimiter,
  protect,
  authorize("admin", "hr_admin"),
  require("../middleware/attachSubscription"),
  checkEmployeeLimit,
  async (req, res) => {
    try {
      const {
        name,
        email,
        password,
        phone,
        hireDate,
        role,
        departmentId,
      } = req.body;

      if (
        !name ||
        !email ||
        !password ||
        !phone ||
        !hireDate ||
        !role ||
        !departmentId
      ) {
        return res.status(400).json({
          error: "All fields required",
        });
      }

      const allowedRoles = [
        "employee",
        "manager",
        "hr_admin",
        "admin",
      ];

      if (!allowedRoles.includes(role) || (req.role !== "admin" && ["admin", "hr_admin"].includes(role))) {
        return res.status(400).json({
          error: "Invalid role",
        });
      }

      // Validate Department
      const department = await Department.findOne({
        _id: departmentId,
        companyId: req.user.companyId,
        isActive: true,
      });

      if (!department) {
        return res.status(404).json({
          error: "Department not found",
        });
      }

      const existingUser = await User.findOne({
        email: email.trim().toLowerCase(),
        companyId: req.user.companyId,
      });

      if (existingUser) {
        return res.status(409).json({
          error: "User already exists",
        });
      }

      const empId =
        name.substring(0, 3).toUpperCase() +
        Math.floor(100 + Math.random() * 900);

      if (typeof password !== "string" || password.length < 8 || Buffer.byteLength(password) > 72) return res.status(400).json({error:"Invalid password length"});
      const hashedPassword = await bcrypt.hash(password, 12);

      const newUser = new User({
        companyId: req.user.companyId,
        empId,
        name: name.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
        hireDate: new Date(hireDate),
        password: hashedPassword,
        role,
        department: departmentId,
      });

      await saveEmployee(newUser);

      res.status(201).json({
        success: true,
        message: `${role} created successfully`,
        empId,
        user: safeUser(newUser),
      });

    } catch (err) {
      if (err.status === 403) return res.status(403).json({success:false,code:err.code,message:err.message});
      console.error("Create User Error:", err);

      res.status(500).json({
        success: false,
        error: "Error creating user",
      });
    }
  }
);



/* =====================================================
   📝 REGISTER (PUBLIC EMPLOYEE ENTRY)
===================================================== */

router.post("/register-form",registerLimiter, protect, authorize("admin", "hr_admin"), require("../middleware/attachSubscription"), checkEmployeeLimit, async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      phone,
      photo,
      gender,
      hireDate,
      companyId,
      departmentId,
    } = req.body;

    if (
      !name ||
      !email ||
      !password ||
      !phone ||
      !hireDate ||
      !companyId ||
      !departmentId
    ) {
      return res.status(400).json({
        error: "Please fill all required fields",
      });
    }

    if (String(companyId) !== String(req.companyId)) return res.sendStatus(403);
    // Validate Department
    const department = await Department.findOne({
      _id: departmentId,
      companyId,
      isActive: true,
    });

    if (!department) {
      return res.status(404).json({
        error: "Department not found",
      });
    }

    const existingUser = await User.findOne({
      $or: [
        {
          email: email.trim().toLowerCase(),
          companyId,
        },
        {
          phone: phone.trim(),
          companyId,
        },
      ],
    });

    if (existingUser) {
      return res.status(409).json({
        error: "User already exists in this company",
      });
    }

    const empId =
      name.substring(0, 3).toUpperCase() +
      Math.floor(100 + Math.random() * 900);

    if (typeof password !== "string" || password.length < 8 || Buffer.byteLength(password) > 72) return res.status(400).json({error:"Invalid password length"});
      const hashedPassword = await bcrypt.hash(password, 12);

    const newUser = new User({
      companyId,
      empId,
      name: name.trim(),
      email: email.trim().toLowerCase(),
      phone: phone.trim(),
      photo,
      gender,
      hireDate: new Date(hireDate),
      password: hashedPassword,
      department: departmentId,
    });

    await saveEmployee(newUser);

    res.status(201).json({
      success: true,
      message: "Registered successfully",
      empId,
      user: safeUser(newUser),
    });

  } catch (err) {
    if (err.status === 403) return res.status(403).json({success:false,code:err.code,message:err.message});
    console.error("Register error:", err);

    res.status(500).json({
      success: false,
      error: "Server error during registration",
    });
  }
});



/* =====================================================
   🔐 LOGIN (JWT READY)
===================================================== */

router.post('/login',loginLimiter, async (req, res) => {
  try {

    const { empId, email, password } = req.body;

    if ((!empId && !email) || typeof password !== "string" || Buffer.byteLength(password) > 72) {
      return res.status(400).json({
        error: 'Please provide employee ID and password'
      });
    }

    const matches = await User.find(empId && typeof empId === "string" ? {empId} : {email: typeof email === "string" ? email.trim().toLowerCase() : ""}).limit(2);
    const user = matches.length === 1 ? matches[0] : null;

    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const isMatch = await bcrypt.compare(password, user.password);

    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

 if (!(await companyAllowed(user))) return res.status(403).json({success:false,message:"Company unavailable"});
 const accessToken = jwt.sign(
  {
    id: user._id
  },
  process.env.JWT_SECRET,
  {
    expiresIn: "15m"
  }
);

const refreshToken = jwt.sign(
  {
    id: user._id
  },
  process.env.JWT_REFRESH_SECRET,
  {
    expiresIn: "7d"
  }
);

res.json({
  success: true,
  message: "Login successful",

  accessToken,
  refreshToken,

  user: {
    id: user._id,
    name: user.name,
    empId: user.empId,
    role: user.role,
    companyId: user.companyId,
    fcmToken: user.fcmToken
  }
});

  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Server error during login' });
  }
});

router.post('/save-fcm-token', protect, async (req, res) => {
  try {

    const { fcmToken } = req.body;

    if (!fcmToken) {
      return res.status(400).json({
        success: false,
        error: "FCM token is required"
      });
    }

    const user = await User.findByIdAndUpdate(
      req.user.id,
      {
        fcmToken
      },
      {
        new: true
      }
    );

    if (!user) {
      return res.status(404).json({
        success: false,
        error: "User not found"
      });
    }

    res.json({
      success: true,
      message: "FCM token saved successfully"
    });

  } catch (err) {
    console.error("Save FCM Token Error:", err);

    res.status(500).json({
      success: false,
      error: err.message
    });
  }
});

router.post("/refresh", loginLimiter, async (req, res) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(401).json({
        success: false,
        message: "Refresh token missing"
      });
    }

    const decoded = jwt.verify(
      refreshToken,
      process.env.JWT_REFRESH_SECRET
    );

    const user = await User.findById(decoded.id).select("-password");

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "User not found"
      });
    }

    if (!(await companyAllowed(user))) return res.sendStatus(403);
    const accessToken = jwt.sign(
      {
        id: user._id
      },
      process.env.JWT_SECRET,
      {
        expiresIn: "15m"
      }
    );

    res.json({
      success: true,
      accessToken
    });

  } catch (err) {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired refresh token"
    });
  }
});

router.use("/hr-invitations", require("./hrInvitations"));
module.exports = router;