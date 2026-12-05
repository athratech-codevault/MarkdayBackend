const multer = require("multer");
const { CloudinaryStorage } = require("multer-storage-cloudinary");
const cloudinary = require("../config/cloudinary");

const storage = new CloudinaryStorage({
  cloudinary: cloudinary,
  params: {
    folder: "company-logos",
    allowed_formats: ["jpg", "png", "jpeg", "webp"],
  },
});

const upload = multer({ storage, limits:{fileSize:2*1024*1024,files:1}, fileFilter(req,file,cb){ if (!["image/jpeg","image/png","image/webp"].includes(file.mimetype)) return cb(new Error("Unsupported logo format")); cb(null,true); } });

module.exports = upload;