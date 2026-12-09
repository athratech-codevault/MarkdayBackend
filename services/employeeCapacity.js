'use strict';
const mongoose = require('mongoose');
const Company = require('../model/Company');
const Subscription = require('../model/Subscription');
const User = require('../model/user');
const fail = (message) => Object.assign(new Error(message), {status:403, code:'EMPLOYEE_LIMIT_EXCEEDED'});
async function lockCompany(companyId, session) {
  const result = await Company.collection.updateOne({_id:new mongoose.Types.ObjectId(String(companyId)),status:'active',isDeleted:{$ne:true}},{$inc:{employeeCapacityVersion:1}},{session});
  if (result.matchedCount !== 1) throw fail('Company unavailable');
}
async function assertCapacity(companyId, session) {
  const now = new Date();
  const sub = await Subscription.findOne({companyId,status:{$in:['active','expiring']},paymentStatus:'paid',startDate:{$lte:now},endDate:{$gt:now}}).sort({startDate:-1,createdAt:-1}).populate('planId').session(session);
  if (!sub) throw fail('Active subscription required');
  const snapshot = sub.pricingSnapshot;
  const type = snapshot?.pricingType ?? sub.planId?.pricingType ?? 'fixed';
  const seats = sub.purchasedSeats ?? snapshot?.purchasedSeats ?? (type === 'fixed' ? snapshot?.employeeLimit ?? sub.planId?.employeeLimit : null);
  if (!Number.isSafeInteger(seats) || seats < 1 || await User.countDocuments({companyId}).session(session) >= seats) throw fail('Purchase additional employee seats');
}
async function saveEmployee(user) {
  const session = await mongoose.startSession();
  try { await session.withTransaction(async () => { await lockCompany(user.companyId,session); await assertCapacity(user.companyId,session); await user.save({session}); }); }
  finally { await session.endSession(); }
}
module.exports = {lockCompany,assertCapacity,saveEmployee};
