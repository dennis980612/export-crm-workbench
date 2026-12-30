// The rate is cost currency per unit of the quote currency. Quantities and
// prices are scaled by 10^6; keep 12 places until the final cent rounding.
export function convertedCost(qty,unit,extra,fxRate){
  if(typeof fxRate!=='string'||!/^(?:[0-9]{1,12}(?:\.[0-9]{1,8})?|\.[0-9]{1,8})$/.test(fxRate))return null;
  const [whole,fraction='']=fxRate.split('.');
  const rate=BigInt(whole+fraction.padEnd(8,'0'));
  if(!rate||qty<=0n||unit===null||extra===null||unit<0n||extra<0n)return null;
  const amount=qty*unit+extra*1000000n;
  return (amount*100000000n+rate/2n)/rate;
}
