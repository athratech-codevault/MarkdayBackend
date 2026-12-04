const bcrypt = require("bcrypt");
const express = require("express");
const router = express.Router();

const Company = require("../model/Company");
const Subscription = require("../model/Subscription");
const Plan = require("../model/PlanCollection");
const User = require("../model/user");
const { protect } = require("../middleware/auth");
const attachSubscription = require("../middleware/attachSubscription");
const checkAccess = require("../middleware/checkAccess");
const SystemSetting = require("../model/SystemSetting");
const Invoice = require("../model/Invoice");
const Department = require("../model/Department");
const upload = require("../middleware/upload");
const idempotency= require("../middleware/idempotency")
const {  loginLimiter,
  registerLimiter}=require("../middleware/rateLimiter")
/* =====================================================
   🏢 CREATE COMPANY (AUTO FREE PLAN)
===================================================== */
router.post("/company/create", async (req, res) => {
  try {
    const { companyName, email, phone } = req.body;

    if (!companyName) {
      return res.status(400).json({
        success: false,
        message: "Company name is required",
      });
    }

    const companyCode =
      companyName.substring(0, 3).toUpperCase() +
      Math.floor(100 + Math.random() * 900);

    const company = await Company.create({
      companyCode,
      companyName,
      email,
      phone,
      status: "active",

      // ✅ FIX: clearly mark free subscription
      subscriptionStatus: "active",
      planType: "FREE"
    });

    const freePlan = await Plan.findOne({ name: "Free" });

    if (!freePlan) {
      return res.status(500).json({
        success: false,
        message: "Free plan not found",
      });
    }

    const hrDepartment = await Department.create({
      companyId: company._id,
      name: "Human Resources",
      type: "HR",
      email: email || "",
    });

    await SystemSetting.create({
      companyId: company._id,
    });

    const startDate = new Date();
    const endDate = new Date();
    endDate.setDate(endDate.getDate() + 15);

    const subscription = await Subscription.create({
      companyId: company._id,
      planId: freePlan._id,
      billingCycle: "monthly",
      amount: 0,
      startDate,
      endDate,

      // ✅ FIX: keep free clean
      status: "active",
      paymentStatus: "paid",
      source: "FREE_SIGNUP"
    });

    const hashedPassword = await bcrypt.hash("123456", 10);

    const hrAdmin = await User.create({
      companyId: company._id,
      empId: "HR" + Math.floor(1000 + Math.random() * 9000),
      name: `${companyName} HR Admin`,
      email: email || `${companyCode.toLowerCase()}@hradmin.com`,
      phone: phone || ("9" + Math.floor(100000000 + Math.random() * 900000000)),
      password: hashedPassword,
      role: "hr_admin",
      department: hrDepartment._id,
      hireDate: new Date(),
      gender: "",
      dob: "",
      shift: "General",
    });

    company.ownerId = hrAdmin._id;
    await company.save();

    return res.status(201).json({
      success: true,
      message: "Company created with FREE plan successfully",
      company,
      subscription,
      department: {
        id: hrDepartment._id,
        name: hrDepartment.name,
        type: hrDepartment.type,
      },
      hrAdmin: {
        id: hrAdmin._id,
        empId: hrAdmin.empId,
        email: hrAdmin.email,
        password: "123456",
      },
    });

  } catch (err) {
    console.error("Company Create Error:", err);

    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});





/* =====================================================
   💳 UPGRADE / SUBSCRIPTION CREATE
===================================================== */


router.post("/subscription/create",protect,idempotency, async (req, res) => {
  try {
    const {
      companyId,
      planId,
      billingCycle = "monthly",
      paymentStatus,
    } = req.body;

    if (!companyId || !planId) {
      return res.status(400).json({
        success: false,
        message: "companyId and planId are required",
      });
    }

    const company = await Company.findById(companyId);
    const plan = await Plan.findById(planId);

    if (!company || !plan) {
      return res.status(404).json({
        success: false,
        message: "Company or Plan not found",
      });
    }

    // Development => auto paid
    // Production => webhook should call with paymentStatus="paid"
    const finalPaymentStatus =
      process.env.NODE_ENV === "development"
        ? "paid"
        : paymentStatus || "pending";

    const amount =
      billingCycle === "yearly"
        ? plan.yearlyPrice
        : plan.monthlyPrice;

    const startDate = new Date();
    const endDate = new Date(startDate);

    if (billingCycle === "yearly") {
      endDate.setFullYear(endDate.getFullYear() + 1);
    } else {
      endDate.setMonth(endDate.getMonth() + 1);
    }

    // Expire previous active subscription ONLY after successful payment
    if (finalPaymentStatus === "paid") {
      await Subscription.updateMany(
        {
          companyId,
          status: "active",
        },
        {
          $set: {
            status: "expired",
            paymentStatus: "paid",
          },
        }
      );
    }

    const subscription = await Subscription.create({
      companyId,
      planId,
      billingCycle,
      amount,
      startDate,
      endDate,
      nextBillingDate: endDate,
      status:
        finalPaymentStatus === "paid"
          ? "active"
          : "pending",
      paymentStatus: finalPaymentStatus,
      source: "SIGNUP",
    });

    let invoice = null;

    // Invoice only after successful payment
    if (finalPaymentStatus === "paid") {
      invoice = await Invoice.create({
        companyId,
        subscriptionId: subscription._id,
        invoiceNumber: `INV-${Date.now()}`,
        planName: plan.name,
        billingCycle,
        amount,
        totalAmount: amount,
        paymentStatus: "paid",
        invoiceDate: new Date(),
        dueDate: endDate,
      });

      await Company.findByIdAndUpdate(companyId, {
        subscriptionStatus: "active",
        subscriptionStart: startDate,
        subscriptionEnd: endDate,
        planType: plan.name,
      });
    } else {
      await Company.findByIdAndUpdate(companyId, {
        subscriptionStatus: "pending",
      });
    }

    const admins = await User.find({
      companyId,
      role: "ADMIN",
    });

    for (const admin of admins) {
      await createNotification({
        title:
          finalPaymentStatus === "paid"
            ? "Subscription Activated 🎉"
            : "Payment Pending ⏳",

        message:
          finalPaymentStatus === "paid"
            ? `${plan.name} plan activated successfully.`
            : `${plan.name} plan is waiting for payment.`,

        type:
          finalPaymentStatus === "paid"
            ? "SUCCESS"
            : "INFO",

        userId: admin._id,
      });
    }

    return res.status(201).json({
      success: true,
      subscription,
      invoiceId: invoice ? invoice._id : null,
      paymentStatus: finalPaymentStatus,
    });
  } catch (err) {
    console.error(err);

    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});
// use this api as 
router.post("/auth/register", registerLimiter,upload.single("logo"), async (req, res) => {
  try {
    const {
      companyName,
      email,
      phone,
      website,
      billingAddress,
      password,
      planId
    } = req.body;

    // 🔥 logo from Cloudinary
    const logoUrl = req.file ? req.file.path : "";

    // 1. Validation
    if (!companyName || !planId) {
      return res.status(400).json({
        success: false,
        message: "Company name and plan are required",
      });
    }

    // 2. Find Plan
    const plan = await Plan.findById(planId);
    if (!plan) {
      return res.status(404).json({
        success: false,
        message: "Plan not found",
      });
    }

    // 3. Company Code
    const companyCode =
      companyName.substring(0, 3).toUpperCase() +
      Math.floor(100 + Math.random() * 900);

    // 4. Create Company (CLOUDINARY LOGO USED HERE)
    const company = await Company.create({
      companyCode,
      companyName,
      email,
      phone,
      website,

      logo: logoUrl, // ✅ CLOUDINARY URL

      billingAddress: {
        country: billingAddress?.country || "",
        state: billingAddress?.state || "",
        city: billingAddress?.city || "",
        postalCode: billingAddress?.postalCode || "",
      },

      status: "active",
      subscriptionStatus: "pending",
      planType: plan.name,
    });

    // 5. HR Department
    const hrDepartment = await Department.create({
      companyId: company._id,
      name: "Human Resources",
      type: "HR",
      email: email || "",
    });

    // 6. System Settings
    await SystemSetting.create({
      companyId: company._id,
    });

    // 7. Subscription (PENDING)
    const startDate = new Date();

    const subscription = await Subscription.create({
      companyId: company._id,
      planId: plan._id,
      billingCycle: "monthly",
      amount: plan.monthlyPrice || 0,
      startDate,
      status: "pending",
      paymentStatus: "pending",
      source: "SIGNUP"
    });

    // 8. HR Admin Create
    const hashedPassword = await bcrypt.hash(password || "123456", 10);

    const hrAdmin = await User.create({
      companyId: company._id,
      empId: "HR" + Math.floor(1000 + Math.random() * 9000),
      name: `${companyName} HR Admin`,
      email: email || `${companyCode.toLowerCase()}@hradmin.com`,
      phone:
        phone ||
        ("9" + Math.floor(100000000 + Math.random() * 900000000)),
      password: hashedPassword,
      role: "hr_admin",
      department: hrDepartment._id,
      hireDate: new Date(),
    });

    // 9. Set Owner
    company.ownerId = hrAdmin._id;
    await company.save();

    // 10. RESPONSE
    return res.status(201).json({
      success: true,
      message: "Company registered successfully with selected plan",
      company,
      subscription,
      hrAdmin,
      plan
    });

  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});


router.post("/invoice/check-overdue", async (req, res) => {
  try {
    const invoices = await Invoice.find({
      paymentStatus: "pending",
    });

    for (const invoice of invoices) {
      if (!invoice.dueDate) continue;

      const today = new Date();
      const due = new Date(invoice.dueDate);

      const lateDays = Math.floor(
        (today - due) / (1000 * 60 * 60 * 24)
      );

      if (lateDays > 0) {
        invoice.paymentStatus = "overdue";
        invoice.lateFee = lateDays * 20;
        invoice.totalAmount =
          invoice.amount + invoice.lateFee;

        await invoice.save();
      }
    }

    return res.json({
      success: true,
      message: "Overdue updated",
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});

/* =====================================================
   🏢 GET COMPANY DETAILS
===================================================== */
router.get("/company/:id", protect, async (req, res) => {
  try {
    const company = await Company.findById(req.params.id);

    if (!company) {
      return res.status(404).json({
        success: false,
        message: "Company not found",
      });
    }

    const subscription = await Subscription.findOne({
      companyId: company._id,
    }).populate("planId");

    return res.json({
      success: true,
      company,
      subscription,
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});

router.get("/plans", async (req, res) => {
  try {
    const plans = await Plan.find();

    res.json({
      success: true,
      plans
    });
  } catch (err) {
    res.status(500).json({
      message: err.message
    });
  }
});


router.get("/companies", async (req, res) => {
  try {
    const companies = await Company.find();

    res.json({
      success: true,
      companies
    });
  } catch (err) {
    res.status(500).json({
      message: err.message
    });
  }
});


router.post("/pricing/calculate", async (req, res) => {
  try {
    const { employeeCount, features } = req.body;

    const selectedFeatures = await Feature.find({
      key: { $in: features },
      status: "active"
    });

    let total = 0;
    let breakdown = [];

    for (const feature of selectedFeatures) {
      let amount = 0;

      if (feature.pricingType === "perEmployee") {
        amount = feature.price * employeeCount;
      } else {
        amount = feature.price;
      }

      total += amount;

      breakdown.push({
        feature: feature.name,
        amount
      });
    }

    return res.json({
      success: true,
      employeeCount,
      breakdown,
      totalAmount: total
    });

  } catch (err) {
    return res.status(500).json({
      message: err.message
    });
  }
});

router.get("/invoice/company/:companyId",async(req,res)=>{

try{

const invoices=await Invoice.find({

companyId:req.params.companyId

}).sort({createdAt:-1});

res.json({

success:true,

invoices

});

}catch(err){

res.status(500).json({

success:false,

message:err.message

});

}

});


router.get("/invoice/:id", async (req, res) => {
  try {
    const invoice = await Invoice.findById(req.params.id)
      .populate("companyId")
      .populate("subscriptionId");

    if (!invoice) {
      return res.status(404).json({
        success: false,
        message: "Invoice not found",
      });
    }

    res.json({
      success: true,
      invoice,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});


module.exports = router;