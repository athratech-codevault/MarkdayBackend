const express = require("express");
const router = express.Router();

const Notification = require("../model/Notification");
const User = require("../model/user");
const sendPushNotification = require("../util/sendPushNotification");

/* =====================================================
   CREATE NOTIFICATION + SOCKET + FCM
===================================================== */
router.post("/create", async (req, res) => {
  try {
    const io = req.app.get("io");

    const {
      title,
      message,
      type = "INFO",
      role = "all",
      userId = null,
    } = req.body;

    if (!title || !message) {
      return res.status(400).json({
        success: false,
        message: "Title and message are required",
      });
    }

    // Save notification
    const notification = await Notification.create({
      title,
      message,
      type,
      role,
      userId,
    });

    // ==========================
    // SOCKET.IO REALTIME
    // ==========================
    if (io) {
      if (userId) {
        io.to(userId.toString()).emit(
          "notification",
          notification
        );
      } else {
        io.emit("notification", notification);
      }
    }

    // ==========================
    // FCM PUSH NOTIFICATION
    // ==========================
    if (userId) {
      const user = await User.findById(userId);

      if (user && user.fcmToken) {
        await sendPushNotification(
          user.fcmToken,
          title,
          message
        );
      }
    }

    res.status(201).json({
      success: true,
      message: "Notification created successfully",
      data: notification,
    });

  } catch (err) {
    console.error("Notification Error:", err);

    res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

/* =====================================================
   GET ALL NOTIFICATIONS
===================================================== */
router.get("/", async (req, res) => {
  try {
    const notifications = await Notification.find()
      .sort({ createdAt: -1 });

    res.json({
      success: true,
      data: notifications,
    });

  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

/* =====================================================
   MARK AS READ
===================================================== */
router.patch("/:id/read", async (req, res) => {
  try {
    const notification =
      await Notification.findByIdAndUpdate(
        req.params.id,
        { isRead: true },
        { new: true }
      );

    if (!notification) {
      return res.status(404).json({
        success: false,
        message: "Notification not found",
      });
    }

    res.json({
      success: true,
      message: "Marked as read",
      data: notification,
    });

  } catch (err) {
    res.status(500).json({
      success: false,
      error: err.message,
    });
  }
});

module.exports = router;