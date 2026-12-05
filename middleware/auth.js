const jwt = require("jsonwebtoken");
const Company = require("../model/Company");
const User = require("../model/user");

exports.protect = async (req, res, next) => {
  try {
    let token;

    if (
      req.headers.authorization &&
      req.headers.authorization.startsWith("Bearer ")
    ) {
      token = req.headers.authorization.split(" ")[1];
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Token missing"
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    const user = await User.findById(decoded.id).select("-password");

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "User not found"
      });
    }

    if (!(await Company.exists({_id:user.companyId,status:"active",isDeleted:{$ne:true}}))) return res.status(403).json({success:false,message:"Company unavailable"});
    // 🔥 SaaS CONTEXT
    req.user = user;
    req.userId = user._id;
    req.companyId = user.companyId;
    req.role = user.role;

    next();

  } catch (err) {
    return res.status(401).json({
      success: false,
      message: "Invalid token"
    });
  }
};

exports.authorize = (...roles) => {
  return (req, res, next) => {

    if (!roles.includes(req.role)) {
      return res.status(403).json({
        success: false,
        message: "Access denied"
      });
    }

    next();
  };
};