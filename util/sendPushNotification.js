const admin = require("../config/firebase");

const sendPushNotification = async (
  token,
  title,
  body
) => {
  try {
    const response = await admin.messaging().send({
      token,
      notification: {
        title,
        body,
      },
      android: {
        priority: "high",
      },
    });

    console.log("Notification sent:", response);
    return response;

  } catch (error) {
    console.error("FCM Error:", error);
  }
};

module.exports = sendPushNotification;