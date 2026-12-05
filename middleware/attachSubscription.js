const Subscription = require("../model/Subscription");
const Company = require("../model/Company");

const attachSubscription = async (req, res, next) => {
  try {
    const companyId = req.user?.companyId;

    if (!companyId) {
      return res.status(400).json({
        success: false,
        message: "Company not assigned to user",
      });
    }

    // Active subscription
    const subscription = await Subscription.findOne({
      companyId,
      status: { $in: ["active", "expiring"] },
      paymentStatus: "paid",
    }).sort({endDate:-1}).populate("planId");

    if (!subscription || !subscription.planId) {
      return res.status(403).json({
        success: false,
        message: "No active subscription found. Please renew your plan.",
      });
    }

    // Normalize dates
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const endDate = new Date(subscription.endDate);
    endDate.setHours(0, 0, 0, 0);

    // Days remaining
    const diffDays = Math.ceil(
      (endDate.getTime() - today.getTime()) /
        (1000 * 60 * 60 * 24)
    );

    // Grace period (End Date + 1 day)
    const suspendDate = new Date(endDate);
    suspendDate.setDate(suspendDate.getDate() + 1);

    // Auto suspend if grace period is over
    if (today >= suspendDate) {
      await Subscription.updateOne({_id:subscription._id,status:{$in:["active","expiring"]},endDate:subscription.endDate},{$set:{status:"expired"}});
      if (!(await Subscription.exists({companyId,status:{$in:["active","expiring"]},paymentStatus:"paid",endDate:{$gte:today}}))) {
        await Company.updateOne({_id:companyId,subscriptionEnd:{$lte:subscription.endDate}},{$set:{subscriptionStatus:"expired"}});
      }

      return res.status(403).json({
        success: false,
        message:
          "Your subscription has expired. Please renew your plan.",
      });
    }

    // Attach subscription data
    req.subscription = subscription;
    req.plan = subscription.planId;
    req.daysLeft = diffDays;
    req.subscriptionExpired = false;

    // Optional warning for frontend
    if (diffDays <= 5 && diffDays >= 0) {
      req.subscriptionWarning = `Your subscription will expire in ${diffDays} day(s).`;
    }

    next();
  } catch (err) {
    console.error("attachSubscription Error:", err);

    return res.status(500).json({
      success: false,
      message: "Subscription lookup failed",
    });
  }
};

module.exports = attachSubscription;