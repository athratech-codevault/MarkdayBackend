"use strict";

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
const { createPricingSnapshot } = require("../utils/calculatePlanPricing");
const validId = value => typeof value === "string" && /^[a-f0-9]{24}$/i.test(value);
const isSalesPlan = plan => /^(custom|enterprise|customer)$/i.test(plan.name);
const taxPercent = Number(process.env.BILLING_GST_PERCENT ?? 0);
if (!Number.isFinite(taxPercent) || taxPercent < 0 || taxPercent > 100) {
  throw new Error("Invalid BILLING_GST_PERCENT configuration");
}
function quoteFor(plan, body, cycle, { freeTrial = false } = {}) {
  if (isSalesPlan(plan)) throw fail(400, "Contact sales for this plan");
  const raw = body.employeeCount ?? (freeTrial ? plan.employeeLimit : undefined);
  if (!(typeof raw === "number" || (typeof raw === "string" && /^\d+$/.test(raw)))) throw fail(400, "Employee count is required");
  const employeeCount = Number(raw);
  if (!Number.isSafeInteger(employeeCount) || employeeCount < 1) throw fail(400, "Invalid employee count");
  if (!['monthly', 'yearly'].includes(cycle)) throw fail(400, "Invalid billing cycle");
  if (plan.employeeLimit != null && employeeCount > plan.employeeLimit) throw fail(400, "Employee limit exceeded");
  if (employeeCount < (plan.minEmployees ?? 1)) throw fail(400, "Minimum employee count not met");
  let pricing;
  try {
    pricing = createPricingSnapshot({ plan, employeeCount, billingCycle: cycle, taxPercent });
  } catch (err) {
    if (err.status === 400 || err.statusCode === 400) throw fail(400, "Invalid pricing selection");
    throw err;
  }
  const amount = pricing.totalAmount;
  const paise = pricing.amountsInPaise?.totalAmount ?? pricing.amountInPaise;
  if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(paise) || paise !== Math.round(amount * 100)) throw new Error("Invalid server pricing result");
  if (body.expectedAmount !== undefined) {
    const rawAmount = body.expectedAmount;
    if (!(typeof rawAmount === "number" || (typeof rawAmount === "string" && /^\d+(\.\d{1,2})?$/.test(rawAmount)))) throw fail(400, "Invalid expected amount");
    const expected = Number(rawAmount);
    if (!Number.isFinite(expected) || expected < 0 || Math.abs(expected * 100 - Math.round(expected * 100)) > 1e-6) throw fail(400, "Invalid expected amount");
    if (Math.round(expected * 100) !== paise) throw Object.assign(fail(409, "Pricing changed. Review the latest quote."), { pricing });
  }
  return pricing;
}
function subscriptionPricing(pricing) {
  return {
    amount: pricing.totalAmount,
    employeeCount: pricing.employeeCount,
    purchasedSeats: pricing.purchasedSeats ?? (pricing.pricingType === "fixed" ? pricing.employeeLimit ?? pricing.employeeCount : pricing.employeeCount),
    amountInPaise: pricing.amountsInPaise?.totalAmount ?? pricing.amountInPaise,
    basePrice: pricing.basePrice,
    pricePerEmployee: pricing.pricePerEmployee,
    pricingSnapshot: pricing,
    pricingVersion: pricing.pricingVersion ?? 1
  };
}
function sendError(res, err) {
  const status = err.status || (err.code === 11000 ? 409 : err.name === "CastError" || err.name === "ValidationError" ? 400 : 500);
  if (status >= 500) console.error("Company route failed", err.name, err.code);
  return res.status(status).json({ success: false, message: err.status ? err.message : status === 409 ? "Record already exists" : status === 400 ? "Invalid input" : "Request failed", ...(err.pricing ? { pricing: err.pricing } : {}) });
}
async function register(req,res) {
  let session;
  try {
    const b = req.body || {};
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
      if (req.path !== "/company/create" && !validId(b.planId)) throw fail(400, "Invalid plan ID");
      const plan = await Plan.findOne(req.path === "/company/create" ? {name:"Free",status:"active"} : {_id:b.planId,status:"active"}).session(session);
      if (!plan) throw fail(404,"Active plan not found");
      if (/^(custom|enterprise|customer)$/i.test(plan.name)) throw fail(400,"Contact sales for this plan");
      const freePlan = /^free$/i.test(plan.name);
      const pricing = quoteFor(plan, b, billingCycle, { freeTrial: freePlan });
      if (hrMode === "separate" && pricing.purchasedSeats < 2) throw fail(400,"Separate HR requires at least two purchased seats");
      const amount = pricing.totalAmount;
      const free = amount === 0 && freePlan;
      if (freePlan !== free || (amount === 0 && !free)) throw fail(400, "Invalid online plan price");
      const startDate = new Date(), endDate = endFor(startDate,billingCycle);
      if (free) endDate.setTime(startDate.getTime()+15*86400000);
      if (await User.exists({$or:[{email:purchaserEmail},{phone}]}).session(session)) throw fail(409,"Account already exists");
      const [company] = await Company.create([{companyCode:companyName.slice(0,3).toUpperCase()+crypto.randomBytes(5).toString("hex"),companyName,email,phone,website:text(b.website),address:text(b.address),logo:req.file?.path || "",billingAddress:typeof b.billingAddress === "object" ? b.billingAddress : undefined,purchaserName,purchaserEmail,purchaserRole:text(b.purchaserRole),hrMode,hrName:text(b.hrName),hrEmail:text(b.hrEmail),hrPhone:text(b.hrPhone),termsAcceptedAt:startDate,subscriptionStatus:free?"active":"pending",subscriptionStart:startDate,subscriptionEnd:endDate,planType:plan.name}],{session});
      const [department] = await Department.create([{companyId:company._id,name:"Human Resources",type:"HR",email}],{session});
      await SystemSetting.create([{companyId:company._id}],{session});
      const [subscription] = await Subscription.create([{companyId:company._id,planId:plan._id,billingCycle,...subscriptionPricing(pricing),startDate,endDate,status:free?"active":"pending",paymentStatus:free?"paid":"pending",source:free?"FREE_TRIAL":"SIGNUP"}],{session});
      const [owner] = await User.create([{companyId:company._id,empId:"HR"+crypto.randomBytes(8).toString("hex").toUpperCase(),name:purchaserName,email:purchaserEmail,phone,password:hash,role:hrMode==="self"?"hr_admin":"admin",department:department._id,hireDate:startDate}],{session});
      company.ownerId=owner._id; await company.save({session});
      result={success:true,message:req.path === "/company/create" ? "Company created with FREE plan successfully" : "Company registered successfully with selected plan",company,subscription,plan,pricing,purchaser:safeUser(owner),hrAdmin:hrMode==="self"?safeUser(owner):null,hrInvitationPending:hrMode==="separate",paymentRequired:!free,department:{...department.toObject(),id:department.id}};
    });
    return res.status(201).json(result);
  } catch(err) { return sendError(res, err); }
  finally { if(session) await session.endSession(); }
}
router.post("/company/create", registerLimiter, upload.single("logo"), register);
router.post("/auth/register", registerLimiter, upload.single("logo"), register);
router.post("/subscription/create", protect, idempotency, async (req, res) => {
  let session;
  try {
    const body = req.body || {};
    const { companyId, planId, billingCycle = "monthly" } = body;
    if (!validId(companyId) || !validId(planId)) throw fail(400, "Valid companyId and planId are required");
    if (String(req.companyId) !== companyId) throw fail(403, "Access denied");
    session = await mongoose.startSession();
    let subscription, pricing, plan;
    await session.withTransaction(async () => {
      const company = await Company.findOne({ _id: companyId, ownerId: req.userId, status: "active" }).session(session);
      if (!company) throw fail(404, "Company not found or access denied");
      plan = await Plan.findOne({ _id: planId, status: "active" }).session(session);
      if (!plan) throw fail(404, "Active plan not found");
      pricing = quoteFor(plan, body, billingCycle);
      if (pricing.totalAmount <= 0 || /^free$/i.test(plan.name)) throw fail(400, "Select an eligible paid plan");
      const startDate = new Date();
      const endDate = endFor(startDate, billingCycle);
      [subscription] = await Subscription.create([{
        companyId, planId, billingCycle, ...subscriptionPricing(pricing),
        startDate, endDate, nextBillingDate: endDate,
        status: "pending", paymentStatus: "pending", source: "SIGNUP"
      }], { session });
      const active = await Subscription.exists({ companyId, status: { $in: ["active", "expiring"] }, paymentStatus: "paid", endDate: { $gt: startDate } }).session(session);
      if (!active) await Company.updateOne({ _id: companyId }, { $set: { subscriptionStatus: "pending" } }, { session });
    });
    try {
      const admins = await User.find({ companyId, role: { $in: ["admin", "hr_admin"] } }).select("_id role").lean();
      if (admins.length) await Notification.insertMany(admins.map(admin => ({ title: "Payment Pending ⏳", message: `${plan.name} plan is waiting for payment.`, type: "INFO", userId: admin._id, role: admin.role === "admin" ? "admin" : "hr" })));
    } catch (err) { console.error("Subscription notification failed", err.name); }
    return res.status(201).json({ success: true, subscription, pricing, invoiceId: null, paymentStatus: "pending", paymentRequired: true });
  } catch (err) { return sendError(res, err); }
  finally { if (session) await session.endSession(); }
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
    return sendError(res, err);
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

    const subscription = await Subscription.findOne({ companyId: company._id, status: { $in: ["active", "expiring"] }, paymentStatus: "paid", endDate: { $gt: new Date() } }).sort({ endDate: -1, createdAt: -1 }).populate("planId") || await Subscription.findOne({ companyId: company._id }).sort({ createdAt: -1 }).populate("planId");

    return res.json({
      success: true,
      company,
      subscription,
    });
  } catch (err) {
    return sendError(res, err);
  }
});

router.get("/plans", async (req, res) => {
  try {
    const plans = await Plan.find({status:"active"}).lean();
    res.set("Cache-Control", "no-store");

    res.json({
      success: true,
      plans,
      taxPercent,
      currency: "INR"
    });
  } catch (err) {
    return sendError(res, err);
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
    return sendError(res, err);
  }
});


router.post("/pricing/calculate", async (req, res) => {
  try {
    const { employeeCount, features, planId, billingCycle = "monthly" } = req.body || {};
    if (planId !== undefined) {
      if (!validId(planId)) throw fail(400, "Invalid plan ID");
      const plan = await Plan.findOne({ _id: planId, status: "active" });
      if (!plan) throw fail(404, "Active plan not found");
      const pricing = quoteFor(plan, req.body, billingCycle);
      res.set("Cache-Control", "no-store");
      return res.json({ success: true, ...pricing, pricing });
    }
    if (!Number.isSafeInteger(employeeCount) || employeeCount < 1 || !Array.isArray(features) || features.length > 100 || features.some(x=>typeof x!=="string")) return res.status(400).json({success:false,message:"Invalid pricing input"});

    const selectedFeatures = await Feature.find({
      key: { $in: features },
      status: "active"
    });

    if (selectedFeatures.length !== new Set(features).size) throw fail(400, "Unknown or inactive feature");
    let total = 0;
    let breakdown = [];

    for (const feature of selectedFeatures) {
      let amount = 0;

      if (feature.pricingType === "perEmployee") {
        amount = feature.price * employeeCount;
      } else {
        amount = feature.price;
      }

      if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(Math.round(amount * 100))) throw new Error("Invalid feature pricing");
      amount = Math.round(amount * 100) / 100;
      total = (Math.round(total * 100) + Math.round(amount * 100)) / 100;
      if (!Number.isSafeInteger(Math.round(total * 100))) throw fail(400, "Feature total exceeds supported range");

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
    return sendError(res, err);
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

return sendError(res, err);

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
    return sendError(res, err);
  }
});


module.exports = router;