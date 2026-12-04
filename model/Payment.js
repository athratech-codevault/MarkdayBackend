const mongoose = require("mongoose");

const paymentSchema = new mongoose.Schema(
{
    companyId:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"Company",
        required:true
    },

    subscriptionId:{
        type:mongoose.Schema.Types.ObjectId,
        ref:"Subscription",
        required:true
    },

    amount:{
        type:Number,
        required:true
    },

    paymentGateway:{
        type:String,
        default:"razorpay"
    },

    transactionId:{
        type:String
    },

    paymentStatus:{
        type:String,
        enum:[
            "pending",
            "paid",
            "failed",
            "refunded"
        ],
        default:"pending"
    },

    paidAt:{
        type:Date
    }
},
{
    timestamps:true
});

module.exports =
mongoose.model(
    "Payment",
    paymentSchema
);