const PERMISSIONS = require("../util/permissions");

const checkAccess = (permission, feature) => {
  return (req, res, next) => {
    const role = req.user.role;
    const plan = req.plan;

    // PLAN CHECK
    if (feature && !plan?.features?.[feature]) {
      return res.status(403).json({
        success: false,
        message: `Feature '${feature}' is not available in your plan`,
      });
    }

    // SUPER ADMIN & COMPANY ADMIN
    if (role === "SUPER_ADMIN" || role === "COMPANY_ADMIN") {
      return next();
    }

    // Maximum permissions allowed for this role
    const allowedPermissions = PERMISSIONS[role] || [];

    // Permissions actually assigned to this user
    const userPermissions = req.user.permissions || [];

    // Validate that assigned permissions belong to this role
    const invalidPermissions = userPermissions.filter(
      (item) =>
        !allowedPermissions.includes(item) &&
        !allowedPermissions.includes("*")
    );

    if (invalidPermissions.length > 0) {
      return res.status(400).json({
        success: false,
        message: "Invalid permissions assigned",
        invalidPermissions,
      });
    }

    // Final check
    if (
      !userPermissions.includes(permission) &&
      !userPermissions.includes("*")
    ) {
      return res.status(403).json({
        success: false,
        message: "Permission Denied",
      });
    }

    next();
  };
};

module.exports = checkAccess;