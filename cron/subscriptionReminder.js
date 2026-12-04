const cron = require("node-cron");
const Subscription = require("../model/Subscription");
const User = require("../model/user");
const createNotification = require("../util/createNotification");

cron.schedule("0 9 * * *", async () => {
  // runs daily at 9 AM

  try {
    const subscriptions = await Subscription.find({
      status: "active",
    }).populate("companyId");

    const now = new Date();

    for (let sub of subscriptions) {
      const endDate = new Date(sub.endDate);

      const diffTime = endDate - now;
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      // =========================
      // 🔔 5 DAYS LEFT WARNING
      // =========================
      if (diffDays === 5) {
        const admins = await User.find({
          companyId: sub.companyId,
          role: "ADMIN",
        });

        admins.forEach((admin) => {
          createNotification({
            title: "Subscription Expiring Soon ⚠️",
            message: "Your plan will expire in 5 days. Please renew.",
            type: "WARNING",
            userId: admin._id,
            email: admin.email,
            fcmToken: admin.fcmToken,
          });
        });
      }

      // =========================
      // 🔴 LAST DAY NOTIFICATION
      // =========================
      if (diffDays === 0) {
        const admins = await User.find({
          companyId: sub.companyId,
          role: "ADMIN",
        });

        admins.forEach((admin) => {
          createNotification({
            title: "Subscription Expires Today 🚨",
            message: "Your subscription ends today. Renew immediately to avoid service interruption.",
            type: "WARNING",
            userId: admin._id,
            email: admin.email,
            fcmToken: admin.fcmToken,
          });
        });
      }
    }
  } catch (err) {
    console.log("Cron Error:", err.message);
  }
});