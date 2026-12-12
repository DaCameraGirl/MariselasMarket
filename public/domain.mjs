export const tidy = value => String(value ?? '').trim().replace(/\s+/g, ' ');

export function planningServings(size, members = []) {
  const base=Number.isFinite(Number(size))?Number(size):1;
  const adjustments=members.reduce((sum,member)=>{
    const configured=member?.profile?.displayName&&Number(member.profile.portion);
    return sum+(Number.isFinite(configured)&&configured>=.25&&configured<=3?configured-1:0);
  },0);
  return Math.max(.25,Math.min(100,Math.round((base+adjustments)*4)/4));
}
export const keyText = value => tidy(value).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function recipeConflicts(meal, household = {}, members = []) {
  const profiles=[{label:'',diet:household.diet,allergies:household.allergies},
    ...members.filter(member=>member?.profile?.displayName).map(member=>({label:member.profile.displayName,
      diet:member.profile.diet,allergies:member.profile.allergies}))];
  const tagged=new Set((meal.allergens??[]).map(keyText));
  const ingredients=(meal.ingredients??[]).map(item=>' '+keyText(item.name)+' ');
  const dietary=new Set((meal.dietary??[]).map(keyText));
  const aliases={dairy:'milk',eggs:'egg',peanuts:'peanut',nuts:'tree nuts',gluten:'wheat',soybeans:'soy'};
  const warnings=[];
  for(const profile of profiles){
    const prefix=profile.label?profile.label+': ':'';
    const allergies=String(profile.allergies??'').split(/[,;]+/).map(keyText).filter(Boolean);
    for(const term of allergies){
      const tag=aliases[term]??term;
      if(tagged.has(tag)||ingredients.some(name=>name.includes(' '+term+' '))) warnings.push(prefix+term);
    }
    const diets=String(profile.diet??'').split(/[,;/]+/).map(keyText).filter(term=>['vegetarian','vegan'].includes(term));
    for(const diet of diets) if(!dietary.has(diet)) warnings.push(prefix+diet+' preference');
  }
  return [...new Set(warnings)];
}
export const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const slots = ['Breakfast', 'Lunch', 'School lunch', 'Dinner', 'Snacks'];
export const units = ['each', 'pack', 'lb', 'oz', 'g', 'kg', 'fl oz', 'cup', 'pt', 'qt', 'gal', 'ml', 'l', 'tbsp', 'tsp'];
export const categories = ['Produce', 'Meat & seafood', 'Dairy & eggs', 'Bakery', 'Dry goods', 'Frozen', 'Household', 'Cleaning & laundry', 'Paper goods', 'Personal care', 'Baby supplies', 'Pet supplies', 'School supplies', 'Other'];
const measures = {
  each: ['count', 1], pack: ['pack', 1], lb: ['weight', 453.59237], oz: ['weight', 28.349523125],
  g: ['weight', 1], kg: ['weight', 1000], 'fl oz': ['volume', 29.5735295625], cup: ['volume', 236.5882365],
  pt: ['volume', 473.176473], qt: ['volume', 946.352946], gal: ['volume', 3785.411784],
  ml: ['volume', 1], l: ['volume', 1000], tbsp: ['volume', 14.78676478125], tsp: ['volume', 4.92892159375],
};
export const round = (n, places = 3) => Number(n.toFixed(places));
export function convert(quantity, from, to) {
  const a = measures[from], b = measures[to];
  return a && b && a[0] === b[0] ? quantity * a[1] / b[1] : null;
}
export function gtinKey(value) {
  if (typeof value !== 'string') return null;
  const digits = value.trim().replace(/[ -]/g, '');
  if (!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(digits) || /^0+$/.test(digits)) return null;
  let total = 0;
  for (let i = digits.length - 2, weight = 3; i >= 0; i--, weight = 4 - weight) total += Number(digits[i]) * weight;
  return (10 - total % 10) % 10 === Number(digits.at(-1)) ? digits.padStart(14, '0') : null;
}
export const itemKey = item => [keyText(item.name), measures[item.unit]?.[0], keyText(item.brand), item.generic !== false, keyText(item.size), gtinKey(item.upc)].join('|');

export function groceryList(meals, pantry, manual = []) {
  const needed = new Map();
  for (const { ingredients, servings, baseServings, leftover } of meals) {
    if (leftover) continue;
    for (const item of ingredients) add(item, servings / baseServings);
  }
  for (const item of manual) add(item, 1);
  function add(item, scale) {
    if (!tidy(item.name) || !units.includes(item.unit) || !(item.qty > 0) || !(scale > 0)) return;
    const key = itemKey(item);
    const existing = needed.get(key);
    if (existing) existing.qty += convert(item.qty * scale, item.unit, existing.unit);
    else needed.set(key, { ...item, qty: item.qty * scale });
  }
  const stock = pantry.map(item => ({ ...item }));
  const list = [];
  for (const [id, item] of [...needed].sort((a, b) => Number(a[1].generic !== false) - Number(b[1].generic !== false))) {
    let qty = item.qty;
    for (const entry of stock) {
      if (keyText(entry.name) !== keyText(item.name) || entry.qty <= 0 || qty <= 0) continue;
      if (item.upc && gtinKey(item.upc) !== gtinKey(entry.upc)) continue;
      if (item.brand && item.generic === false && keyText(item.brand) !== keyText(entry.brand)) continue;
      const available = convert(entry.qty, entry.unit, item.unit);
      if (available === null) continue;
      const used = Math.min(available, qty);
      qty -= used;
      entry.qty -= convert(used, item.unit, entry.unit);
    }
    if (qty > 1e-8) list.push({ ...item, id, qty: Math.max(.001, round(qty)), pantryUsed: round(item.qty - qty) });
  }
  return list.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
}

const aliases = { lbs: 'lb', ounce: 'oz', ounces: 'oz', pound: 'lb', pounds: 'lb',
  'fl. oz.': 'fl oz', 'fl oz': 'fl oz', liter: 'l', liters: 'l', gallon: 'gal', gallons: 'gal',
  ct: 'each', count: 'each', ea: 'each', pk: 'pack', pack: 'pack' };
const unitPattern = 'fl\\.?\\s*oz\\.?|pounds?|lbs?|ounces?|oz|kg|g|ml|liters?|l|gallons?|gal|qt|pt|ct|count|ea|each|pk|pack';
export function parseSize(label) {
  if (typeof label !== 'string') return null;
  const value = label.trim();
  const multi = value.match(new RegExp('^(\\d+)\\s*[x×]\\s*(\\d+(?:\\.\\d+)?)\\s*(' + unitPattern + ')$', 'i'));
  const single = value.match(new RegExp('^(\\d+(?:\\.\\d+)?)\\s*(' + unitPattern + ')$', 'i'));
  if (!multi && !single) return null;
  const rawUnit = (multi?.[3] ?? single[2]).toLowerCase().replace(/\s+/g, ' ');
  const unit = aliases[rawUnit] ?? rawUnit;
  const qty = multi ? Number(multi[1]) * Number(multi[2]) : Number(single[1]);
  return qty > 0 && units.includes(unit) ? { qty, unit } : null;
}

export function basketOptions(items, offers, { maxStops = 3, stopCostCents = 0, now = Date.now() } = {}) {
  if (!items.length) return [];
  const byStore = new Map();
  const byId = new Map(items.map(item => [item.id, item]));
  const offerLines = new Map();
  for (const offer of offers) {
    const sku = offer.offerId ?? offer.productId;
    if (!sku) continue;
    const key = JSON.stringify([offer.storeKey, sku]);
    const lineIds = offerLines.get(key) ?? new Set();
    lineIds.add(offer.lineId);
    offerLines.set(key, lineIds);
  }
  for (const offer of offers) {
    const sku = offer.offerId ?? offer.productId;
    if (!sku || offerLines.get(JSON.stringify([offer.storeKey, sku]))?.size > 1) continue;
    if (offer.available !== true || !byId.has(offer.lineId) || !offer.storeKey || !Number.isSafeInteger(offer.priceCents) || offer.priceCents <= 0) continue;
    const age = now - Date.parse(offer.retrievedAt);
    if (!Number.isFinite(age) || age > 15 * 60_000 || age < -30_000) continue;
    const item = byId.get(offer.lineId);
    const packQty = offer.package?.qty;
    if (typeof packQty !== 'number' || !Number.isFinite(packQty) || !(packQty > 0)) continue;
    const coverage = convert(packQty, offer.package.unit, item.unit);
    if (!(coverage > 0)) continue;
    const packs = Math.ceil(item.qty / coverage - 1e-10);
    const maxPacks = offer.maxPacks ?? (packs === 1 ? 1 : 0);
    if (packs < 1 || packs > maxPacks || offer.membershipRequired === true && item.allowMembership !== true) continue;
    const total = packs * offer.priceCents;
    if (!Number.isSafeInteger(total)) continue;
    if (!byStore.has(offer.storeKey)) byStore.set(offer.storeKey, new Map());
    const bucket = byStore.get(offer.storeKey);
    if (!bucket.has(item.id) || bucket.get(item.id).total > total) bucket.set(item.id, { offer, packs, total });
  }
  const stores = [...byStore.entries()];
  const best = new Map();
  function evaluate(start, selected, depth) {
    for (let i = start; i < stores.length; i++) {
      const [store, prices] = stores[i];
      const merged = new Map(selected);
      for (const [id, row] of prices) {
        const previous = merged.get(id);
        if (!previous || row.total < previous.total) merged.set(id, { ...row, store });
      }
      const lines = [...merged.values()];
      const stops = new Set(lines.map(line => line.store)).size;
      const subtotal = lines.reduce((sum, line) => sum + line.total, 0);
      const option = { lines, stops, subtotal, total: subtotal + Math.max(0, stops - 1) * stopCostCents,
        missing: items.filter(item => !merged.has(item.id)).map(item => item.name) };
      const incumbent = best.get(stops);
      if (!incumbent || option.missing.length < incumbent.missing.length
        || option.missing.length === incumbent.missing.length && option.total < incumbent.total) best.set(stops, option);
      if (depth < maxStops) evaluate(i + 1, merged, depth + 1);
    }
  }
  evaluate(0, new Map(), 1);
  return [...best.values()].sort((a, b) => a.missing.length - b.missing.length || a.total - b.total || a.stops - b.stops);
}
