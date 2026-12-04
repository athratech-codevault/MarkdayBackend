const mongoose = require("mongoose");

const PayrollSchema = new mongoose.Schema(
  {
    empId: {
      type: String,
      required: true,
      index: true,
    },

    month: {
      type: String,
      required: true,
      index: true,
    },

    salary: {
      type: Number,
      required: true,
    },

    daysInMonth: {
      type: Number,
      required: true,
    },

    dailySalary: {
      type: Number,
      required: true,
    },

    hourlyRate: {
      type: Number,
      required: true,
    },

    totalOfficeDays: {
      type: Number,
      required: true,
    },

    presentDays: {
      type: Number,
      default: 0,
    },

    leaveDays: {
      type: Number,
      default: 0,
    },

    halfDay: {
      type: Number,
      default: 0,
    },

    absentDays: {
      type: Number,
      default: 0,
    },

    holidayDays: {
      type: Number,
      default: 0,
    },

    sundayDays: {
      type: Number,
      default: 0,
    },

    payableDays: {
      type: Number,
      default: 0,
    },

    attendanceSalary: {
      type: Number,
      default: 0,
    },

    overtimeHours: {
      type: Number,
      default: 0,
    },

    overtimeAmount: {
      type: Number,
      default: 0,
    },

    advance: {
      type: Number,
      default: 0,
    },

    food: {
      type: Number,
      default: 0,
    },

    stay: {
      type: Number,
      default: 0,
    },

    grossSalary: {
      type: Number,
      default: 0,
    },

    netPayable: {
      type: Number,
      default: 0,
    },

    bankName: String,
    accountNumber: String,
    ifscCode: String,
    designation: String,
    companyName: String,

    generatedDate: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

PayrollSchema.index(
  {
    empId: 1,
    month: 1,
  },
  {
    unique: true,
  }
);

module.exports = mongoose.model("Payroll", PayrollSchema);