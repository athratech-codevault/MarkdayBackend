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

    orderId: {type: mongoose.Schema.Types.ObjectId, ref: "Order"},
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

paymentSchema.index({orderId:1}, {unique:true, partialFilterExpression:{orderId:{$type:"objectId"}}});
module.exports =
mongoose.model(
    "Payment",
    paymentSchema
);