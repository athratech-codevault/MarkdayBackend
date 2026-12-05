const express = require('express');
const crypto = require('crypto');
const axios = require('axios');
const mongoose = require('mongoose');
const router = express.Router();
const Company = require('../model/Company');
const Plan = require('../model/PlanCollection');
const Order = require('../model/Order');
const Subscription = require('../model/Subscription');
const Payment = require('../model/Payment');
const Invoice = require('../model/Invoice');
const {protect} = require('../middleware/auth');
const fail = (status,message) => Object.assign(new Error(message),{status});
const wrap = fn => async(req,res)=>{try {await fn(req,res);} catch(e){console.error('Billing error:',e.code || e.status || e.name);res.status(e.status || 500).json({success:false,message:e.status?e.message:'Billing operation failed; retry safely'});}};
const cf = () => {
 if (!process.env.CASHFREE_APP_ID || !process.env.CASHFREE_SECRET_KEY) throw fail(503,'Payment gateway not configured');
 return axios.create({baseURL:process.env.NODE_ENV==='production'?'https://api.cashfree.com/pg':'https://sandbox.cashfree.com/pg',timeout:15000,headers:{'x-client-id':process.env.CASHFREE_APP_ID,'x-client-secret':process.env.CASHFREE_SECRET_KEY,'x-api-version':'2023-08-01'}});
};
const owner = async(req,id)=>{
 if (!mongoose.isValidObjectId(id) || String(req.companyId)!==String(id)) throw fail(403,'Access denied');
 const company=await Company.findOne({_id:id,ownerId:req.user._id,status:'active',isDeleted:{$ne:true}});
 if(!company) throw fail(403,'Company owner required'); return company;
};
const cents = n => Math.round(Number(n)*100);
router.post('/create-order',protect,wrap(async(req,res)=>{
 const {companyId,planId,billingCycle='monthly'}=req.body;
 const company=await owner(req,companyId);
 if(!mongoose.isValidObjectId(planId)||!['monthly','yearly'].includes(billingCycle)) throw fail(400,'Invalid plan or billing cycle');
 const key=req.get('Idempotency-Key');
 if(!key || !/^[a-zA-Z0-9_-]{16,100}$/.test(key)) throw fail(400,'Idempotency-Key required (16–100 characters)');
 const scoped=crypto.createHash('sha256').update(`${companyId}:${key}`).digest('hex');
 let order=await Order.findOne({idempotencyKey:scoped});
 if(!order){
 const plan=await Plan.findOne({_id:planId,status:'active'});
 if(!plan || /^(custom|enterprise|customer)$/i.test(plan.name)) throw fail(400,'Plan unavailable for online purchase');
 const amount=billingCycle==='yearly'?plan.yearlyPrice:plan.monthlyPrice;
 if(!Number.isFinite(amount)||amount<=0||cents(amount)/100!==amount) throw fail(400,'Invalid paid plan amount');
 try {order=await Order.create({companyId,planId,billingCycle,amount,planName:plan.name,gateway:'cashfree',idempotencyKey:scoped});} catch(e){if(e.code!==11000)throw e;order=await Order.findOne({idempotencyKey:scoped});if(!order)throw e;}
 }
 if(String(order.planId)!==String(planId)||order.billingCycle!==billingCycle) throw fail(409,'Idempotency key already used for another selection');
 if(order.status==='SUCCESS') return res.json({success:true,orderId:order.id,status:order.status});
 if(!order.paymentSessionId){
 const api=cf(); const id=order.id; let data;
 try {({data}=await api.get(`/orders/${id}`));} catch(e){if(e.response?.status!==404)throw e;({data}=await api.post('/orders',{order_id:id,order_amount:order.amount,order_currency:'INR',customer_details:{customer_id:company.id,customer_name:company.companyName,customer_email:company.email,customer_phone:company.phone}},{headers:{'x-idempotency-key':`${id.slice(0,8)}-${id.slice(8,12)}-4${id.slice(13,16)}-a${id.slice(17,20)}-${id.slice(12,24)}`}}));}
 if(data.order_id!==id || cents(data.order_amount)!==cents(order.amount)||data.order_currency!=='INR')throw fail(409,'Gateway order mismatch');
 await Order.updateOne({_id:id,status:{$in:['CREATED','PENDING']}},{$set:{gatewayOrderId:id,paymentSessionId:data.payment_session_id,status:'PENDING'}});order=await Order.findById(id);
 }
 res.status(201).json({success:true,orderId:order.id,payment_session_id:order.paymentSessionId,status:order.status});
}));
async function reconcile(order){
 if(order.status==='SUCCESS')return order;
 const api=cf();const {data:remote}=await api.get(`/orders/${order.id}`);
 if(remote.order_status!=='PAID')return order;
 if(remote.order_id!==order.id||remote.order_currency!=='INR'||cents(remote.order_amount)!==cents(order.amount))throw fail(409,'Gateway order mismatch');
 const {data:payments}=await api.get(`/orders/${order.id}/payments`);
 const paid=payments.find(p=>p.payment_status==='SUCCESS'&&p.payment_currency==='INR'&&cents(p.payment_amount)===cents(order.amount)&&p.cf_payment_id);
 if(!paid)throw fail(409,'Verified payment not available');
 const session=await mongoose.startSession();
 try {await session.withTransaction(async()=>{
 const current=await Order.findById(order.id).session(session);if(current.status==='SUCCESS')return;
 const company=await Company.findOne({_id:current.companyId,status:'active',isDeleted:{$ne:true}}).session(session);if(!company)throw fail(409,'Company unavailable; manual reconciliation required');
 const plan=await Plan.findById(current.planId).session(session);if(!plan)throw fail(409,'Plan unavailable; manual reconciliation required');
 const startDate=new Date();const endDate=new Date(startDate);const day=endDate.getUTCDate();endDate.setUTCDate(1);endDate.setUTCMonth(endDate.getUTCMonth()+(current.billingCycle==='yearly'?12:1));const last=new Date(Date.UTC(endDate.getUTCFullYear(),endDate.getUTCMonth()+1,0)).getUTCDate();endDate.setUTCDate(Math.min(day,last));
 await Subscription.updateMany({companyId:company.id,status:{$in:['active','expiring','pending']}},{$set:{status:'expired'}},{session});
 const [subscription]=await Subscription.create([{companyId:company.id,planId:plan.id,billingCycle:current.billingCycle,amount:current.amount,startDate,endDate,nextBillingDate:endDate,status:'active',paymentStatus:'paid',gateway:'cashfree',source:'SIGNUP'}],{session});
 company.subscriptionStatus='active';company.subscriptionStart=startDate;company.subscriptionEnd=endDate;company.planType=plan.name;await company.save({session});
 const transactionId=String(paid.cf_payment_id);
 await Payment.create([{orderId:current.id,companyId:company.id,subscriptionId:subscription.id,amount:current.amount,paymentGateway:'cashfree',transactionId,paymentStatus:'paid',paidAt:startDate}],{session});
 const [invoice]=await Invoice.create([{companyId:company.id,subscriptionId:subscription.id,invoiceNumber:`INV-${current.id}`,planName:current.planName||plan.name,billingCycle:current.billingCycle,amount:current.amount,totalAmount:current.amount,paymentStatus:'paid',paymentMethod:'cashfree',transactionId,paidAt:startDate}],{session});
 current.status='SUCCESS';current.subscriptionId=subscription.id;current.invoiceId=invoice.id;await current.save({session});
 });}finally{await session.endSession();}
 return Order.findById(order.id);
}
router.post('/webhook',wrap(async(req,res)=>{
 const timestamp=req.get('x-webhook-timestamp');const signature=req.get('x-webhook-signature');
 if(!timestamp||!signature||!req.rawBody||!process.env.CASHFREE_SECRET_KEY)throw fail(401,'Invalid webhook signature');
 const expected=crypto.createHmac('sha256',process.env.CASHFREE_SECRET_KEY).update(timestamp).update(req.rawBody).digest();const actual=Buffer.from(signature,'base64');
 if(actual.length!==expected.length||!crypto.timingSafeEqual(actual,expected))throw fail(401,'Invalid webhook signature');
 if(req.body.type!=='PAYMENT_SUCCESS_WEBHOOK')return res.status(200).send('ignored');
 const id=req.body.data?.order?.order_id;if(!mongoose.isValidObjectId(id))throw fail(400,'Invalid order');
 const order=await Order.findById(id);if(!order)throw fail(404,'Order not found');
 const result=await reconcile(order);if(result.status!=='SUCCESS')throw fail(503,'Payment not yet verified');
 res.json({success:true,message:'Payment processed successfully'});
}));
router.get('/order/:orderId/status',protect,wrap(async(req,res)=>{
 if(!mongoose.isValidObjectId(req.params.orderId))throw fail(400,'Invalid order');
 let order=await Order.findById(req.params.orderId);if(!order)throw fail(404,'Order not found');await owner(req,order.companyId);order=await reconcile(order);
 res.json({success:true,orderId:order.id,status:order.status,paymentStatus:order.status==='SUCCESS'?'paid':'pending',subscriptionId:order.subscriptionId,invoiceId:order.invoiceId});
}));
module.exports=router;
