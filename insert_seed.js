const mongoose = require("mongoose");
const Attendance = require("./model/Attendance"); // schema import

// Sample attendance records
const attendanceData = [
   
  
  
  
  
   
   
  
 
];

// Bulk insert function
async function seedData() {
  try {
    await mongoose.connect("mongodb+srv://socialmediagengross:Attendance-portal@attendance-portal.ovh1pnf.mongodb.net/?retryWrites=true&w=majority&appName=Attendance-portal");

    

    const result = await Attendance.insertMany(attendanceData);
    console.log("✅ Bulk insert success:", result);

    mongoose.connection.close();
  } catch (err) {
    console.error("❌ Error seeding data:", err);
  }
}

seedData();
