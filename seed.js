const mongoose = require("mongoose");
require("dotenv").config();

const Holiday = require("./model/holidays"); // ❗ .js likhne ki zarurat nahi

const holidays = [
  // Main Holidays
  { title: "New Year", date: "2026-01-01", category: "main" },
  { title: "Republic Day", date: "2026-01-26", category: "main" },
  { title: "Holi", date: "2026-03-04", category: "main" },
  { title: "Ram Navami", date: "2026-03-26", category: "main" },
                { title: "New Year", date: "2026-04-12", category: "main" },
                { title: "Republic Day", date: "2026-04-26", category: "main" },
                { title: "Holi", date: "2026-04-17", category: "main" },
                { title: "Ram Navami", date: "2026-03-26", category: "main" },
  { title: "Independence Day", date: "2026-08-15", category: "main" },
  { title: "Raksha Bandhan", date: "2026-08-28", category: "main" },
  { title: "Janmashtami", date: "2026-09-04", category: "main" },
  { title: "Gandhi Jayanti", date: "2026-10-02", category: "main" },
  { title: "Dussehra", date: "2026-10-20", category: "main" },
  { title: "Diwali", date: "2026-11-08", category: "main" },
  { title: "Goverdhan", date: "2026-11-09", category: "main" },
  { title: "Bhai Dooj", date: "2026-11-11", category: "main" },
  { title: "Christmas", date: "2026-12-25", category: "main" },

  // Optional Holidays
  { title: "Makar Sankranti", date: "2026-01-14", category: "optional" },
  { title: "Basant Panchmi", date: "2026-01-23", category: "optional" },
  { title: "Maha Shivratri", date: "2026-02-15", category: "optional" },
  { title: "Eid-ul-Fitr", date: "2026-03-21", category: "optional" },
  { title: "Good Friday", date: "2026-04-03", category: "optional" },
  { title: "Id-ul-Juha (Bakrid)", date: "2026-05-27", category: "optional" },
  { title: "Ganesh Chaturthi", date: "2026-09-14", category: "optional" },
  { title: "Mahaashtami", date: "2026-10-19", category: "optional" },
  { title: "Mahanavami", date: "2026-10-20", category: "optional" },
  { title: "Karwa Chauth", date: "2026-10-29", category: "optional" },
  { title: "Chhath Pooja", date: "2026-11-15", category: "optional" },
  { title: "Guru Nanak Jayanti", date: "2026-11-24", category: "optional" }
];

const seedHolidays = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log("✅ MongoDB Connected");

    const formattedHolidays = holidays.map((h) => ({
      title: h.title,
      date: new Date(h.date),
      day: new Date(h.date).toLocaleDateString("en-US", {
        weekday: "long"
      }),
      category: h.category
    }));

    await Holiday.deleteMany({});
    await Holiday.insertMany(formattedHolidays);

    console.log("🎉 Holidays Seeded Successfully");

    await mongoose.connection.close();
    process.exit(0);
  } catch (error) {
    console.error("❌ Error:", error);
    await mongoose.connection.close();
    process.exit(1);
  }
};

seedHolidays();