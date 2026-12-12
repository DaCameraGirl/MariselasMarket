import { html, btn, attr, link, usd, itemDescription, options, underConstruction } from './views.mjs';
import { state, dateKey } from './state.mjs';
import { days, keyText, round } from './domain.mjs';
import { matchNotices } from './recall-match.mjs';
import { bulkCheck, breakEven, directions, storeChecklist } from './route-tools.mjs';
import { pantryWarnings, storageAreas, useFirstIngredients, replenishmentSuggestions } from './pantry-tools.mjs';

function title(name, detail, actions = '') {
  return '<div class="page-head"><div><h1>' + html(name) + '</h1><p class="muted">' + html(detail)
    + '</p></div><div class="actions">' + actions + '</div></div>';
}
const external = (url, label) => '<a class="text-link" target="_blank" rel="noopener" href="' + html(url) + '">' + html(label) + ' ↗</a>';
const timestamp = time => time ? new Date(time).toLocaleString() : 'Unavailable';

export function safety(data, error, query, extra) {
  const purchases = [...state.receipts.flatMap(receipt => receipt.items.map(item => ({ ...item, purchaseDate: receipt.date }))),
    ...state.pantry, ...extra];
  const matches = data ? matchNotices(data.sources, purchases) : [];
  const shown = matches.filter(row => !query || keyText(row.notice.product + ' ' + row.notice.firm + ' ' + row.notice.id
    + ' ' + row.notice.details).includes(keyText(query))).slice(0, 45);
  return title('Food safety', 'Check recent official recall records against items from your pantry and receipts.',
    btn('Refresh notices', 'refresh-recalls', 'primary') + btn('Check a label', 'recall-check'))
    + '<p class="info warn">An unmatched product is not a safety guarantee. Compare the package, lot and date with the official notice. Follow its instructions for recalled food.</p>'
    + '<div class="actions results">' + external('https://www.fda.gov/food/buy-store-serve-safe-food/food-recalls-what-you-need-know', 'FDA recall guidance')
    + external('https://www.foodsafety.gov/keep-food-safe/foodkeeper-app', 'USDA FoodKeeper') + '</div>'
    + (error ? '<p class="info warn results">' + html(error) + '</p>' : !data ? '<p class="results">Loading official sources…</p>' : '')
    + (data ? '<div class="budget-grid results">' + data.sources.map(source => '<article class="panel"><h2>' + html(source.name) + '</h2>'
      + '<p class="muted">Feed ' + html(source.state) + ' · ' + source.notices.length + ' records loaded.</p>'
      + (source.fetchedAt ? '<p class="micro">Retrieved ' + html(timestamp(source.fetchedAt)) + '</p>' : '')
      + (source.publishedThrough ? '<p class="micro">Source data through ' + html(source.publishedThrough) + '</p>' : '')
      + (source.name === 'USDA FSIS' && source.state !== 'available'
        ? underConstruction('Automatic USDA FSIS updates', 'Use the official notices link for current recalls.') : '')
      + external(source.home, 'Browse official notices') + '</article>').join('') + '</div>'
      + '<div class="section-head results"><label>Filter loaded notices<input id="recall-query" value="' + html(query)
      + '" placeholder="Product, brand or recall number"></label></div>'
      + '<p class="muted micro">Up to 100 recent records per source. The first 45 results are shown, with product matches first. Agency summaries may omit lot codes, geography or selling dates.</p>'
      + '<div class="stack results">' + shown.map(row => {
        const n = row.notice;
        return '<article class="panel"><p class="eyebrow">' + html([n.agency,n.id,n.date].filter(Boolean).join(' · ')) + '</p><h3>' + html(n.product) + '</h3>'
          + (row.source === 'stale' ? '<p class="pill warn">Previously retrieved notice</p>' : '')
          + (row.matches.length ? '<ul class="row-list">' + row.matches.slice(0, 6).map(match => '<li class="pill warn">'
            + html(match.label + ' · ' + match.item.name) + '</li>').join('') + '</ul>' : '')
          + (n.firm ? '<p class="muted micro">' + html(n.firm) + '</p>' : '') + (n.reason ? '<p>' + html(n.reason) + '</p>' : '')
          + (n.details ? '<details><summary>Published identification details</summary><p>' + html(n.details) + '</p></details>' : '')
          + external(n.sourceUrl, 'Official source') + '</article>';
      }).join('') + (!shown.length ? '<p class="info">No notices matched the loaded records.</p>' : '') + '</div>' : '');
}
export function savings(data, error, watchResults, availability) {
  const now = Date.now();
  const promotions = data?.promotions.filter(row => Date.parse(row.expires) > now && now - Date.parse(row.retrievedAt) < 86_400_000) ?? [];
  return title('Savings center', 'Find authorized circulars and coupons, and check prices on products you follow.',
    btn('Check local deals', 'refresh-savings', 'primary') + btn('Follow a product', 'watch-add'))
    + '<div class="stack"><section class="panel"><h2>Deals in your ZIP</h2>'
    + (availability?.promotions === false ? underConstruction('Live deals and coupons', 'This needs an approved retailer feed.') : '')
    + (error ? '<p class="info warn">' + html(error) + '</p>' : '') + (data?.unavailable?.length ? '<p class="info warn">Unavailable feeds: '
      + html(data.unavailable.join(', ')) + '</p>' : '')
    + (promotions.length ? '<div class="recipe-grid results">' + promotions.map(row => '<article class="recipe-card"><span class="eyebrow">'
      + html(row.kind + ' · ' + row.retailer) + '</span><h3>' + html(row.title) + '</h3><div class="micro muted">'
      + html([row.store, row.eligibility, row.limit].filter(Boolean).join(' · ')) + '</div><p>' + html(row.terms)
      + '</p><p class="micro muted">Expires ' + html(timestamp(row.expires)) + ' · Retrieved ' + html(timestamp(row.retrievedAt)) + '</p>'
      + '<div class="actions">' + external(row.sourceUrl, 'Verify at source') + (row.requiresClip
        ? btn(state.clipped.includes(row.id) ? 'Marked clipped' : 'I clipped this at the retailer', 'clip-coupon', 'small soft', attr('id',row.id)) : '')
      + '</div></article>').join('') + '</div>' : '<p class="muted">No authorized current circulars or deals are available for this area.</p>')
    + '</section><section class="panel"><div class="section-head"><h2>Price watch</h2>'
    + btn('Check watched prices', 'check-watch', 'small') + '</div><p class="muted micro">Price drops use licensed history. Automatic checks run every 30 minutes while this page is open and only with providers that allow monitoring.</p>'
    + (availability?.priceWatch === false ? underConstruction('Live price watches', 'You can save products to your watch list.') : '')
    + btn(state.watchAuto ? 'Pause automatic checks' : 'Enable automatic checks','watch-auto','small quiet')
    + (state.watch.length ? '<ul class="row-list">' + state.watch.map(item => {
      const cached = watchResults?.[item.id];
      const result = cached && Date.now() - cached.checkedNow < 15 * 60_000 ? cached : cached ? {message:'Refresh to check the current price'} : null;
      return '<li class="list-row"><div class="detail"><strong>' + html(item.name) + '</strong><div class="muted micro">'
        + (item.target === null ? 'Price drop watch' : 'Target ' + usd(item.target) + ' per package')
        + '</div>' + (result ? '<div class="micro">' + html(result.message) + (result.offer
          ? ' · ' + external(result.offer.sourceUrl, result.offer.retailer) + ' · ' + html(timestamp(result.offer.retrievedAt)) : '')
          + '</div>' : '') + '</div>' + btn('Edit', 'watch-edit', 'small quiet', attr('id',item.id)) + '</li>';
    }).join('') + '</ul>' : '<p class="muted">Follow a product to track its verified package price.</p>') + '</section></div>';
}
export function pantryDetails() {
  const today=dateKey(new Date());
  const rows = pantryWarnings(state.pantry, state.consumption, today);
  const first=useFirstIngredients(state.pantry,today), replenish=replenishmentSuggestions(state.pantry,state.consumption,today);
  return (first.length ? '<section class="use-first results" aria-labelledby="use-first-heading"><div><span class="eyebrow">Waste less this week</span><h2 id="use-first-heading">Use first</h2><p class="muted">These package label dates are approaching. Check the food and official storage guidance before using it.</p></div><ol>'
    + first.map(item=>'<li><strong>'+html(item.name)+'</strong><span>'+html(item.storage||'Pantry')+' · '+html(item.expiration)+'</span></li>').join('')
    + '</ol>'+btn('Plan with these ingredients','pantry-plan','primary')+'</section>' : '')
    + '<div class="actions results">' + link('Pantry-first suggestions','planner','small')
    + (replenish.length?btn('Add '+replenish.length+' low-stock item'+(replenish.length===1?'':'s')+' to list','pantry-replenish','small soft'):'')
    + external('https://www.foodsafety.gov/keep-food-safe/foodkeeper-app','FoodKeeper')
    + '</div>' + (rows.length ? '<div class="stack results">' + storageAreas.map(area => {
      const group = rows.filter(row => (row.item.storage || 'Pantry') === area);
      return group.length ? '<section class="panel"><h2>' + area + '</h2><ul class="row-list">' + group.map(({item,expired,expiring,low,restock}) =>
        '<li class="list-row"><div class="detail"><strong>' + html(item.name) + '</strong><p class="micro muted">' + itemDescription(item)
        + (item.expiration ? ' · Label date ' + html(item.expiration) : '') + (item.lot ? ' · Lot ' + html(item.lot) : '') + '</p>'
        + (expired ? '<span class="pill warn">Past label date. Check official storage guidance.</span> '
          : expiring ? '<span class="pill warn">Label date approaching</span> ' : '')
        + (low ? '<span class="pill warn">Low stock</span> ' : '')
        + (low && item.reorderQty ? '<span class="pill">Replenish '+html(round(item.reorderQty))+' '+html(item.unit)+'</span> ' : '')
        + (restock ? '<p class="micro muted">At recent recorded use, approximately ' + restock + ' days of stock.</p>' : '')
        + '</div>' + btn('Record use','pantry-use','small quiet',attr('id',item.id)) + btn('Edit','pantry-edit','small',attr('id',item.id))
        + '</li>').join('') + '</ul></section>' : '';
    }).join('') + '</div>' : '<section class="panel results"><p class="muted">Add items to organize your pantry, refrigerator or freezer.</p></section>');
}
export function warehouse(lines, settings, availability) {
  const active = lines.filter(line => Date.now() - Date.parse(line.offer.retrievedAt) <= 15 * 60_000);
  const names = new Map(active.map(line => [line.offer.lineId, line.offer.lineId]));
  const id = settings.line || [...names][0]?.[0];
  const picks = active.filter(line => line.offer.lineId === id);
  const need = picks[0] ? { qty: picks[0].quantity - picks[0].excess } : null;
  const optionsList = bulkCheck(need, picks, settings);
  const club = optionsList.find(row => row.eligible && ['sams-club','costco','bjs'].includes(row.offer.retailerId));
  const retail = optionsList.find(row => row.eligible && !['sams-club','costco','bjs'].includes(row.offer.retailerId));
  const point = club && retail ? breakEven(club.total, retail.total, club.offer.membershipFeeCents ?? null, settings.annual) : null;
  return title('Warehouse clubs', 'Compare Sam’s Club, Costco and BJ’s packages against smaller alternatives.',
    btn('Storage and usage settings', 'bulk-settings', 'primary') + link('Find live prices', 'basket'))
    + (availability?.clubPrices === false ? underConstruction('Live warehouse club comparison', 'You can save storage and usage settings while club prices are unavailable.') : '')
    + '<section class="panel">' + (names.size ? '<label>Compare a grocery line<select id="bulk-line">'
      + [...new Set(active.map(line => line.offer.lineId))].map(value => '<option value="' + html(value) + '"'
        + (value === id ? ' selected' : '') + '>' + html(value.split('|')[0]) + '</option>').join('')
      + '</select></label><p class="results muted">Required ' + html(round(need?.qty ?? 0)) + ' ' + html(picks[0]?.unit)
      + ' · Storage ' + html(settings.storage??'Pantry') + '.</p><ul class="row-list">'
      + optionsList.map(row => '<li class="list-row"><div class="detail"><strong>' + html(row.offer.name) + '</strong><p class="micro muted">'
        + html(row.offer.retailer + ' · ' + row.offer.size) + ' · ' + row.packs + ' package(s) · ' + usd(row.unitCents) + '/' + html(row.unit)
        + ' · ' + round(row.excess) + ' ' + html(row.unit) + ' extra' + (row.weeks === null ? '' : ' · ' + round(row.weeks, 1) + ' weeks at your usage rate')
        + (row.eligible ? '' : ' · Exceeds a storage or usage constraint') + '</p></div><strong>' + usd(row.total) + '</strong></li>').join('')
      + '</ul>' + (point?.purchases != null ? '<p class="info">At these merchandise prices, membership breaks even after '
        + point.purchases + ' comparable purchases.' + (point.annualNet == null ? '' : ' Estimated annual net ' + usd(point.annualNet) + '.') + '</p>'
        : '<p class="muted">A positive break-even estimate requires verified club and smaller-package prices and a membership fee.</p>')
      : '<p class="muted">Review current product matches in BasketScout to see package comparisons. No eligible verified club offer is available yet.</p>')
    + '</section>';
}
export function checklistView(option) {
  return storeChecklist(option.lines).map(({offer,items}) => '<section class="panel item-group"><h3>' + html(offer.store.name) + '</h3><p class="muted">'
    + html(offer.store.address + ' · ' + offer.method) + '</p>'
    + (['Pickup','Shelf'].includes(offer.method) ? external(directions(offer.store.address), 'Driving directions') : '')
    + '<ul class="row-list">' + items.map(row => '<li class="list-row"><span class="detail">☐ ' + html(row.offer.name)
      + '</span><span>' + row.packs + ' package(s)</span></li>').join('') + '</ul></section>').join('');
}
export function offlineView(data) {
  const meals = rows => '<ul class="row-list">' + rows.map(row=>'<li class="list-row">'
    + html(days[row.day]+' · '+row.slot+' · '+row.name)+'</li>').join('')+'</ul>';
  const items = rows => '<ul class="row-list">'+rows.map(row=>'<li class="list-row"><span class="detail">☐ '
    + html(row.name)+'</span>'+itemDescription(row)+'</li>').join('')+'</ul>';
  return '<article><p class="muted">Copy saved ' + html(timestamp(data.savedAt)) + ' · ' + html(data.week) + '</p>'
    + '<section class="panel results"><h3>Weekly menu</h3>'+meals(data.meals)+'</section>'
    + '<section class="panel results"><h3>Shopping list</h3>'+items(data.list)+'</section>'
    + (data.menus??[]).map(menu=>'<details class="panel results"><summary>'+html(menu.name)+'</summary>'+meals(menu.meals)+'</details>').join('')
    + (data.savedLists??[]).map(copy=>'<details class="panel results"><summary>'+html(copy.name)+'</summary>'+items(copy.list)+'</details>').join('')
    + '</article>';
}
