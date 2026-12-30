// Whole cents throughout. Order and cost rates are CNY per unit of original currency.
export function units(value,places=2){
  const [whole,part='']=String(value).split('.');
  return BigInt(whole+part.padEnd(places,'0'));
}
export function amount(cents){
  const digits=(cents<0n?-cents:cents).toString().padStart(3,'0');
  return (cents<0n?'-':'')+digits.slice(0,-2)+'.'+digits.slice(-2);
}
export function yuan(row,cents=units(row.amount)){
  return (cents*units(row.rate,6)+500000n)/1000000n;
}
export function sum(rows,fn){
  return rows.reduce((n,r)=>n+fn(r),0n);
}
export function figures(deal){
  const order=deal.order,entries=deal.entries.filter(e=>!e.removed);
  const receipts=entries.filter(e=>e.kind==='receipt');
  const paid=sum(receipts,e=>units(e.amount));
  // Receipts round per transaction, as in the ledger. Balance is converted from the original currency.
  const received=sum(receipts,e=>yuan(e));
  const expenses=entries.filter(e=>e.kind!=='receipt');
  const cost=sum(expenses,e=>yuan(e)),sales=yuan(order);
  const due=units(order.amount)-paid;
  return {sales,paid,received,due,unpaid:yuan(order,due),cost,profit:order.complete&&expenses.length?sales-cost:null};
}
export function totals(orders){
  const rows=orders.map(figures),covered=rows.filter(r=>r.profit!==null);
  return {sales:sum(rows,r=>r.sales),orders:rows.length,received:sum(rows,r=>r.received),unpaid:sum(rows,r=>r.unpaid),
    covered:covered.length,basis:sum(covered,r=>r.sales),
    profit:covered.length?sum(covered,r=>r.profit):null};
}
