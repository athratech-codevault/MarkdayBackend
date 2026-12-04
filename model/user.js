const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({

    empId: String,
    name: String,
    email: String,
  phone: {
    type: String,
    required: true,
    unique: true
  },
  companyId: {
  type: mongoose.Schema.Types.ObjectId,
  ref: "Company",
  required: true,
  index: true
},
permissions: {
  type: [String],
  default: []
},
department: {
  type: mongoose.Schema.Types.ObjectId,
  ref: "Department",
  required: true,
},
    password: String,
    gender: String,
    dob: String,
  hireDate: { type: Date, required: true },

    shift: String,
    photo: String,
    
    paidLeave: {
    total: {
      type: Number,
      default: 14,
      min: 0
    },
    used: {
      type: Number,
      default: 0,
      min: 0
    }
  },
  fcmToken: {
    type: String,
    default: null
  },
  
  reportingManager: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    default: null
  },
  
  role: {
    type: String,
    enum: ['employee', 'manager', 'admin','hr_admin'],
    default: 'employee'
  },
    profile: { type: mongoose.Schema.ObjectId, ref: 'Profile' }  

});

module.exports = mongoose.model('User', userSchema);
