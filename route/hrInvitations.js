const router=require('express').Router();
const crypto=require('crypto');
const bcrypt=require('bcrypt');
const mongoose=require('mongoose');
const Company=require('../model/Company');
const User=require('../model/user');
const Department=require('../model/Department');
const Invitation=require('../model/HRInvitation');
const sendMail=require('../util/sendMail');
const {protect}=require('../middleware/auth');
const attachSubscription=require('../middleware/attachSubscription');
const {registerLimiter}=require('../middleware/rateLimiter');
const hash=t=>crypto.createHash('sha256').update(t).digest('hex');
const fail=(status,message)=>Object.assign(new Error(message),{status});
router.post('/send',registerLimiter,protect,attachSubscription,async(req,res)=>{
 try {
 const company=await Company.findOne({_id:req.companyId,ownerId:req.userId,hrMode:'separate'});
 if(!company) throw fail(403,'Only the company owner may invite the configured HR administrator');
 const email=String(company.hrEmail||'').trim().toLowerCase();
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!company.hrName) throw fail(400,'HR details missing');
 if(await User.exists({companyId:company._id,email})) throw fail(409,'HR account already exists');
 const url=new URL('/hr/setup',process.env.FRONTEND_URL);
 if(url.protocol!=='https:' && !['localhost','127.0.0.1'].includes(url.hostname)) throw fail(500,'Invalid frontend URL');
 const token=crypto.randomBytes(32).toString('hex');
 await Invitation.findOneAndUpdate({companyId:company._id},{$set:{email,name:company.hrName,tokenHash:hash(token),expiresAt:new Date(Date.now()+86400000)},$unset:{usedAt:1}},{upsert:true,runValidators:true});
 url.searchParams.set('token',token);
 await sendMail({to:email,subject:'Set up your Markday HR account',text:`Set your password within 24 hours: ${url.href}`});
 res.json({success:true,message:'HR invitation sent'});
 }catch(e){res.status(e.status||500).json({success:false,message:e.status?e.message:'Invitation could not be sent'});}
});
router.post('/accept',registerLimiter,async(req,res)=>{
 let session;
 try{
 const {token,password,phone}=req.body;
 if(typeof token!=='string'||! /^[a-f0-9]{64}$/.test(token)||typeof password!=='string'||password.length<8||Buffer.byteLength(password)>72||typeof phone!=='string'||!/^\+?[0-9]{10,15}$/.test(phone)) throw fail(400,'Invalid invitation or account details');
 const passwordHash=await bcrypt.hash(password,12);
 session=await mongoose.startSession(); let empId;
 await session.withTransaction(async()=>{
 const inv=await Invitation.findOneAndUpdate({tokenHash:hash(token),usedAt:null,expiresAt:{$gt:new Date()}},{$set:{usedAt:new Date()}},{new:true,session});
 if(!inv) throw fail(400,'Invalid or expired invitation');
 const company=await Company.findOne({_id:inv.companyId,status:'active',isDeleted:{$ne:true},hrMode:'separate'}).session(session);
 if(!company||String(company.hrEmail).toLowerCase()!==inv.email) throw fail(409,'HR configuration changed');
 const sub=await require('../model/Subscription').findOne({companyId:company._id,status:{$in:['active','expiring']},paymentStatus:'paid',endDate:{$gt:new Date()}}).populate('planId').session(session);
 if(!sub?.planId) throw fail(403,'Active subscription required');
 if(await User.countDocuments({companyId:company._id}).session(session)>=sub.planId.employeeLimit) throw fail(403,'Employee limit reached');
 if(await User.exists({$or:[{email:inv.email,companyId:company._id},{phone}]}).session(session)) throw fail(409,'Account already exists');
 const dept=await Department.findOne({companyId:company._id,type:'HR'}).session(session);
 if(!dept) throw fail(409,'HR department missing');
 empId='HR'+crypto.randomBytes(8).toString('hex').toUpperCase();
 await User.create([{companyId:company._id,department:dept._id,name:inv.name,email:inv.email,phone,password:passwordHash,empId,role:'hr_admin',hireDate:new Date()}],{session});
 });
 res.status(201).json({success:true,empId,message:'HR account created'});
 }catch(e){res.status(e.status||(e.code===11000?409:500)).json({success:false,message:e.status?e.message:'HR account setup failed'});}finally{if(session)await session.endSession();}
});
module.exports=router;
