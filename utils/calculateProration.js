'use strict';
const {toPaise} = require('./calculatePlanPricing');
function prorate({rate,quantity,start,end,now,taxPercent=0}) {
  const a=+new Date(start), b=+new Date(end), t=+new Date(now);
  if (![a,b,t].every(Number.isSafeInteger)||a>=b||t<a||t>=b||!Number.isSafeInteger(quantity)||quantity<1) throw new Error('Invalid proration period or quantity');
  const r=BigInt(toPaise(rate)), duration=BigInt(b-a), remaining=BigInt(b-t);
  const subtotal=(r*BigInt(quantity)*remaining+duration/2n)/duration;
  const bp=BigInt(toPaise(taxPercent));
  if(bp>10000n) throw new Error('Invalid tax');
  const tax=(subtotal*bp+5000n)/10000n;
  if(subtotal+tax>BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Amount exceeds supported range');
  return {subtotal:Number(subtotal)/100,taxAmount:Number(tax)/100,totalAmount:Number(subtotal+tax)/100,remainingMs:Number(remaining),periodMs:Number(duration)};
}
module.exports=prorate;
