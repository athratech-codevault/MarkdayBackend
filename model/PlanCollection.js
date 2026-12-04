const mongoose = require("mongoose");

const planSchema = new mongoose.Schema(
{
    name:{
        type:String,
        required:true,
        unique:true
    },

    monthlyPrice:{
        type:Number,
        required:true
    },

    yearlyPrice:{
        type:Number,
        required:true
    },

    employeeLimit:{
        type:Number,
        required:true
    },

    features:{
        attendance:{
            type:Boolean,
            default:true
        },

        employeeManagement:{
            type:Boolean,
            default:true
        },

        leaveManagement:{
            type:Boolean,
            default:true
        },

        payroll:{
            type:Boolean,
            default:false
        },

        gpsTracking:{
            type:Boolean,
            default:false
        },

        selfieAttendance:{
            type:Boolean,
            default:false
        },

        reports:{
            type:Boolean,
            default:false
        },

        multiBranch:{
            type:Boolean,
            default:false
        },

        apiAccess:{
            type:Boolean,
            default:false
        }
    },

    status:{
        type:String,
        enum:[
            "active",
            "inactive"
        ],
        default:"active"
    }
},
{
    timestamps:true
});

module.exports =
mongoose.model(
    "Plan",
    planSchema
);