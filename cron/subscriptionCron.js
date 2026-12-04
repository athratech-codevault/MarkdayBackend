const Notification = require("../model/Notification");
const sendMail = require("../util/sendMail");
const sendPushNotification = require("../util/sendPushNotification");
const { getIO } = require("../util/socket");

const createNotification = async ({
  title,
  message,
  type = "INFO",
  role = "all",
  userId = null,
  email = null,
  fcmToken = null,
}) => {
  try {
    // 1. Save notification in DB
    const notification = await Notification.create({
      title,
      message,
      type,
      role,
      userId,
    });

    // 2. Socket Popup
    try {
      const io = getIO();

      if (userId) {
        io.to(userId.toString()).emit("notification", notification);
      } else {
        io.emit("notification", notification);
      }
    } catch (err) {
      console.log("Socket Error:", err.message);
    }

    // 3. Email - Brevo
    if (email) {
      try {
        await sendMail({
          to: email,
          subject: title,
          text: message,
          html: `
            <h3>${title}</h3>
            <p>${message}</p>
          `,
        });
      } catch (err) {
        console.log("Email Error:", err.message);
      }
    }

    // 4. Push Notification - FCM
    if (fcmToken) {
      try {
        await sendPushNotification(
          fcmToken,
          title,
          message
        );
      } catch (err) {
        console.log("Push Error:", err.message);
      }
    }

    return notification;
  } catch (err) {
    console.log("Notification Error:", err);
    throw err;
  }
};

module.exports = createNotification;