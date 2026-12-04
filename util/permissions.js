module.exports = {
  EMPLOYEE: [
    "attendance.mark",
    "attendance.view",

    "leave.apply",
    "leave.view",

    "profile.view",
    "profile.edit",
  ],

  SUPERVISOR: [
    "attendance.mark",
    "attendance.view",
    "attendance.edit",

    "leave.apply",
    "leave.view",
    "leave.approve",
    "leave.reject",

    "team.view",
    "team.manage",

    "task.create",
    "task.assign",
    "task.edit",
    "task.view",
  ],

  HR_ADMIN: [
    "employee.create",
    "employee.view",
    "employee.edit",
    "employee.delete",

    "attendance.view",
    "attendance.edit",

    "leave.view",
    "leave.approve",
    "leave.reject",

    "hiring.create",
    "hiring.view",
    "hiring.approve",
    "hiring.reject",

    "reports.view",
  ],

  COMPANY_ADMIN: ["*"],

  SUPER_ADMIN: ["*"],
};