import { isCents } from './pricing.mjs';

const centsFields = ['subtotal','tax','delivery','service','other','tip','discount'];
export function orderTotal(cost) {
  if (!cost || !centsFields.every(key => isCents(cost[key]))) return null;
  if (cost.discount > cost.subtotal) return null;
  const total = cost.subtotal + cost.tax + cost.delivery + cost.service + cost.other + cost.tip - cost.discount;
  return Number.isSafeInteger(total) ? total : null;
}
export const currentQuote = (quote, now=Date.now()) => {
  const captured=Date.parse(quote?.retrievedAt), expires=Date.parse(quote?.expiresAt);
  return Number.isFinite(captured)&&Number.isFinite(expires)&&captured<=now+30_000
    && now-captured<=10*60_000&&expires>now;
};
export function restaurantCartOptions(menu, servings, { leftovers = 0, now=Date.now(), members = false, maxCandidates = 3 }={}) {
  const target=servings+leftovers;
  if (!Number.isInteger(target)||target<1||target>120) return [];
  const eligible=menu.filter(line=>line.available===true&&Number.isInteger(line.serves)&&line.serves>0&&line.serves<=60
    && Number.isInteger(line.max)&&line.max>0&&line.max<=100&&isCents(line.priceCents)
    && currentQuote(line,now) && (!line.membersOnly||members));
  if(!eligible.length) return [];
  const cap=target+Math.max(...eligible.map(line=>line.serves))-1;
  let rows=new Map([[0,[{packs:[],portions:0,menuSubtotal:0}]]]);
  for(const offer of eligible) {
    const next=new Map(rows);
    for(const [count,options] of rows) {
      for(let qty=1;qty<=offer.max&&count+qty*offer.serves<=cap;qty++){
        const portions=count+qty*offer.serves;
        const candidates=options.map(option=>({portions,menuSubtotal:option.menuSubtotal+qty*offer.priceCents,
          packs:[...option.packs,{id:offer.id,name:offer.name,qty,serves:offer.serves}]}));
        next.set(portions,[...(next.get(portions)??[]),...candidates]
          .sort((a,b)=>a.menuSubtotal-b.menuSubtotal||a.packs.length-b.packs.length).slice(0,maxCandidates));
      }
    }
    rows=next;
  }
  return [...rows.entries()].filter(([portions])=>portions>=target).flatMap(([,options])=>options)
    .sort((a,b)=>a.menuSubtotal-b.menuSubtotal||a.portions-b.portions||a.packs.length-b.packs.length)
    .slice(0,maxCandidates).map(option=>({...option,extra:option.portions-servings}));
}
export function compareCookAndOrder(cook, quotes, now=Date.now()) {
  const valid=quotes.filter(quote=>currentQuote(quote,now));
  const options=[...(cook?.verified&&typeof cook.total==='number'?[{ type:'Cook',total:cook.total }]:[]),
    ...valid.filter(quote=>orderTotal(quote.cost)!==null && quote.verifiedCheckout)
      .map(quote=>({type:quote.method,total:orderTotal(quote.cost), merchant:quote.restaurant}))];
  return { options:options.sort((a,b)=>a.total-b.total), incomplete:valid.some(quote=>orderTotal(quote.cost)===null||!quote.verifiedCheckout) };
}
