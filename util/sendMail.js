const axios = require("axios");

const sendMail = async ({
  to,
  subject,
  text = "",
  html = "",
}) => {
  try {
    const response = await axios.post(
      "https://api.brevo.com/v3/smtp/email",
      {
        sender: {
          name: process.env.BREVO_FROM_NAME || "MealEats",
          email: process.env.BREVO_FROM_EMAIL,
        },

        to: [
          {
            email: to,
          },
        ],

        subject,
        textContent: text,
        htmlContent: html,
      },
      {
        headers: {
          "api-key": process.env.BREVO_API_KEY,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
      }
    );

    return {
      success: true,
      response: response.data,
    };
  } catch (error) {
    console.error(
      "Brevo Error:",
      error.response?.data || error.message
    );

    throw new Error(
      error.response?.data?.message ||
      "Email sending failed"
    );
  }
};

module.exports = sendMail;