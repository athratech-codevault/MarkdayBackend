const mongoose = require("mongoose");

const notificationSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
    },

    message: {
      type: String,
      required: true,
    },

    type: {
      type: String,
      enum: ["INFO", "SUCCESS", "WARNING", "ATTENDANCE", "LEAVE", "TASK"],
      default: "INFO",
    },

    role: {
      type: String,
      enum: ["admin", "hr", "employee", "tl", "all"],
      default: "all",
    },

    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    

    isRead: {
      type: Boolean,
      default: false,

    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("Notification", notificationSchema);