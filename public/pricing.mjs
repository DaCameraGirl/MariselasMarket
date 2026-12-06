import { convert, gtinKey } from './domain.mjs';
import { applyCoupons } from './savings.mjs';
import { routeEstimate } from './route-tools.mjs';

const packUnits = { ea: 'each', each: 'each', count: 'each', ct: 'each', pieces: 'each', pcs: 'each', tablets: 'each',
  loads: 'each', sheets: 'each', rolls: 'each', pk: 'pack', pack: 'pack', packages: 'pack',
  lbs: 'lb', pound: 'lb', pounds: 'lb', ounce: 'oz', ounces: 'oz', gram: 'g', grams: 'g',
  kilogram: 'kg', kilograms: 'kg', 'fluid ounce': 'fl oz', 'fluid ounces': 'fl oz',
  liter: 'l', liters: 'l', litre: 'l', litres: 'l', milliliter: 'ml', milliliters: 'ml',
  gal: 'gal', gallon: 'gal', gallons: 'gal', quart: 'qt', quarts: 'qt', pint: 'pt', pints: 'pt' };
const unitPattern = String.raw`(?:fluid ounces?|fl\.?\s*oz\.?|ounces?|pounds?|lbs?|kilograms?|grams?|kg|oz|g|milliliters?|ml|lit(?:er|re)s?|l|gallons?|gal|quarts?|qt|pints?|pt|each|ea|count|ct|pieces|pcs|tablets|loads|sheets|rolls|packages?|packs?|pk)`;
export function normalizePackage(input) {
  if (typeof input !== 'string' || input.length > 100) return null;
  const label = input.normalize('NFKC').trim().toLowerCase().replace(/\bfluid\s+oz\b/g, 'fl oz');
  const quantity = '(\\d+(?:[.,]\\d+)?|\\d+/\\d+)';
  const multi = label.match(new RegExp('^(\\d+)\\s*(?:[x×]|[- ]?pack\\s+of)\\s*' + quantity + '\\s*(' + unitPattern + ')$'));
  const inverse = label.match(new RegExp('^' + quantity + '\\s*(' + unitPattern + ')\\s*\\(?((?:pack of\\s+\\d+)|(?:\\d+\\s*(?:pack|pk)))\\)?$'));
  const single = label.match(new RegExp('^' + quantity + '\\s*(' + unitPattern + ')$'));
  const only = multi ?? inverse ?? single;
  if (!only) return null;
  const [, raw, measure, multiplier] = multi ? [null, multi[2], multi[3], multi[1]] : only;
  const [a, b] = raw.split('/').map(part => Number(part.replace(',', '.')));
  const qty = (b === undefined ? a : a / b) * Number(multiplier?.match(/\d+/)?.[0] ?? 1);
  const rawUnit = measure.replace(/\./g, '').replace(/\s+/g, ' ');
  const unit = packUnits[rawUnit] ?? rawUnit;
  return Number.isFinite(qty) && qty > 0 && qty <= 1_000_000 && convert(1, unit, unit) === 1
    ? { qty, unit } : null;
}

export { gtinKey };
export const isCents = n => Number.isSafeInteger(n) && n >= 0 && n <= 100_000_000;
const posInt = n => Number.isSafeInteger(n) && n > 0 && n <= 1_000_000;

export function promotionFor(terms, price, now, hasMembership) {
  if (!terms || (terms.membersOnly !== false && terms.membersOnly !== true)
    || terms.membersOnly && !hasMembership) return null;
  const from = Date.parse(terms.startsAt), until = Date.parse(terms.endsAt);
  if (!Number.isFinite(from) || !Number.isFinite(until) || now < from || now >= until
    || !posInt(terms.limitGroups)) return null;
  if (terms.type === 'bundle' && posInt(terms.quantity) && isCents(terms.totalCents) && terms.totalCents < terms.quantity * price) {
    return { qty: terms.quantity, cents: terms.totalCents, limit: terms.limitGroups, label: terms.quantity + ' for a promotional price' };
  }
  if (terms.type === 'bogo' && posInt(terms.buy) && posInt(terms.free) && terms.sameSku === true) {
    return { qty: terms.buy + terms.free, cents: terms.buy * price, limit: terms.limitGroups,
      label: 'Buy ' + terms.buy + ', get ' + terms.free + ' free' };
  }
  return null;
}
export function buyLine(item, offer, settings) {
  const { now, bulk, memberships, joinMemberships, allowMembership } = settings;
  if (offer.available !== true || !isCents(offer.priceCents) || offer.priceCents === 0) return null;
  const age = now - Date.parse(offer.retrievedAt);
  if (!Number.isFinite(age) || age < -30_000 || age > 15 * 60_000) return null;
  const hasMembership = memberships.includes(offer.retailerId) || allowMembership && !offer.retailerId;
  const joins = offer.membershipRequired && !hasMembership;
  if (joins && (!joinMemberships || !offer.retailerId || !isCents(offer.membershipFeeCents))) return null;
  if (item.upc && (!gtinKey(item.upc) || gtinKey(item.upc) !== (gtinKey(offer.gtin) ?? gtinKey(offer.upc)))) return null;
  const pkg = offer.package ?? normalizePackage(offer.size);
  const coverage = pkg && (item.unit === 'pack' ? 1 : convert(pkg.qty, pkg.unit, item.unit));
  if (!(coverage > 0)) return null;
  const needed = Math.ceil(item.qty / coverage - 1e-10);
  const max = offer.maxPacks ?? 1;
  if (!posInt(needed) || !posInt(max) || needed > max) return null;
  const promo = promotionFor(offer.promotion, offer.priceCents, now, hasMembership || joins);
  const choices = new Set([needed]);
  if (bulk && promo) choices.add(Math.ceil(needed / promo.qty) * promo.qty);
  if (bulk && Array.isArray(offer.coupons)) for (const coupon of offer.coupons) {
    if (posInt(coupon.minPacks) && coupon.minPacks > needed) choices.add(coupon.minPacks);
  }
  let best;
  for (const packs of choices) {
    if (packs > max) continue;
    const count = promo ? Math.min(Math.floor(packs / promo.qty), promo.limit) : 0;
    for (const groups of new Set([count, 0])) {
      const price = groups ? groups * promo.cents + (packs - groups * promo.qty) * offer.priceCents : packs * offer.priceCents;
      if (!Number.isSafeInteger(price)) continue;
      const coupons = applyCoupons(offer, price, packs, groups > 0, { now, membership: hasMembership || joins,
        clipped: settings.clipped ?? [], blocked: settings.blockedCoupons });
      const total = price - coupons.discount;
      const comparable = packs * coverage;
      const candidate = { offer, packs, total, quantity: comparable, unit: item.unit, coupons: coupons.ids,
        unitCents: total / comparable, excess: Math.max(0, comparable - item.qty), promotion: groups ? promo.label : null,
        tax: isCents(offer.taxPerPackCents) ? offer.taxPerPackCents * packs : null,
        deposit: isCents(offer.depositPerPackCents) ? offer.depositPerPackCents * packs : null,
        membershipCents: joins ? offer.membershipFeeCents : 0, joinRetailer: joins ? offer.retailerId : null };
      if (!best || candidate.total < best.total
        || bulk && candidate.total === best.total && candidate.promotion && candidate.packs > best.packs) best = candidate;
    }
  }
  return best ?? null;
}

function tripCosts(used, settings) {
  const shops = [...used.values()].map(row => row.offer);
  const memberships = new Map();
  let fulfillment = 0, travel = 0;
  const unknown = [];
  for (const row of used.values()) {
    if (row.joinRetailer) memberships.set(row.joinRetailer, Math.max(memberships.get(row.joinRetailer) ?? 0, row.membershipCents));
  }
  for (const offer of shops) {
    const method = offer.method ?? 'Pickup';
    const fallback = { Shelf: 0, Pickup: settings.pickupFeeCents, Delivery: settings.deliveryFeeCents };
    const fee = offer.fulfillmentFeeCents ?? fallback[method];
    if (isCents(fee)) fulfillment += fee;
    else unknown.push(method + ' fee at ' + (offer.store?.name ?? offer.storeKey));
    if (['Pickup','Shelf'].includes(method) && settings.mileCents > 0) {
      const distance = offer.store?.roadMiles ?? offer.store?.distance;
      if (typeof distance === 'number' && Number.isFinite(distance) && distance >= 0) travel += Math.round(distance * 2 * settings.mileCents);
      else unknown.push('Travel distance for ' + (offer.store?.name ?? offer.storeKey));
    }
  }
  const stops = shops.length;
  travel += Math.max(0, stops - 1) * settings.stopCostCents;
  return { stops, fulfillment, travel, route: routeEstimate(shops, settings),
    membership: [...memberships.values()].reduce((sum, cost) => sum + cost, 0), unknown };
}

export function compareBaskets(items, offers, options = {}) {
  const settings = { maxStops: 3, stopCostCents: 0, mileCents: 0, bulk: true, memberships: [], joinMemberships: false,
    clipped: [], minimumSavings: 0, averageMph: 25, stopMinutes: 0,
    allowMembership: false, pickupFeeCents: null, deliveryFeeCents: null, now: Date.now(), ...options };
  const lines = new Map(items.map(item => [item.id, item]));
  const shares = new Map();
  const couponLines = new Map();
  settings.blockedCoupons = new Set();
  for (const offer of offers) {
    if (lines.has(offer.lineId)) for (const coupon of offer.coupons ?? []) {
      if (couponLines.has(coupon.id) && couponLines.get(coupon.id)!==offer.lineId) settings.blockedCoupons.add(coupon.id);
      else couponLines.set(coupon.id,offer.lineId);
    }
    const sku = offer.offerId ?? offer.productId;
    if (!sku || !lines.has(offer.lineId)) continue;
    const key = JSON.stringify([offer.storeKey, sku]);
    const existing = shares.get(key);
    shares.set(key, existing && existing !== offer.lineId ? Symbol.for('shared') : offer.lineId);
  }
  const buckets = new Map();
  const cheap = new Map();
  for (const offer of offers) {
    const item = lines.get(offer.lineId);
    const key = JSON.stringify([offer.storeKey, offer.offerId ?? offer.productId]);
    if (!item || !offer.storeKey || shares.get(key) !== offer.lineId) continue;
    const row = buyLine(item, offer, settings);
    if (!row) continue;
    const location = offer.storeKey + '/' + (offer.method ?? 'Pickup');
    const bucket = buckets.get(location) ?? new Map();
    const alternatives = bucket.get(item.id) ?? [];
    alternatives.push({ ...row, location });
    bucket.set(item.id, alternatives);
    buckets.set(location, bucket);
    if (!cheap.has(item.id) || cheap.get(item.id).total > row.total) cheap.set(item.id, row);
  }
  const maxLocations = settings.maxStops > 3 ? 12 : 20;
  const shops = [...buckets.values()].sort((a, b) => b.size - a.size).slice(0, maxLocations);
  const best = new Map();
  function choose(subset, start) {
    for (let index = start; index < shops.length; index++) {
      const selected = [...subset, shops[index]];
      // Evaluate membership alternatives with the same fixed-fee calculation as ordinary trips.
      const joinKeys = [...new Set(selected.flatMap(shop => [...shop.values()].flatMap(rows =>
        rows.map(row => row.joinRetailer).filter(Boolean))))];
      for (let mask = 0; mask < 2 ** joinKeys.length; mask++) {
        const active = new Set(joinKeys.filter((_, index) => Math.floor(mask / 2 ** index) % 2));
        const assigned = new Map();
        for (const shop of selected) for (const [id, candidates] of shop) {
          for (const row of candidates) {
            if (row.joinRetailer && !active.has(row.joinRetailer)) continue;
            if (!assigned.has(id) || row.total < assigned.get(id).total) assigned.set(id, row);
          }
        }
        if (!assigned.size) continue;
        const rows = [...assigned.values()];
        const costs = tripCosts(new Map(rows.map(row => [row.location, row])), settings);
        const membership = new Map();
        for (const row of rows) if (row.joinRetailer) membership.set(row.joinRetailer,
          Math.max(membership.get(row.joinRetailer) ?? 0, row.membershipCents));
        costs.membership = [...membership.values()].reduce((sum, fee) => sum + fee, 0);
        const subtotal = rows.reduce((sum, row) => sum + row.total, 0);
        const estimate = subtotal + costs.travel + costs.membership + costs.fulfillment;
        const charges = rows.every(row => row.tax !== null && row.deposit !== null)
          ? rows.reduce((sum,row) => sum + row.tax + row.deposit, 0) : null;
        const result = { ...costs, lines: rows, subtotal, estimate, total: costs.unknown.length ? null : estimate,
          checkoutTotal: costs.unknown.length || charges === null ? null : estimate + charges, charges,
          missing: items.filter(item => !assigned.has(item.id)).map(item => item.name) };
        const group = costs.stops + ':' + Boolean(costs.unknown.length);
        const previous = best.get(group);
        if (!previous || compare(result, previous) < 0) best.set(group, result);
      }
      if (selected.length < settings.maxStops) choose(selected, index + 1);
    }
  }
  const compare = (a, b) => a.missing.length - b.missing.length
    || Number(a.total === null) - Number(b.total === null) || a.estimate - b.estimate || a.stops - b.stops;
  choose([], 0);
  const all = [...best.values()].sort(compare);
  for (const option of all) {
    const base = all.filter(row => row.stops < option.stops && row.total !== null && row.missing.length <= option.missing.length)
      .sort((a,b) => a.total - b.total)[0];
    option.netSavings = base && option.total !== null ? base.total - option.total : null;
    option.meetsMinimum = option.stops === 1 || option.netSavings !== null
      && option.netSavings > 0 && option.netSavings >= (option.stops - base.stops) * settings.minimumSavings;
  }
  return { single: all.find(row => row.stops === 1) ?? null,
    multi: all.find(row => row.stops > 1 && row.meetsMinimum) ?? null, cheapestItems: [...cheap.values()], options: all,
    comparisonLimit: buckets.size > maxLocations ? maxLocations : null, sharedCoupons:settings.blockedCoupons.size };
}
