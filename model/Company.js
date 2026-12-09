const mongoose = require("mongoose");

const companySchema = new mongoose.Schema(
{
    employeeCapacityVersion: {type:Number, default:0, min:0, select:false},
    companyCode:{
        type:String,
        required:true,
        unique:true,
        uppercase:true,
        trim:true
    },

    companyName:{
        type:String,
        required:true,
        trim:true
    },

    email:{
        type:String,
        trim:true,
        lowercase:true
    },

    phone:{
        type:String,
        trim:true
    },

    address:{
        type:String,
        default:""
    },

    website:{
        type:String,
        default:""
    },

    logo:{
        type:String,
        default:""
    },

    ownerId:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"User"
    },
//     financeEmail: {
//   type: String,
//   required: true,
// },

    timezone:{
        type:String,
        default:"Asia/Kolkata"
    },

    attendanceSettings:{
        gpsRequired:{
            type:Boolean,
            default:true
        },

        selfieRequired:{
            type:Boolean,
            default:false
        },

        attendanceRadius:{
            type:Number,
            default:100
        }
    },

    status:{
        type:String,
        enum:[
            "active",
            "inactive",
            "suspended",
            "blocked"
        ],
        default:"active"
    },

    isDeleted:{
        type:Boolean,
        default:false
    },

    subscriptionStatus: String,
    subscriptionStart: Date,
    subscriptionEnd: Date,
    planType: String,
    billingAddress: {country:String,state:String,city:String,postalCode:String},
    purchaserName:String,purchaserEmail:String,purchaserRole:String,
    hrMode:String,hrName:String,hrEmail:String,hrPhone:String,termsAcceptedAt:Date,
    notes:{
        type:String,
        default:""
    }
},
{
    timestamps:true
});



companySchema.index({
    status:1
});

module.exports =
mongoose.model(
    "Company",
    companySchema
);