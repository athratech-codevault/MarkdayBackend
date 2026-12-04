const mongoose = require("mongoose");
const Plan = require("./model/PlanCollection");

// 🔗 MongoDB connect
mongoose.connect("mongodb+srv://gennesiscode_db_user:fBqN8sQmQG3tUeiY@attendanceportal.slbzjv6.mongodb.net/attendance?retryWrites=true&w=majority")
  .then(() => console.log("DB Connected"))
  .catch(err => console.log(err));

const seedPlans = async () => {
  try {

    const existing = await Plan.findOne({ name: "Free" });

    if (existing) {
      console.log("Plans already exist");
      process.exit();
    }

    await Plan.insertMany([
      {
        name: "Free",
        monthlyPrice: 0,
        yearlyPrice: 0,
        employeeLimit: 10,
        features: {
          attendance: true,
          leave: false,
          payroll: false,
          gps: false,
          selfie: false
        },
        status: "active"
      },
      {
        name: "Growth",
        monthlyPrice: 2999,
        yearlyPrice: 29999,
        employeeLimit: 100,
        features: {
          attendance: true,
          leave: true,
          payroll: true,
          gps: true,
          selfie: true
        },
        status: "active"
      },
      {
        name: "Business",
        monthlyPrice: 5999,
        yearlyPrice: 59999,
        employeeLimit: 250,
        features: {
          attendance: true,
          leave: true,
          payroll: true,
          gps: true,
          selfie: true
        },
        status: "active"
      }
    ]);

    console.log("Plans seeded successfully 🚀");
    process.exit();

  } catch (err) {
    console.error(err);
    process.exit(1);
  }
};

seedPlans();