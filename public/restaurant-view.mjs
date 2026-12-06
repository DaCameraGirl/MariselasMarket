import { html, btn, usd, attr, link, underConstruction } from './views.mjs';
import { currentQuote, orderTotal, compareCookAndOrder } from './cook-order.mjs';

const stamp=value=>html(new Date(value).toLocaleString());
const quoteKey=quote=>JSON.stringify([quote.provider,quote.restaurantId,quote.method,quote.retrievedAt,quote.packs.map(row=>[row.id,row.qty])]);
const pair=(key,value)=>'<dt>'+html(key)+'</dt><dd>'+(value===null?'Unavailable':usd(value))+'</dd>';
const external=(href,label)=>'<a class="text-link" href="'+html(href)+'" target="_blank" rel="noopener">'+html(label)+' ↗</a>';
function manualComparison(comparison, canEdit) {
  const difference = comparison ? comparison.order - comparison.cook : 0;
  return '<section class="panel results"><div class="strip"><h2>Compare your own prices</h2>'
    + (canEdit ? btn(comparison ? 'Edit comparison' : 'Enter prices', 'meal-cost-compare', 'primary') : '') + '</div>'
    + (comparison ? '<p><strong>' + html(comparison.name) + '</strong> · ' + comparison.portions + ' servings</p>'
      + '<dl class="facts">'
      + pair('Cook at home', comparison.cook) + pair('Cooking cost per serving', Math.round(comparison.cook / comparison.portions))
      + pair('Order out', comparison.order) + pair('Order cost per serving', Math.round(comparison.order / comparison.portions))
      + '</dl><p class="info">' + (difference === 0 ? 'Both options have the same total.'
        : (difference > 0 ? 'Cooking' : 'Ordering') + ' costs ' + usd(Math.abs(difference)) + ' less.') + '</p>'
      + '<p class="micro muted">Based on the totals you entered.</p>'
      + (canEdit ? '<div class="actions">' + btn('Plan this order', 'meal-cost-plan', 'small')
        + btn('Clear comparison', 'meal-cost-clear', 'small quiet') + '</div>' : '')
      : '<p class="muted">Use ingredient costs and a pickup or delivery total for the same number of servings.</p>')
    + '</section>';
}

export function cookOrOrder({status,offers,result,cook,comparison,error,zip,favorites,orders,signedIn,busy,canEdit}) {
  const freshQuotes=freshDiningQuotes(result);
  const restaurants=offers?.restaurants.filter(row=>currentQuote(row))??[];
  const dining=compareCookAndOrder(cook,freshQuotes);
  const connections = status?.providers ?? [];
  const liveUnavailable = connections.length > 0 && !connections.some(row => row.enabled);
  return '<div class="page-head"><div><h1>Cook or Order</h1><p class="muted">Compare the cost of cooking at home with nearby pickup and delivery.</p></div>'
    +'<div class="actions">'+btn(busy?'Checking restaurants…':'Find restaurants','dining-search','primary',busy?'disabled':'')
    +btn('Price a home recipe','cook-price')+(canEdit?btn('Plan a restaurant meal','restaurant-plan'):'')+'</div></div>'
    +(error?'<p class="info warn">'+html(error)+'</p>':'')
    +(liveUnavailable ? underConstruction('Live restaurant search and checkout', 'You can compare your own prices, plan meals and record orders.')
      : connections.length && !connections.some(row => row.enabled && row.checkout)
        ? underConstruction('Restaurant checkout', 'You can review available quotes and plan meals.') : '')
    +manualComparison(comparison, canEdit)
    +'<div class="budget-grid"><section class="panel"><h2>Cook at home</h2>'
    +(cook?'<p><strong>'+html(cook.name)+'</strong> · '+cook.servings+' servings</p><p class="micro muted">'
        +html(cook.pantry?'Additional groceries after pantry deductions':'All recipe ingredients')+'</p><p class="results">'
        +(cook.verified?'Estimated ingredient checkout '+usd(cook.total):'Verified checkout cost unavailable')+'</p>'
        +(cook.open?link('Review ingredient offers','basket','small'):''):'<p class="muted">Choose a recipe and review current local grocery matches.</p>')
    +'</section><section class="panel"><h2>Order nearby</h2><p class="muted">'+(zip?'Shopping ZIP '+html(zip):'Set your shopping ZIP')
    +'</p>'+(dining.options.length&&cook?.verified&&freshQuotes.some(row=>row.verifiedCheckout)
      ?'<p class="info">Lowest complete total in this comparison: '+html(dining.options[0].merchant??'Cook at home')
        +' · '+html(dining.options[0].type)+' · '+usd(dining.options[0].total)+'</p>'
      :'<p class="muted">'+(status?.providers.length && status.providers.every(row=>!row.enabled)
        ?'Live restaurant quotes are unavailable. You can compare totals from a menu or checkout above.'
        :'Live comparisons need verified checkout amounts for both choices.')+'</p>')+'</section></div>'
    +(offers?'<section class="panel results"><h2>Nearby results</h2>'+(restaurants.length?'<ul class="row-list">'+restaurants.map(row=>
      '<li class="list-row"><div class="detail"><strong>'+html(row.name)+'</strong><p class="micro muted">'
      +html([row.category,row.address,row.methods.join(' / '),row.providerName].filter(Boolean).join(' · '))+'</p>'
      +'<p class="micro muted">Availability retrieved '+stamp(row.retrievedAt)+'</p>'+external(row.sourceUrl,'Provider source')
      +'</div><div class="actions">'+btn('Compare meals','dining-quote','small soft',attr('id',row.provider+':'+row.id))
      +(canEdit?btn(favorites.some(item=>item.id===row.id&&item.provider===row.provider)?'♥ Favorite':'♡ Favorite','dining-favorite','small',
        attr('id',row.provider+':'+row.id)):'')+'</div></li>').join('')+'</ul>'
      :'<p class="muted">No authorized restaurants were returned for this location and search.</p>')+'</section>':'')
    +(result?'<section class="panel results"><h2>'+html(result.merchant.name)+'</h2>'
      +(result.unavailable?'<p class="info warn">Some restaurant services were unavailable.</p>':'')
      +(freshQuotes.length?'<div class="recipe-grid results">'+freshQuotes.map(quote=>'<article class="recipe-card">'
        +'<span class="eyebrow">'+html(quote.method)+' · '+html(quote.providerName)+'</span><h3>'+quote.servings+' portions</h3>'
        +'<p class="micro muted">'+quote.extra+' planned extra portion(s) · ZIP '+html(quote.zip)+'</p>'
        +'<ul class="row-list">'+quote.packs.map(row=>'<li>'+row.qty+' × '+html(row.name)+'</li>').join('')+'</ul>'
        +'<dl class="facts">'+pair('Food subtotal',quote.cost.subtotal)+pair('Tax',quote.cost.tax)+pair('Delivery fee',quote.cost.delivery)
        +pair('Service charges',quote.cost.service)+pair('Other charges',quote.cost.other)+pair('Selected tip',quote.cost.tip)
        +pair('Applicable discount',quote.cost.discount)+'</dl>'
        +(quote.discountTerms?'<p class="micro muted">'+html(quote.discountTerms)+'</p>':'')
        +'<strong>'+(quote.verifiedCheckout?'Verified checkout quote '+usd(orderTotal(quote.cost)):'Verified checkout unavailable')+'</strong>'
        +'<p class="micro muted">Retrieved '+stamp(quote.retrievedAt)+' · Expires '+stamp(quote.expiresAt)+'</p>'
        +'<div class="actions">'+external(quote.sourceUrl,'Provider source')+(canEdit?btn('Add to meal plan','restaurant-from-quote','small',attr('quote',quoteKey(quote))):'')
        +(quote.handoff?btn('Review provider checkout','dining-checkout','small soft',attr('quote',quoteKey(quote))):'')+'</div></article>').join('')
        +'</div>':'<p class="muted">Current quotes are unavailable for the requested meal size.</p>')
      +(result.methods.some(row=>row.menu.length)?'<details class="results"><summary>Verified menu and bundle terms</summary><ul class="row-list">'
        +result.methods.flatMap(row=>row.menu.filter(offer=>currentQuote(offer)).map(offer=>'<li class="list-row"><div class="detail"><strong>'
        +html(offer.name)+'</strong><p class="micro muted">'+html(row.method+' · '+offer.category+' · serves '+offer.serves)
        +(offer.membersOnly?' · Loyalty membership required':'')+' · Purchase limit '+offer.max+'</p>'
        +(offer.terms?'<p class="micro muted">'+html(offer.terms)+'</p>':'')+external(offer.sourceUrl,'Menu source')
        +'</div><span>'+usd(offer.priceCents)+'</span></li>')).join('')+'</ul></details>':'')+'</section>':'')
    +'<div class="budget-grid results"><section class="panel"><h2>Favorite restaurants</h2>'
    +(favorites.length?'<ul class="row-list">'+favorites.map(row=>'<li class="list-row"><span class="detail">'+html(row.name)
      +'<br><span class="micro muted">'+html(row.address??'')+'</span></span>'+ (canEdit?btn('Remove','dining-unfavorite','small',attr('id',row.provider+':'+row.id)):'')+'</li>').join('')+'</ul>'
      :'<p class="muted">Save a restaurant from a verified search.</p>')+'</section><section class="panel"><div class="strip"><h2>Order history</h2>'
    +(canEdit?btn('Record order','dining-record','small'):'')+'</div>'
    +(orders.length?'<ul class="row-list">'+orders.slice(0,12).map(row=>'<li class="list-row"><span class="detail">'+html(row.store)
      +'<br><span class="micro muted">'+html(row.date+' · '+(row.method??'Restaurant'))+'</span></span><strong>'+usd(row.total)+'</strong></li>').join('')
      +'</ul><p class="muted micro">Recorded restaurant spending '+usd(orders.reduce((sum,row)=>sum+row.total,0))+'</p>'
      :'<p class="muted">Confirmed receipts appear here and in household spending.</p>')+link('Food spending','budget','small')+'</section></div>'
    +'<section class="panel results"><h2>Restaurant connections</h2><ul class="row-list">'+(status?.providers??[]).map(row=>
      '<li class="list-row"><div class="detail"><strong>'+html(row.name)+'</strong><p class="micro muted">'
      +html(row.authorization+' · '+row.health.state)+(row.health.lastSuccess?' · Last successful retrieval '+stamp(row.health.lastSuccess):'')+'</p>'
      +'</div>'+(row.accountLink&&signedIn?btn(status.linked.includes(row.id)?'Disconnect':'Link account',
        status.linked.includes(row.id)?'dining-unlink':'dining-link','small',attr('id',row.id)):'')+'</li>').join('')
    +'</ul></section>';
}
export function findDiningQuote(result,key) { return freshDiningQuotes(result).find(quote=>quoteKey(quote)===key); }
export function freshDiningQuotes(result) {
  return (result?.methods??[]).flatMap(row=>row.quotes).filter(quote=>currentQuote(quote)).sort((a,b)=>
    Number(!a.verifiedCheckout)-Number(!b.verifiedCheckout)||(a.total??Number.MAX_SAFE_INTEGER)-(b.total??Number.MAX_SAFE_INTEGER));
}
