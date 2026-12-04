const mongoose = require("mongoose");

const hiringRequestSchema = new mongoose.Schema(
  {
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
      index: true,
    },

    // ==========================
    // REQUEST CREATOR
    // ==========================

    requestedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    requestedByRole: {
      type: String,
      enum: ["ADMIN", "TL"],
      required: true,
    },

    departmentHeadName: String,
    departmentHeadDesignation: String,
    departmentHeadDepartment: String,

    // ==========================
    // POSITION DETAILS
    // ==========================

    department: {
      type: String,
      required: true,
    },

    jobTitle: {
      type: String,
      required: true,
    },

    vacancies: {
      type: Number,
      default: 1,
    },

    employmentType: {
      type: String,
      enum: [
        "FULL_TIME",
        "PART_TIME",
        "CONTRACT",
        "TEMPORARY",
        "INTERN",
      ],
      required: true,
    },

    // ==========================
    // CANDIDATE PROFILE
    // ==========================

    experience: {
      type: String,
    },

    requiredQualification: {
      type: String,
    },

    skills: [
      {
        type: String,
      },
    ],

    // ==========================
    // JOB DESCRIPTION
    // ==========================

    reasonForHiring: {
      type: String,
    },

    jobDescription: {
      type: String,
    },

    // ==========================
    // REQUEST TYPE
    // ==========================

    justificationType: {
      type: String,
      enum: ["NEW_POSITION", "REPLACEMENT"],
      required: true,
    },

    previousEmployeeName: String,

    lastWorkingDay: Date,

    // ==========================
    // BUDGET
    // ==========================

    budgetFrom: Number,

    budgetTo: Number,

    // ==========================
    // PRIORITY
    // ==========================

    priority: {
      type: String,
      enum: ["LOW", "MEDIUM", "HIGH"],
      default: "MEDIUM",
    },

    // ==========================
    // HR REVIEW
    // ==========================

    hrReviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },

    hrReviewedAt: Date,

    hrRemark: {
      type: String,
      default: "",
    },

    // ==========================
    // FINANCE REVIEW
    // ==========================

    sentToFinanceBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },

    sentToFinanceAt: Date,

    financeApproved: {
      type: Boolean,
      default: false,
    },

    financeApprovedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },

    financeApprovedAt: Date,

    financeRejectedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },

    financeRejectedAt: Date,

    financeRemark: {
      type: String,
      default: "",
    },

    // ==========================
    // FINAL APPROVAL
    // ==========================

    finalApprovedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
    },

    finalApprovedAt: Date,

    reviewRemark: {
      type: String,
      default: "",
    },

    // ==========================
    // STATUS
    // ==========================

    status: {
      type: String,
      enum: [
        "PENDING",
        "HR_REVIEW",
        "FINANCE_PENDING",
        "FINANCE_APPROVED",
        "FINANCE_REJECTED",
        "APPROVED",
        "REJECTED",
      ],
      default: "PENDING",
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model(
  "HiringRequest",
  hiringRequestSchema
);