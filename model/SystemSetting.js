const mongoose = require("mongoose");

const systemSettingSchema = new mongoose.Schema(
  {
    companyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Company",
      required: true,
      unique: true,
    },

    // Subscription Settings
    subscription: {
      currentPlan: {
        type: String,
        default: "FREE",
      },

      employeeLimit: {
        type: Number,
        default: 10,
      },

      features: {
        attendance: {
          type: Boolean,
          default: true,
        },

        leave: {
          type: Boolean,
          default: true,
        },

        hiring: {
          type: Boolean,
          default: false,
        },

        payroll: {
          type: Boolean,
          default: false,
        },
      },
    },

    // Security Settings
    security: {
      otpLogin: {
        type: Boolean,
        default: false,
      },

      maxLoginAttempts: {
        type: Number,
        default: 5,
      },
    },

    // Leave Settings
    leave: {
      paidLeavePerYear: {
        type: Number,
        default: 14,
      },

      sickLeavePerYear: {
        type: Number,
        default: 12,
      },

      approvalRequired: {
        type: Boolean,
        default: true,
      },
    },

    // Attendance Settings
    attendance: {
      gpsRequired: {
        type: Boolean,
        default: true,
      },

      selfieRequired: {
        type: Boolean,
        default: true,
      },

      attendanceRadius: {
        type: Number,
        default: 100,
      },

      multiplePunchAllowed: {
        type: Boolean,
        default: false,
      },
    },

    // Employee Settings
    employee: {
      autoGenerateEmpId: {
        type: Boolean,
        default: true,
      },

      probationPeriodDays: {
        type: Number,
        default: 90,
      },

      allowSelfProfileEdit: {
        type: Boolean,
        default: true,
      },
    },

    // Notification Settings
    notifications: {
      emailEnabled: {
        type: Boolean,
        default: true,
      },

      pushEnabled: {
        type: Boolean,
        default: true,
      },

      smsEnabled: {
        type: Boolean,
        default: false,
      },
    },

    // Role Permissions
    roles: {
      ADMIN: {
        employee: {
          type: Boolean,
          default: true,
        },

        leave: {
          type: Boolean,
          default: true,
        },

        hiring: {
          type: Boolean,
          default: true,
        },

        settings: {
          type: Boolean,
          default: true,
        },
      },

      HR: {
        employee: {
          type: Boolean,
          default: true,
        },

        leave: {
          type: Boolean,
          default: true,
        },

        hiring: {
          type: Boolean,
          default: true,
        },

        settings: {
          type: Boolean,
          default: false,
        },
      },

      TL: {
        employee: {
          type: Boolean,
          default: false,
        },

        leave: {
          type: Boolean,
          default: true,
        },

        hiring: {
          type: Boolean,
          default: false,
        },

        settings: {
          type: Boolean,
          default: false,
        },
      },
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model(
  "SystemSetting",
  systemSettingSchema
);