const mongoose = require("mongoose");

const invoiceSchema = new mongoose.Schema(
{
    companyId:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"Company",
        required:true,
        index:true
    },

    subscriptionId:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"Subscription"
    },

    invoiceNumber:{
        type:String,
        required:true,
        unique:true
    },

    type:{
        type:String,
        enum:["purchase","renewal","due"],
        default:"purchase"
    },

    planName:{
        type:String,
        required:true
    },

    billingCycle:{
        type:String,
        enum:["monthly","yearly"],
        required:true
    },

    amount:{
        type:Number,
        required:true,
        default:0
    },

    lateFee:{
        type:Number,
        default:0
    },

    discount:{
        type:Number,
        default:0
    },

    tax:{
        type:Number,
        default:0
    },

    totalAmount:{
        type:Number,
        default:0
    },

    paymentStatus:{
        type:String,
        enum:["pending","paid","failed","overdue"],
        default:"pending"
    },

    paymentMethod:{
        type:String,
        default:""
    },
lateFee: {
    type: Number,
    default: 0
},

totalAmount: {
    type: Number,
    default: 0
},

paymentStatus: {
    type: String,
    enum: ["pending","paid","failed","overdue"],
    default: "pending"
},
    transactionId:{
        type:String,
        default:""
    },

    invoiceDate:{
        type:Date,
        default:Date.now
    },

    dueDate:{
        type:Date
    },

    paidAt:{
        type:Date
    },

    pdfUrl:{
        type:String,
        default:""
    }

},
{
    timestamps:true
});

invoiceSchema.index({
    companyId:1,
    paymentStatus:1
});

module.exports=mongoose.model("Invoice",invoiceSchema);