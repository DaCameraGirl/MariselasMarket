import { days, slots, categories, keyText, round } from './domain.mjs';
import { compareBaskets, promotionFor } from './pricing.mjs';
import { noteRetailers, recentPriceNotes } from './price-notes.mjs';
import { state, library, dateKey, parseDate, addDays, pendingMeals } from './state.mjs';

export const html = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
export const btn = (label, action, style = '', data = '') =>
  '<button type="button" class="btn ' + style + '" data-action="' + action + '" ' + data + '>' + html(label) + '</button>';
export const link = (label, route, style = '') => '<a class="btn ' + style + '" href="#' + route + '">' + html(label) + '</a>';
const heading = (title, description, actions = '') =>
  '<div class="page-head"><div><h1>' + html(title) + '</h1><p class="muted">' + html(description) + '</p></div><div class="actions">' + actions + '</div></div>';
export const options = (values, selected) => values.map(value =>
  '<option' + (String(value) === String(selected) ? ' selected' : '') + '>' + html(value) + '</option>').join('');
export const itemDescription = item => html(item.qty) + ' ' + html(item.unit)
  + (item.brand ? ' · ' + html(item.brand) + (item.generic === false ? ' only' : ' preferred') : '')
  + (item.size ? ' · ' + html(item.size) : '') + (item.upc ? ' · UPC ' + html(item.upc) : '')
  + (item.source?.provider && Number.isFinite(Date.parse(item.source.retrievedAt))
    ? ' · Added from ' + html(item.source.provider) + (item.source.store ? ' at ' + html(item.source.store) : '')
      + ' · checked ' + html(new Date(item.source.retrievedAt).toLocaleString()) : '');
export const attr = (name, value) => 'data-' + name + '="' + html(value) + '"';
export const underConstruction = (feature, detail) =>
  '<p class="info warn"><strong>Under construction</strong> · ' + html(feature) + '. ' + html(detail) + '</p>';
export const usd = cents => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
export const placeLabel = () => state.location ? state.location.city + ', ' + state.location.state + ' ' + state.location.zip : 'Set your shopping location';
const shortDate = key => parseDate(key).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export const weekLabel = key => shortDate(key) + ' – ' + shortDate(addDays(key, 6)) + ', ' + parseDate(addDays(key, 6)).getFullYear();
export function conflicts(meal) {
  const terms = state.household.allergies.split(',').map(keyText).filter(Boolean);
  const tagged = (meal.allergens ?? []).map(keyText);
  const aliases = { dairy: 'milk', eggs: 'egg', peanuts: 'peanut', nuts: 'tree nuts', gluten: 'wheat', soybeans: 'soy' };
  const hits = terms.filter(term => tagged.includes(aliases[term] ?? term)
    || meal.ingredients.some(item => (' ' + keyText(item.name) + ' ').includes(' ' + term + ' ')));
  return [...hits, ...(state.household.diet && !meal.dietary?.includes(state.household.diet) ? [state.household.diet + ' preference'] : [])];
}
function tile(icon, name, description, route) {
  return '<a class="tile" href="#' + route + '"><span class="tile-icon" aria-hidden="true">' + icon + '</span>'
    + '<span class="tile-content"><strong>' + html(name) + '</strong><small>' + html(description) + '</small></span><span aria-hidden="true">→</span></a>';
}

export function home(weekKey, week, list,portions=state.household.size) {
  const upcoming = days.flatMap((day, index) => {
    const found = week.meals.filter(meal => meal.day === index && meal.slot === 'Dinner');
    return found.length ? ['<li><b>' + day + '</b><span>' + found.map(meal => html(meal.name)).join(', ') + '</span></li>'] : [];
  });
  return '<section class="hero"><div class="hero-copy"><h1>Marisela’s <span>Market</span></h1><p>Feeding your family with love.<br>Saving with intelligence.</p>'
    + '<div class="actions">' + link('Plan your week →', 'planner', 'primary') + link('Compare local prices', 'basket', 'secondary')
    + '</div></div><img class="hero-photo" src="/market.webp" width="1440" height="960" fetchpriority="high" alt="Market basket of heirloom tomatoes beside fresh basil, lemons and sourdough"></section>'
    + '<div class="overview"><section><div class="section-head"><h2>Your market</h2></div><div class="stack">'
    + tile('▦', 'Meal planner', week.meals.length ? week.meals.length + ' meals planned this week' : 'Plan meals and school lunches for the whole family.', 'planner')
    + tile('☷', 'Grocery list', list.length ? list.length + ' items on your list' : 'Turn your meals into an aisle-by-aisle list.', 'grocery')
    + tile('◇', 'Pantry', 'Use what you already have at home.', 'pantry')
    + tile('⌕', 'BasketScout', 'Find verified prices from connected local retailers.', 'basket')
    + tile('◇', 'Cook or Order', 'Compare recipe costs with nearby pickup and delivery.', 'cook-order')
    + '</div></section><aside class="panel"><span class="eyebrow">' + html(weekLabel(weekKey)) + '</span><h2>' + html(state.household.name || 'Family table') + '</h2>'
    + '<div class="counts"><span class="pill">' + state.household.size + ' people</span>'
    + (portions!==state.household.size?'<span class="pill">'+html(portions)+' planned portions</span>':'')
    + '<span class="pill">' + week.meals.length + ' planned meals</span></div>'
    + (upcoming.length ? '<ul class="week-peek">' + upcoming.join('') + '</ul>' : '<p class="muted micro">Your planned dinners will appear here.</p>')
    + '<div class="place-row"><strong>Shopping location</strong><p class="muted">' + html(placeLabel()) + '</p><div class="actions">'
    + btn(state.location ? 'Change location' : 'Set ZIP code', 'location', 'small soft') + btn('Household settings', 'household', 'small quiet')
    + '</div></div></aside></div>';
}

export function planner(weekKey, week, account = {},portions=state.household.size) {
  const review = pendingMeals(week);
  return heading('Meal planner', 'Plan breakfast, lunch, school lunches, dinner and snacks.',
    btn('Enter your menu', 'menu', 'primary') + btn('Suggest my week','suggest-menu') + btn('Reusable menus','menu-templates')
      + (account.email ? btn('Meal requests','meal-request') : '') + btn('Month view','month-view') + btn('Household settings', 'household')
      + link('Cook or Order','cook-order'))
    + '<section class="panel"><div class="strip"><div><span class="eyebrow">Week of</span><h2>' + html(weekLabel(weekKey)) + '</h2>'
    + '<p class="muted micro">Default recipe scale: '+html(portions)+' portions</p></div>'
    + '<div class="actions">' + btn('Previous', 'previous', 'small') + btn('This week', 'current', 'small')
    + btn('Next', 'next', 'small') + btn('Duplicate week', 'duplicate', 'small') + '</div></div>'
    + (review.length ? '<p class="info warn">' + review.length + ' meals need ingredient review before they can add groceries. Open the highlighted meals to edit them.</p>' : '')
    + '<div class="calendar">' + days.map((day, index) => {
      const key = addDays(weekKey, index);
      return '<section class="day-card ' + (dateKey(new Date()) === key ? 'today' : '') + '"><header><strong>' + day + '</strong><span class="muted micro">'
      + shortDate(key) + '</span></header>' + slots.map(slot => '<div class="slot"><div class="slot-title">' + slot
        + '<button type="button" class="icon-button" data-action="meal-add" ' + attr('day', index) + ' ' + attr('slot', slot)
        + ' aria-label="Add ' + html(slot) + ' for ' + day + '">+</button></div>'
        + week.meals.filter(meal => meal.day === index && meal.slot === slot).map(meal =>
          '<button type="button" class="meal-button ' + (meal.review || conflicts(meal).length ? 'warn' : '')
          + '" data-action="meal-edit" ' + attr('id', meal.id) + '>' + html(meal.name)
          + (meal.restaurant ? '<br><small>Restaurant · '+html(meal.restaurant.method)+'</small>' : meal.leftover ? '<br><small>Leftovers</small>' : meal.review ? '<br><small>Review ingredients</small>'
            : conflicts(meal).length ? '<br><small>Review preferences</small>' : '') + '</button>').join('') + '</div>').join('')
      + '</section>';
    }).join('') + '</div></section>';
}

export function monthPlanner(monthKey) {
  const month=parseDate(monthKey), offset=(month.getDay()+6)%7, start=addDays(monthKey,-offset);
  const meals=new Map();
  for(const [weekKey,week] of Object.entries(state.weeks)) for(const meal of week.meals){
    const key=addDays(weekKey,meal.day), rows=meals.get(key)??[]; rows.push(meal); meals.set(key,rows);
  }
  const monthName=month.toLocaleDateString('en-US',{month:'long',year:'numeric'});
  return '<div class="month-toolbar"><div><p class="eyebrow">Monthly meal calendar</p><h2>'+html(monthName)+'</h2></div><div class="actions">'
    +btn('Previous month','month-previous','small')+btn('This month','month-current','small')+btn('Next month','month-next','small')+'</div></div>'
    +'<div class="month-weekdays" aria-hidden="true">'+days.map(day=>'<span>'+html(day.slice(0,3))+'</span>').join('')+'</div>'
    +'<div class="month-calendar">'+Array.from({length:42},(_,index)=>{
      const key=addDays(start,index), rows=meals.get(key)??[], outside=key.slice(0,7)!==monthKey.slice(0,7);
      return '<button type="button" class="month-day '+(outside?'outside ':'')+(key===dateKey(new Date())?'today':'')+'" data-action="month-day" data-date="'+html(key)
        +'" aria-label="Open week containing '+html(parseDate(key).toLocaleDateString('en-US',{month:'long',day:'numeric',year:'numeric'}))+'"><strong>'
        +Number(key.slice(8))+'</strong>'+rows.slice(0,3).map(meal=>'<span>'+html(meal.slot+': '+meal.name)+'</span>').join('')
        +(rows.length>3?'<small>+'+(rows.length-3)+' more</small>':'')+'</button>';
    }).join('')+'</div><p class="muted micro month-help">Choose a date to open its planning week.</p>';
}

export function recipePage(filter, favoritesOnly,portions=state.household.size) {
  const all = library().filter(recipe => (!favoritesOnly || state.favorites.includes(recipe.id)) && (!filter || recipe.slot === filter));
  return heading('Recipes', 'Browse meal templates or add a family favorite.',
    btn('Create recipe', 'recipe-add', 'primary') + btn('Import recipe','recipe-import'))
    + '<div class="actions no-print section-head"><label>Meal type<select id="recipe-filter" aria-label="Meal type"><option value="">All meals</option>'
    + options(slots, filter) + '</select></label><label class="check"><input type="checkbox" id="favorite-filter"'
    + (favoritesOnly ? ' checked' : '') + '> Favorites only</label></div>'
    + '<div class="recipe-grid">' + all.map(recipe => {
      const favorite = state.favorites.includes(recipe.id);
      const risks = conflicts(recipe);
      return '<article class="recipe-card"><span class="eyebrow">' + html(recipe.slot) + '</span><h3>' + html(recipe.name) + '</h3>'
        + '<p class="micro muted">' + (recipe.minutes ? recipe.minutes + ' min · ' : '') + html(recipe.complexity ?? 'Simple') + ' · Scales to ' + html(portions) + ' portions</p>'
        + (risks.length ? '<p class="pill warn">Review ' + html(risks.join(', ')) + '</p>' : '')
        + '<div class="actions">' + btn('View recipe', 'recipe-view', 'small soft', attr('id', recipe.id))
        + btn(favorite ? '♥ Saved' : '♡ Favorite', 'favorite', 'small quiet', attr('id', recipe.id) + ' aria-pressed="' + favorite + '"')
        + '</div></article>';
    }).join('') + '</div>' + (!all.length ? '<p class="info">No recipes match these filters.</p>' : '');
}

export function grocery(weekKey, week, list, account = {}) {
  const checked = list.filter(item => week.checked[item.id]).length;
  return heading('Grocery list', weekLabel(weekKey) + ' · ' + checked + ' of ' + list.length + ' checked',
    btn('Add grocery item', 'grocery-add', 'primary') + link('Compare prices', 'basket'))
    + (pendingMeals(week).length ? '<div class="info warn no-print">Some meals still need ingredient review. <a class="text-link" href="#planner">Review meal plan</a></div>' : '')
    + '<section class="panel results"><div class="section-head no-print"><h2>Shopping checklist</h2><div class="actions">'
    + btn('Save a copy', 'save-list', 'small', list.length ? '' : 'disabled')
    + btn('Saved lists', 'saved-lists', 'small') + btn(account.email && ['owner','admin','adult','editor'].includes(account.role) ? 'Private link' : 'Share',
      account.email && ['owner','admin','adult','editor'].includes(account.role) ? 'private-share' : 'share-list', 'small', list.length ? '' : 'disabled')
    + btn('Print', 'print', 'small', list.length ? '' : 'disabled') + '</div></div>'
    + (!list.length ? '<p class="muted">Add items manually or plan meals to create your grocery list.</p>' : categories.map(category => {
      const items = list.filter(item => item.category === category);
      return items.length ? '<section class="item-group"><h3>' + html(category) + '</h3><ul class="row-list">'
        + items.map(item => '<li class="list-row ' + (week.checked[item.id] ? 'done' : '') + '"><input type="checkbox" data-check="grocery" '
          + attr('id', item.id) + ' aria-label="' + html('Mark ' + item.name + ' purchased') + '"' + (week.checked[item.id] ? ' checked' : '')
          + (account.role==='viewer' || ['restricted','shopper'].includes(account.role) && week.assignments?.[item.id]!==account.email ? ' disabled' : '')
          + '><div class="detail"><strong>' + html(item.name) + '</strong><div class="muted micro">' + itemDescription(item)
          + (item.pantryUsed > 0 ? ' · ' + html(item.pantryUsed) + ' ' + html(item.unit) + ' from pantry' : '')
          + (week.assignments?.[item.id] ? ' · Assigned to ' + html(week.assignments[item.id]) : '') + '</div></div>'
          + (['owner','admin','adult','editor'].includes(account.role) ? btn('Assign','assign-shopper','small quiet',attr('id',item.id)) : '')
          + btn('Edit', 'grocery-edit', 'small quiet', attr('id', item.id) + ' aria-label="' + html('Edit ' + item.name) + '"') + '</li>').join('')
        + '</ul></section>' : '';
    }).join('')) + '</section><section class="panel results no-print"><div class="section-head"><h2>Recurring purchases</h2>'
    + btn('Add recurring item', 'recurring-add', 'small') + '</div>'
    + itemRows(state.recurring, 'recurring-edit', 'Recurring items appear on every weekly list.')
    + (Object.values(week.overrides).some(item => item.qty === 0) ? '<div class="actions">'
       + btn('Restore removed items', 'restore-items', 'small quiet') + '</div>' : '') + '</section>';
}

function itemRows(items, action, fallback) {
  return items.length ? '<ul class="row-list">' + items.map(item =>
    '<li class="list-row"><div class="detail"><strong>' + html(item.name) + '</strong><div class="muted micro">'
    + itemDescription(item) + '</div></div>' + btn('Edit', action, 'small quiet',
      attr('id', item.id) + ' aria-label="' + html('Edit ' + item.name) + '"') + '</li>').join('') + '</ul>'
    : '<p class="muted">' + html(fallback) + '</p>';
}
export function pantry(content) {
  return heading('Pantry', 'Organize ingredients, record use, and flag stock or date changes.',
    btn('Add pantry item', 'pantry-add', 'primary')) + content;
}

export const offerKey = offer => JSON.stringify([offer.storeKey, offer.offerId ?? offer.productId, offer.lineId, offer.method]);
export function basketPlan(list, market) {
  const remaining = market.prices?.search ?? list.filter(item => !market.checked[item.id]);
  const data = market.prices;
  const expiry = data && Date.now() - data.time > 15 * 60_000;
  const comparison = data && !expiry ? compareBaskets(remaining,
    data.offers.filter(offer => market.approved.has(offerKey(offer))), {
      maxStops: state.maxStops, stopCostCents: state.stopCost, mileCents: state.mileCents,
      pickupFeeCents: state.pickupFeeCents, deliveryFeeCents: state.deliveryFeeCents,
      memberships: state.memberships, joinMemberships: state.joinMemberships, bulk: state.bulk, clipped: state.clipped,
      minimumSavings: state.minimumSavings, averageMph: state.averageMph, stopMinutes: state.stopMinutes,
    }) : null;
  return { remaining, data, expiry, comparison };
}
export function basket(list, market) {
  const { remaining, data, expiry, comparison } = basketPlan(list, market);
  const status = market.discovery?.status ?? market.status;
  const { groceryPrices, storeDiscovery, shoppingHandoff } = market.availability ?? {};
  return heading('BasketScout', 'Compare verified local grocery offers and see what your basket would cost.',
    btn('Search a product', 'product-search','primary') + btn('Add single item', 'grocery-add') + link('Review grocery list', 'grocery'))
    + (groceryPrices === false ? underConstruction('Live grocery prices', 'You can still make, share and print your grocery list.') : '')
    + priceNotesPanel(list)
    + '<div class="overview"><div class="stack"><section class="panel"><div class="section-head"><div><h2>Price your basket</h2><p class="muted">'
    + (data?.search ? html(data.context?.label ?? ('Product search · ' + remaining[0].name)) : remaining.length + ' unchecked grocery items') + '</p></div>' + btn(market.pricing ? 'Checking retailers…' : 'Find live prices', 'prices', 'primary',
      market.pricing || !list.some(item=>!market.checked[item.id]) ? 'disabled' : '') + '</div>'
    + (!state.location ? '<p class="info">Set your ZIP code to check which stores serve your area.</p>' : '')
    + (data && expiry ? '<p class="info warn">These quotes have expired. Refresh live prices to compare baskets.</p>' : '')
    + (data && !expiry ? '<p class="info">' + html(data.summary) + (data.offers.length
      ? '. Review product matches before comparing baskets.' : '') + '</p>'
        + (!data.verifiedCrossRetailer ? '<p class="muted micro">Cross-retailer live comparison is unverified. It requires current authorized quotes from at least two independent retailers.</p>' : '') : '')
    + (remaining.length && data && !expiry ? remaining.map(item => {
      const now = Date.now();
      const offers = data.offers.filter(offer => offer.lineId === item.id && now - Date.parse(offer.retrievedAt) <= 15 * 60_000);
      return '<section class="item-group"><h3>' + html(item.name) + '</h3><p class="micro muted">' + itemDescription(item) + '</p>'
        + (offers.length ? '<ul class="row-list">' + offers.map(offer => '<li class="list-row"><input type="checkbox" data-check="offer" '
          + attr('id', offerKey(offer)) + ' aria-label="' + html('Use ' + offer.name + ' from ' + offer.store.name) + '"'
          + (market.approved.has(offerKey(offer)) ? ' checked' : '') + (offer.available === true ? '' : ' disabled') + '><div class="detail">'
          + (offer.url ? '<a class="text-link" href="' + html(offer.url) + '" target="_blank" rel="noopener">' + html(offer.name) + '</a>'
            : '<strong>' + html(offer.name) + '</strong>') + '<div class="micro muted">' + html([offer.brand, offer.size,
            offer.retailer, offer.store.name, offer.store.address, offer.method, 'ZIP ' + offer.zip].filter(Boolean).join(' · ')) + '</div>'
          + '<div class="micro muted">Product ' + html(offer.productId) + (offer.upc ? ' · UPC ' + html(offer.upc) : '')
          + (offer.gtin ? ' · GTIN ' + html(offer.gtin) : '') + ' · Checked ' + html(new Date(offer.retrievedAt).toLocaleString())
          + (offer.membershipRequired ? ' · Membership price' : '') + ' · ' + html(offer.availabilityStatus
            ?? (offer.available === true ? 'Available' : 'Availability not confirmed')) + '</div>'
          + (offer.source ? '<div class="micro muted">Source: ' + html(offer.source) + '</div>' : '')
          + (offer.previousObservation ? '<div class="micro muted">Previous permitted observation '
            + usd(offer.previousObservation.cents) + ' · ' + html(new Date(offer.previousObservation.captured).toLocaleString()) + '</div>' : '')
          + (promotionFor(offer.promotion, offer.priceCents, now, state.memberships.includes(offer.retailerId))?.label
            ? '<div class="micro muted">' + html(promotionFor(offer.promotion, offer.priceCents, now, state.memberships.includes(offer.retailerId)).label) + '</div>' : '')
          + '</div><div class="price">'
          + usd(offer.priceCents) + (offer.unitPriceDisplay ? '<div class="micro muted">' + html(offer.unitPriceDisplay) + '</div>' : '')
          + '</div></li>').join('') + '</ul>' : '<p class="muted micro">' + html(data.coverage[item.id] ?? 'Price unavailable') + '</p>')
        + '</section>';
    }).join('') : '') + '</section>'
    + (comparison?.options.length ? comparisonPanel(comparison, data?.context?.budget ?? market.targetBudget) : '')
    + '</div><aside class="stack"><section class="panel"><h2>Shopping area</h2><p class="muted">' + html(placeLabel())
    + ' · ' + state.radius + ' miles</p><div class="actions results">' + btn('Change location', 'location', 'small')
    + btn(market.discovering ? 'Finding stores…' : 'Find nearby stores', 'discover', 'small soft', market.discovering ? 'disabled' : '')
    + btn('Trip settings', 'optimizer', 'small quiet') + link('Warehouse comparison','warehouse','small') + '</div>'
    + (storeDiscovery === false ? underConstruction('Nearby store lookup', 'ZIP and trip settings can still be saved.') : '')
    + (market.discovery ? localStores(market.discovery) : '') + '</section><section class="panel"><h2>Retailer connections</h2><ul class="row-list">'
    + Object.entries(status).map(([name, value]) => '<li class="list-row"><span class="detail"><strong>' + html(name)
      + '</strong><span class="muted micro"> · ' + html(value) + '</span></span></li>').join('')
    + '</ul><div class="actions">' + link('Integration dashboard', 'integrations', 'small')
    + (status.Instacart === 'Shopping handoff enabled' ? btn('Send list to Instacart', 'instacart', 'small soft', !remaining.length ? 'disabled' : '') : '')
    + '</div>'
    + (shoppingHandoff === false ? underConstruction('Instacart shopping handoff', 'Use Share on your grocery list to take it with you.') : '')
    + (market.instacart ? '<p class="results"><a class="text-link" href="' + html(market.instacart) + '" target="_blank" rel="noopener">Open your Instacart list →</a></p>' : '')
    + '</section></aside></div>';
}

function priceNotesPanel(list) {
  const notes = state.priceNotes ?? [];
  const current = state.location ? recentPriceNotes(notes, list, state.location.zip) : [];
  const groups = list.map(item => {
    const sizes = new Map();
    for (const note of current.filter(row => row.lineId === item.id)) {
      const key = keyText(note.size);
      if (!sizes.has(key)) sizes.set(key, { label: note.size, offers: [] });
      sizes.get(key).offers.push(note);
    }
    return { item, sizes: [...sizes.values()] };
  }).filter(group => group.sizes.length);
  const history = [...notes].sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt)).slice(0, 12);
  return '<section class="panel results"><div class="section-head"><h2>Your store price notes</h2>'
    + btn('Record a price', 'price-note-add', 'small') + '</div>'
    + '<p class="muted micro">Prices entered by your household. They are not live retailer quotes. Compare matching products and package sizes, and check the store before buying. Fees and taxes are not included.</p>'
    + (groups.length ? '<div class="stack results">' + groups.map(({ item, sizes }) =>
      '<div class="item-group"><h3>' + html(item.name) + '</h3><p class="micro muted">Recent prices for ZIP '
      + html(state.location.zip) + '. Each package size is compared separately.</p>'
      + sizes.map(size => '<div class="results"><h4>' + html(size.label) + '</h4><ul class="row-list">'
      + size.offers.map((note, index) => '<li class="list-row"><div class="detail"><strong>' + html(noteRetailers[note.retailer])
        + ' · ' + html(note.store) + '</strong><div class="micro muted">' + html(note.productName + ' · ' + note.size
        + ' · ' + note.method) + ' · Entered ' + html(new Date(note.observedAt).toLocaleString())
        + (index === 0 && size.offers.length > 1 ? ' · Lowest entered price' : '')
        + '</div></div><strong>' + usd(note.priceCents) + '</strong></li>').join('')
      + '</ul></div>').join('') + '</div>').join('') + '</div>' : '<p class="muted results">No recent prices entered for this grocery list and ZIP.</p>')
    + (history.length ? '<details class="results"><summary>Price history (' + notes.length + ')</summary><ul class="row-list">'
      + history.map(note => '<li class="list-row"><div class="detail"><strong>' + html(note.itemName)
        + '</strong><div class="micro muted">' + html((noteRetailers[note.retailer] ?? note.retailer) + ' · ' + note.store
        + ' · ' + note.size + ' · ZIP ' + note.zip) + ' · ' + html(new Date(note.observedAt).toLocaleString())
        + '</div></div><strong>' + usd(note.priceCents) + '</strong>'
        + btn('Remove', 'price-note-remove', 'small quiet', attr('id', note.id)) + '</li>').join('')
      + '</ul></details>' : '') + '</section>';
}

function localStores(discovery) {
  const stores = discovery.stores.map(store => ({ id: store.storeKey, name: store.name,
    detail: [store.address, round(store.distance, 1) + ' mi', store.methods.join(' / ')].filter(Boolean).join(' · ') }));
  const retailers = discovery.nearbyRetailers.map(retailer => ({ id: 'instacart:' + retailer.key, name: retailer.name,
    detail: 'Serves ZIP through Instacart', storefront: ['sam s club', 'sams club'].includes(keyText(retailer.name))
      ? 'https://samsclub.instacart.com/' : null }));
  return stores.length || retailers.length ? '<ul class="row-list">' + [...stores, ...retailers].map(store =>
    '<li class="list-row"><div class="detail"><strong>' + html(store.name) + '</strong><div class="micro muted">' + html(store.detail) + '</div>'
    + (store.storefront ? '<a class="text-link micro" href="' + html(store.storefront)
      + '" target="_blank" rel="noopener">Shop on Instacart ↗</a>' : '') + '</div>'
    + btn(state.preferred.includes(store.id) ? '♥' : '♡', 'store-favorite', 'small', attr('id', store.id)
      + ' aria-pressed="' + state.preferred.includes(store.id) + '" aria-label="' + html('Favorite ' + store.name) + '"') + '</li>').join('') + '</ul>'
    : '<p class="muted results">No connected stores were returned for this shopping area.</p>';
}
function basketLines(lines) {
  return '<ul class="row-list">' + lines.map(line => '<li class="list-row"><div class="detail"><strong>' + html(line.offer.name)
    + '</strong><div class="micro muted">' + html(line.offer.store.name) + ' · ' + html(line.offer.method)
    + ' · ' + line.packs + ' package(s) · ' + usd(line.unitCents) + '/' + html(line.unit)
    + (line.promotion ? ' · ' + html(line.promotion) : '') + (line.coupons?.length ? ' · ' + line.coupons.length + ' eligible coupon(s)' : '') + (line.excess > 0 ? ' · ' + round(line.excess) + ' ' + html(line.unit) + ' extra' : '')
    + '</div></div><strong>' + usd(line.total) + '</strong></li>').join('') + '</ul>';
}
function comparisonPanel(comparison, budget) {
  const complete = comparison.options.filter(option=>!option.missing.length && option.checkoutTotal!==null && option.meetsMinimum).sort((a,b)=>a.checkoutTotal-b.checkoutTotal)[0];
  return '<section class="panel"><div class="section-head"><h2>Basket options</h2>'
    + btn('Trip settings', 'optimizer', 'small') + '</div><p class="muted micro">Compared within verified returned offers. Checkout totals require known taxes, deposits and fees. Tips are excluded. Travel estimates are separate round trips.</p>'
    + (budget != null ? '<p class="info">' + (complete ? 'Complete estimated trip cost '+usd(complete.checkoutTotal) + (complete.checkoutTotal<=budget?' is within ':' exceeds ') + usd(budget)
      : 'Affordability is unverified for the requested '+usd(budget)+' budget.') + '</p>' : '')
    + (comparison.sharedCoupons ? '<p class="micro muted">Shared coupon limits across multiple grocery lines require retailer checkout confirmation.</p>' : '')
    + (comparison.comparisonLimit ? '<p class="info warn">Basket comparison is limited to the ' + comparison.comparisonLimit
      + ' store and fulfillment combinations covering the most grocery lines. Individual item prices include all returned matches.</p>' : '')
    + comparison.options.map(option => '<section class="item-group"><div class="strip"><h3>'
      + (option.stops === 1 ? 'Single-retailer basket' : 'Multi-store basket · ' + option.stops + ' stops')
      + '</h3><strong class="price">' + (option.checkoutTotal === null ? 'Checkout unavailable' : usd(option.checkoutTotal)) + '</strong></div>'
      + (option.stops>1 ? '<p class="micro muted">' + (option.meetsMinimum ? 'Meets your minimum net savings.'
        : 'Does not meet your minimum net savings or lacks a comparable total.') + '</p>' : '')
      + '<p class="micro muted">Merchandise ' + usd(option.subtotal) + ' · Known fulfillment ' + usd(option.fulfillment)
      + ' · Travel ' + usd(option.travel) + ' · Membership ' + usd(option.membership)
      + (option.charges !== null ? ' · Taxes and deposits '+usd(option.charges) : '') + '</p>'
      + (option.route.miles===null?'':'<p class="micro muted">'+(option.route.approximate?'Approximate':'Estimated')+' trip · '
        + round(option.route.miles,1)+' mi · '+option.route.minutes+' min</p>')
      + (option.netSavings===null?'':'<p class="micro muted">Net difference before unknown taxes and tips: '+usd(option.netSavings)+'</p>')
      + '<div class="actions">' + btn('Store checklists','route-checklist','small',attr('id',String(option.stops)+':'+String(option.total===null))) + '</div>'
      + basketLines(option.lines) + (option.missing.length ? '<p class="info warn">Partial basket. Missing ' + html(option.missing.join(', ')) + '.</p>' : '')
      + (option.unknown.length ? '<p class="muted micro">Unavailable: ' + html(option.unknown.join(', ')) + '</p>' : '') + '</section>').join('')
    + '<details class="item-group"><summary>Cheapest individual items</summary><p class="muted micro">Merchandise only. Each item is ranked independently before trip and membership costs.</p>'
    + basketLines(comparison.cheapestItems) + '</details></section>';
}

export function integrations(retailers, error) {
  const status = stamp => stamp ? new Date(stamp).toLocaleString() : 'No retrieval recorded';
  return heading('Retailer integrations', 'See which shopping sources are active and the exact capabilities available from each one.',
    btn('Refresh dashboard', 'refresh-integrations', 'primary') + link('Back to BasketScout', 'basket'))
    + (error ? '<p class="info warn">' + html(error) + '</p>' : !retailers ? '<p class="info">Loading retailer status…</p>'
      : '<div class="recipe-grid">' + retailers.map(retailer => '<article class="recipe-card"><div class="strip"><h3>' + html(retailer.name)
        + '</h3><span class="pill ' + (retailer.enabled ? '' : 'warn') + '">' + html(retailer.enabled ? retailer.authorization : 'Under construction') + '</span></div>'
        + (!retailer.enabled ? '<p class="micro muted">' + html(retailer.authorization) + '</p>' : '')
        + '<dl class="facts"><dt>Credentials</dt><dd>' + html(retailer.credentials) + '</dd><dt>Health</dt><dd>' + html(retailer.health)
        + '</dd><dt>Last successful retrieval</dt><dd>' + html(status(retailer.lastSuccess)) + '</dd><dt>Last check</dt><dd>'
        + html(status(retailer.lastChecked)) + '</dd><dt>Capabilities</dt><dd>' + html(retailer.capabilities.join(', ') || 'Awaiting approved contract')
        + '</dd></dl><p class="micro muted">' + html(retailer.restrictions) + '</p></article>').join('') + '</div>');
}

export function budget(receipts, totals, day) {
  const sorted = receipts.slice().sort((a, b) => b.date.localeCompare(a.date));
  return heading('Budget & receipts', 'Track what your household actually spent on groceries and essentials.',
    btn('Enter receipt', 'receipt-add', 'primary') + btn('Scan receipt','receipt-photo'))
    + '<div class="actions section-head"><label>Budget date<input id="budget-date" type="date" value="' + html(day) + '"></label></div>'
    + '<div class="budget-grid">' + [['week', 'Weekly budget'], ['month', 'Monthly budget'], ['year','Annual budget']].map(([key, label]) => {
      const period = totals[key];
      return '<section class="panel"><div class="strip"><h2>' + label + '</h2>' + btn('Edit', 'edit-budget', 'small', attr('period', key)
        + ' aria-label="' + html('Edit ' + label.toLowerCase()) + '"') + '</div><p class="muted micro">Starts '
        + html(shortDate(period.begin)) + ' · ' + period.purchases.length + ' receipt(s)</p><dl class="facts"><dt>Budget</dt><dd>'
        + (period.limit === null ? 'Unset' : usd(period.limit)) + '</dd><dt>Spent</dt><dd>' + usd(period.spent)
        + '</dd><dt>' + (period.remaining < 0 ? 'Over budget' : 'Remaining') + '</dt><dd>'
        + (period.remaining === null ? 'Set a budget' : usd(Math.abs(period.remaining))) + '</dd></dl></section>';
    }).join('') + '</div><section class="panel results"><h2>Retailer spending this year</h2>'
    + retailerSpending(totals.year.purchases) + '<p class="micro muted">Restaurant receipts this year '
    + usd(totals.year.purchases.filter(row=>row.type==='restaurant').reduce((sum,row)=>sum+row.total,0)) + '</p></section>'
    + '<section class="panel results"><h2>Purchase history</h2>'
    + (sorted.length ? '<ul class="row-list">' + sorted.map(receipt => '<li class="list-row"><div class="detail"><strong>'
      + html(receipt.store) + '</strong><div class="muted micro">' + html(receipt.date) + ' · ' + receipt.items.length + ' listed item(s)</div>'
      + (receipt.tax == null?'':'<div class="micro muted">Tax '+usd(receipt.tax)+'</div>')
      + (receipt.discounts == null?'':'<div class="micro muted">Receipt discounts '+usd(receipt.discounts)+'</div>')
      + (receipt.expected == null?'':'<div class="micro muted">Expected '+usd(receipt.expected)
        +' · actual variance '+usd(receipt.total-receipt.expected)+'</div>')
      + (receipt.items.length ? '<details><summary>Items purchased</summary><ul>' + receipt.items.map(item =>
        '<li>' + html(item.name) + ' · ' + itemDescription(item) + '</li>').join('') + '</ul></details>' : '')
      + '</div><strong class="price">' + usd(receipt.total) + '</strong>' + btn('Edit', 'receipt-edit', 'small quiet', attr('id', receipt.id)
      + ' aria-label="' + html('Edit ' + receipt.store + ' receipt') + '"') + '</li>').join('') + '</ul>'
      : '<p class="muted">Enter a receipt to start tracking purchases.</p>') + '</section>';
}
function retailerSpending(receipts) {
  const groups=new Map();
  for(const row of receipts) {
    const entry=groups.get(row.store)??{count:0,total:0,discounts:0,recordedDiscounts:0};
    entry.count++; entry.total+=row.total;
    if(row.discounts!=null) { entry.discounts+=row.discounts; entry.recordedDiscounts++; }
    groups.set(row.store,entry);
  }
  return groups.size ? '<ul class="row-list">'+[...groups.entries()].sort((a,b)=>b[1].total-a[1].total).map(([store,row])=>
    '<li class="list-row"><span class="detail">'+html(store)+' · '+row.count+' visits'+(row.recordedDiscounts
      ? ' · '+usd(row.discounts)+' recorded discounts on '+row.recordedDiscounts+' receipt(s)' : '')+'</span><strong>'+usd(row.total)+'</strong></li>').join('')+'</ul>'
    : '<p class="muted">No receipts in this calendar year.</p>';
}
