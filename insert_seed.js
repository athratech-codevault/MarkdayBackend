const mongoose = require("mongoose");
const Attendance = require("./model/Attendance"); // schema import

// Sample attendance records
const attendanceData = [
   
     {
    empId: "CA038",
    name: "LOKESH",
    inTime: "10:30:40 AM",
    outTime: "7:10:58 PM",
    date: "8/12/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABrNArMAAAA…",
    inLocation: "unnamed road, Central Park II, Gurgaon - 110058, Haryana, India",
    outLocation: "unnamed road, Sector 48, Gurgaon - 122018, Haryana, India"
  },
     {
    empId: "CA038",
    name: "LOKESH",
    inTime: "10:00:40 AM",
    outTime: "7:10:58 PM",
    date: "8/13/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABrNArMAAAA…",
    inLocation: "unnamed road, Central Park II, Gurgaon - 110058, Haryana, India",
    outLocation: "unnamed road, Sector 48, Gurgaon - 122018, Haryana, India"
  },
  
  
  
   
   
  
 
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
