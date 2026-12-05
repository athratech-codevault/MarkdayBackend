const mongoose = require('mongoose');
const schema = new mongoose.Schema({
 companyId:{type:mongoose.Schema.Types.ObjectId,required:true,unique:true},
 tokenHash:{type:String,required:true,unique:true},
 email:{type:String,required:true}, name:{type:String,required:true},
 expiresAt:{type:Date,required:true}, usedAt:Date
},{timestamps:true});
module.exports=mongoose.model('HRInvitation',schema);
