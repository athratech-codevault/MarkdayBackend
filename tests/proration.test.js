const test=require('node:test');const assert=require('node:assert/strict');const prorate=require('../utils/calculateProration');
const start=new Date('2026-01-01T00:00:00Z'),end=new Date('2026-01-31T00:00:00Z'),now=new Date('2026-01-16T00:00:00Z');
test('half period and GST',()=>assert.equal(prorate({rate:49,quantity:1,start,end,now,taxPercent:18}).totalAmount,28.91));
test('multiple seats',()=>assert.equal(prorate({rate:49,quantity:5,start,end,now}).subtotal,122.5));
test('expired period rejected',()=>assert.throws(()=>prorate({rate:49,quantity:1,start,end,now:end})));
test('invalid quantity rejected',()=>assert.throws(()=>prorate({rate:49,quantity:0,start,end,now})));
test('annual rate prorated',()=>assert.equal(prorate({rate:490,quantity:2,start,end,now}).subtotal,490));
