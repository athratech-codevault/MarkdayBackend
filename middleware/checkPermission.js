const PERMISSIONS = require("../util/permissions");

const checkAccess = (permission, feature) => {
  return (req, res, next) => {

    const role = req.user.role;
    const plan = req.plan; // 👈 MUST come from middleware

    // 🔥 1. PLAN CHECK (FEATURE LEVEL)
    if (!plan.features?.[feature]) {
      return res.status(403).json({
        success: false,
        message: `Feature '${feature}' not available in your plan`
      });
    }

    // 🔥 2. ROLE CHECK
    if (role === "admin") return next();

    const rolePermissions = PERMISSIONS[role] || [];

    if (!rolePermissions.includes(permission)) {
      return res.status(403).json({
        success: false,
        message: "Permission Denied"
      });
    }

    next();
  };
};

module.exports = checkAccess;