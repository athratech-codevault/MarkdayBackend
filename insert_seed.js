const mongoose = require("mongoose");
const Attendance = require("./model/Attendance"); // schema import

// ✅ Sample attendance records
const attendanceData = [
  {
    empId: "DV005",
    name: "VIVEK PANDEY",
    inTime: "10:02:52 AM",
    date: "11/8/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABNrMAAA...",
    inLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    outTime: "07:02:53 PM",
    outLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    status: "present",
  },
    {
    empId: "DV005",
    name: "VIVEK PANDEY",
    inTime: "10:13:52 AM",
    date: "11/10/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABNrMAAA...",
    inLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    outTime: "07:08:53 PM",
    outLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    status: "present",
  },
    {
    empId: "DV005",
    name: "VIVEK PANDEY",
    inTime: "10:14:52 AM",
    date: "11/12/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABNrMAAA...",
    inLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    outTime: "07:03:53 PM",
    outLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    status: "present",
  },
    {
    empId: "DV005",
    name: "VIVEK PANDEY",
    inTime: "10:23:43 AM",
    date: "11/13/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABNrMAAA...",
    inLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    outTime: "07:02:53 PM",
    outLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    status: "present",
  },
    {
    empId: "DV005",
    name: "VIVEK PANDEY",
    inTime: "10:13:00 AM",
    date: "11/14/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABNrMAAA...",
    inLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    outTime: "07:02:53 PM",
    outLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    status: "present",
  },
    {
    empId: "DV005",
    name: "VIVEK PANDEY",
    inTime: "10:13:11 AM",
    date: "11/15/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABNrMAAA...",
    inLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    outTime: "07:15:12 PM",
    outLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    status: "present",
  },
    {
    empId: "DV005",
    name: "VIVEK PANDEY",
    inTime: "10:23:00 AM",
    date: "11/17/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABNrMAAA...",
    inLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    outTime: "",
    outLocation: "",
    status: "present",
  },
  
  
  
  {
    empId: "DV004",
    name: "Surjeet",
    inTime: "10:04:52 AM",
    date: "11/8/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABNrMAAA...",
    inLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    outTime: "07:02:53 PM",
    outLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    status: "present",
  },
  {
    empId: "DV004",
    name: "Surjeet",
    inTime: "10:06:52 AM",
    date: "11/11/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABNrMAAA...",
    inLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    outTime: "07:02:59 PM",
    outLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    status: "present",
  },
    {
    empId: "DV004",
    name: "Surjeet",
    inTime: "10:14:52 AM",
    date: "11/11/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABNrMAAA...",
    inLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    outTime: "07:02:59 PM",
    outLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    status: "present",
  },
    {
    empId: "DV004",
    name: "Surjeet",
    inTime: "10:23:52 AM",
    date: "11/13/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABNrMAAA...",
    inLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    outTime: "07:02:59 PM",
    outLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    status: "present",
  },
    {
    empId: "DV004",
    name: "Surjeet",
    inTime: "10:06:52 AM",
    date: "11/14/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABNrMAAA...",
    inLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    outTime: "07:02:59 PM",
    outLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    status: "present",
  },
  {
    empId: "DV004",
    name: "Surjeet",
    inTime: "10:08:52 AM",
    date: "11/15/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABNrMAAA...",
    inLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    outTime: "07:02:59 PM",
    outLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    status: "present",
  },
    {
    empId: "DV004",
    name: "Surjeet",
    inTime: "10:23:52 AM",
    date: "11/17/2025",
    photo: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAANwAAADwCAYAAABNrMAAA...",
    inLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    outTime: "07:02:59 PM",
    outLocation: "Unnamed road, Sector 49, Gurgaon – 122018, Haryana, India",
    status: "present",
  },
];

// ✅ Bulk insert function
async function seedData() {
  try {
    await mongoose.connect(
      "mongodb+srv://codevaultbackend_db_user:V7NQ8MxocwXQBcC3@attendance.vfi8se.mongodb.net/attendance?retryWrites=true&w=majority"
    );

    console.log("✅ MongoDB connected successfully!");

    const result = await Attendance.insertMany(attendanceData, { ordered: false });
    console.log(`✅ Bulk insert success: ${result.length} records added`);

    await mongoose.connection.close();
    console.log("🔒 MongoDB connection closed");
  } catch (err) {
    console.error("❌ Error seeding data:", err.message);
    process.exit(1);
  }
}

seedData();
