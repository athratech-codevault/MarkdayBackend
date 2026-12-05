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
const mongoose = require("mongoose");
const Notification = require("../model/Notification");
const crypto = require("crypto");
const Feature = require("../model/FeatureCollection.JS");
const { authorize } = require("../middleware/auth");
const billingAdmin = [protect, authorize("admin", "hr_admin")];
const safeUser = user => { const obj = user.toObject(); delete obj.password; return obj; };
const fail = (status, message) => Object.assign(new Error(message), { status });
const text = value => typeof value === "string" ? value.trim() : "";
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const endFor = (start, cycle) => { const end = new Date(start); const day = end.getUTCDate(); end.setUTCDate(1); end.setUTCMonth(end.getUTCMonth() + (cycle === "yearly" ? 12 : 1)); const last = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth()+1, 0)).getUTCDate(); end.setUTCDate(Math.min(day,last)); return end; };
async function register(req,res) {
  let session;
  try {
    const b = req.body;
    const companyName = text(b.companyName), email = text(b.email).toLowerCase(), phone = text(b.phone);
    const purchaserName = text(b.purchaserName) || companyName + " HR Admin";
    const purchaserEmail = text(b.purchaserEmail || email).toLowerCase();
    const password = b.password, billingCycle = b.billingCycle || "monthly";
    const hrMode = b.hrMode || "self";
    if (!companyName || !validEmail(email) || !validEmail(purchaserEmail) || !/^\+?[0-9]{10,15}$/.test(phone)) throw fail(400,"Valid company name, email and phone required");
    if (typeof password !== "string" || password.length < 8 || Buffer.byteLength(password) > 72 || !/[A-Z]/.test(password) || !/[0-9\W]/.test(password)) throw fail(400,"Password does not meet requirements");
    if (b.confirmPassword !== undefined && password !== b.confirmPassword) throw fail(400,"Passwords do not match");
    if (!["monthly","yearly"].includes(billingCycle) || !["self","separate"].includes(hrMode)) throw fail(400,"Invalid billing cycle or HR mode");
    if (b.accepted !== true && b.accepted !== "true") throw fail(400,"Accept terms before registration");
    if (hrMode === "separate" && (!text(b.hrName) || !validEmail(text(b.hrEmail)) || text(b.hrEmail).toLowerCase() === purchaserEmail)) throw fail(400,"Separate HR name and distinct email required");
    const hash = await bcrypt.hash(password,12);
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      const plan = await Plan.findOne(req.path === "/company/create" ? {name:"Free",status:"active"} : {_id:b.planId,status:"active"}).session(session);
      if (!plan) throw fail(404,"Active plan not found");
      if (/^(custom|enterprise|customer)$/i.test(plan.name)) throw fail(400,"Contact sales for this plan");
      const amount = billingCycle === "yearly" ? plan.yearlyPrice : plan.monthlyPrice;
      if (!Number.isFinite(amount) || amount < 0) throw fail(400,"Invalid plan price");
      const free = amount === 0 && /^free$/i.test(plan.name);
      if (amount === 0 && !free) throw fail(400,"Invalid online plan price");
      const startDate = new Date(), endDate = endFor(startDate,billingCycle);
      if (free) endDate.setTime(startDate.getTime()+15*86400000);
      if (await User.exists({$or:[{email:purchaserEmail},{phone}]}).session(session)) throw fail(409,"Account already exists");
      const [company] = await Company.create([{companyCode:companyName.slice(0,3).toUpperCase()+crypto.randomBytes(5).toString("hex"),companyName,email,phone,website:text(b.website),address:text(b.address),logo:req.file?.path || "",billingAddress:typeof b.billingAddress === "object" ? b.billingAddress : undefined,purchaserName,purchaserEmail,purchaserRole:text(b.purchaserRole),hrMode,hrName:text(b.hrName),hrEmail:text(b.hrEmail),hrPhone:text(b.hrPhone),termsAcceptedAt:startDate,subscriptionStatus:free?"active":"pending",subscriptionStart:startDate,subscriptionEnd:endDate,planType:plan.name}],{session});
      const [department] = await Department.create([{companyId:company._id,name:"Human Resources",type:"HR",email}],{session});
      await SystemSetting.create([{companyId:company._id}],{session});
      const [subscription] = await Subscription.create([{companyId:company._id,planId:plan._id,billingCycle,amount,startDate,endDate,status:free?"active":"pending",paymentStatus:free?"paid":"pending",source:free?"FREE_TRIAL":"SIGNUP"}],{session});
      const [owner] = await User.create([{companyId:company._id,empId:"HR"+crypto.randomBytes(8).toString("hex").toUpperCase(),name:purchaserName,email:purchaserEmail,phone,password:hash,role:hrMode==="self"?"hr_admin":"admin",department:department._id,hireDate:startDate}],{session});
      company.ownerId=owner._id; await company.save({session});
      result={success:true,message:req.path === "/company/create" ? "Company created with FREE plan successfully" : "Company registered successfully with selected plan",company,subscription,plan,purchaser:safeUser(owner),hrAdmin:hrMode==="self"?safeUser(owner):null,hrInvitationPending:hrMode==="separate",paymentRequired:!free,department:{...department.toObject(),id:department.id}};
    });
    return res.status(201).json(result);
  } catch(err) { return res.status(err.status || (err.code===11000?409:err.name==="CastError"?400:500)).json({success:false,message:err.status?err.message:err.code===11000?"Account already exists":err.name==="CastError"?"Invalid identifier":"Registration failed"}); }
  finally { if(session) await session.endSession(); }
}
router.post("/company/create", registerLimiter, upload.single("logo"), register);
router.post("/auth/register", registerLimiter, upload.single("logo"), register);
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

    if (String(req.companyId) !== String(companyId)) return res.status(403).json({success:false,message:"Access denied"});
    if (!["monthly","yearly"].includes(billingCycle)) return res.status(400).json({success:false,message:"Invalid billing cycle"});
    const company = await Company.findOne({_id:companyId,ownerId:req.userId,status:"active"});
    const plan = await Plan.findOne({_id:planId,status:"active"});

    if (!company || !plan) {
      return res.status(404).json({
        success: false,
        message: "Company or Plan not found",
      });
    }

    // Payment activation is exclusively handled by verified billing reconciliation.
    const finalPaymentStatus = "pending";

    const amount =
      billingCycle === "yearly"
        ? plan.yearlyPrice
        : plan.monthlyPrice;

    if (!Number.isFinite(amount) || amount <= 0 || /^(custom|enterprise|customer)$/i.test(plan.name)) return res.status(400).json({success:false,message:"Select an eligible paid plan"});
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
    } else if (!(await Subscription.exists({companyId,status:{$in:["active","expiring"]},paymentStatus:"paid"}))) {
      await Company.findByIdAndUpdate(companyId, {subscriptionStatus:"pending"});
    }

    try {
    const admins = await User.find({
      companyId,
      role: {$in:["admin","hr_admin"]},
    });

    for (const admin of admins) {
      await Notification.create({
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
        role: admin.role === "admin" ? "admin" : "hr",
      });
    }

    } catch (notificationError) { console.error("Subscription notification failed", notificationError.name); }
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

router.post("/invoice/check-overdue", ...billingAdmin, async (req, res) => {
  try {
    const invoices = await Invoice.find({
      paymentStatus: "pending", companyId:req.companyId,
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
  if(String(req.companyId)!==req.params.id) return res.sendStatus(403);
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
    const plans = await Plan.find({status:"active"});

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


router.get("/companies", ...billingAdmin, async (req, res) => {
  try {
    const companies = await Company.find({_id:req.companyId});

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
    if (!Number.isInteger(employeeCount) || employeeCount < 1 || !Array.isArray(features) || features.some(x=>typeof x!=="string")) return res.status(400).json({success:false,message:"Invalid pricing input"});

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

router.get("/invoice/company/:companyId",...billingAdmin,async(req,res)=>{
if(String(req.companyId)!==req.params.companyId) return res.sendStatus(403);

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


router.get("/invoice/:id", ...billingAdmin, async (req, res) => {
  try {
    const invoice = await Invoice.findOne({_id:req.params.id,companyId:req.companyId})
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