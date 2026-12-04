const Subscription = require("../model/Subscription");
const Employee = require("../model/user");

const checkEmployeeLimit = async (req, res, next) => {
  try {
    const companyId = req.user.companyId;

    // Get active subscription
    const subscription = await Subscription.findOne({
      companyId,
      status: "active",
    }).populate("planId");

    if (!subscription) {
      return res.status(403).json({
        message: "No active subscription",
      });
    }

    const limit = subscription.planId.employeeLimit;

    // Count employees
    const count = await Employee.countDocuments({
      companyId,
    });

    // Check limit
    if (count >= limit) {
      return res.status(403).json({
        message: "Employee limit exceeded. Upgrade plan required.",
      });
    }

    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({
      message: "Limit check error",
    });
  }
};

module.exports = checkEmployeeLimit;