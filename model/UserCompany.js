const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
{
    companyId:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"Company",
        default:null
    },

    name:{
        type:String,
        required:true,
        trim:true
    },

    email:{
        type:String,
        required:true,
        unique:true,
        lowercase:true,
        trim:true
    },

    phone:{
        type:String,
        trim:true
    },

    password:{
        type:String,
        required:true
    },

    role:{
        type:String,
        enum:[
            "SUPER_ADMIN",
            "COMPANY_ADMIN",
            "HR",
            "SUPERVISOR",
            "EMPLOYEE"
        ],
        default:"EMPLOYEE"
    },

    status:{
        type:String,
        enum:[
            "ACTIVE",
            "INACTIVE",
            "BLOCKED"
        ],
        default:"ACTIVE"
    },

    lastLogin:{
        type:Date
    }
},
{
    timestamps:true
});

module.exports =
mongoose.model(
    "User",
    userSchema
);