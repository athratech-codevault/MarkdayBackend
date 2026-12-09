const test = require('node:test');
const assert = require('node:assert/strict');
const price = require('../utils/calculatePlanPricing');
const plan = {name:'Growth',status:'active',currency:'INR',pricingType:'base_plus_employee',monthlyPrice:999,yearlyPrice:9990,monthlyPricePerEmployee:49,yearlyPricePerEmployee:490,minEmployees:1,employeeLimit:100,includedSeats:1};
test('included seat and GST',()=>{const q=price({plan,employeeCount:20,billingCycle:'monthly',taxPercent:18});assert.equal(q.chargeableSeats,19);assert.equal(q.totalAmount,2277.4);});
test('one included seat',()=>assert.equal(price({plan,employeeCount:1,billingCycle:'monthly'}).totalAmount,999));
test('yearly rate',()=>assert.equal(price({plan,employeeCount:2,billingCycle:'yearly'}).totalAmount,10480));
test('capacity rejected',()=>assert.throws(()=>price({plan,employeeCount:101,billingCycle:'monthly'})));
test('tampered amount rejected',()=>assert.throws(()=>price({plan,employeeCount:20,billingCycle:'monthly',expectedAmount:1})));
