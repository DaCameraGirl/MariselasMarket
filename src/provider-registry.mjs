import { readFileSync } from 'node:fs';
import { prepareStatement } from './database.mjs';
import { discover as legacyDiscover, livePrices as walmartPrices, providerStatus, shopOnInstacart } from './retailers.mjs';
import { gtinKey, isCents, normalizePackage } from '../public/pricing.mjs';
import { convert, keyText } from '../public/domain.mjs';

const names = {
  'walmart-opd': 'Walmart Online Pickup & Delivery', 'walmart-gateway': 'Walmart Agent Gateway',
  'sams-club': 'Sam’s Club', kroger: 'Kroger', publix: 'Publix', 'winn-dixie': 'Winn-Dixie', costco: 'Costco',
  'dollar-general': 'Dollar General', target: 'Target', aldi: 'Aldi', 'family-dollar': 'Family Dollar', 'dollar-tree': 'Dollar Tree',
  bjs: 'BJ’s Wholesale Club', 'food-lion': 'Food Lion', 'save-a-lot': 'Save A Lot', lidl: 'Lidl', 'whole-foods': 'Whole Foods Market',
  sprouts: 'Sprouts', 'h-e-b': 'H-E-B', albertsons: 'Albertsons', safeway: 'Safeway', meijer: 'Meijer', instacart: 'Instacart', flipp: 'Flipp digital circulars',
};
const contacted = new Set(['walmart-gateway', 'sams-club', 'kroger', 'publix', 'winn-dixie', 'costco', 'dollar-general']);
const restrictions = {
  'walmart-opd': 'Separate Walmart OPD approval for catalog, store lookup, real-time quotes and comparison display.',
  'walmart-gateway': 'Invitation-only. Use only the approved Agent Gateway contract, Agent Profile and scoped credentials.',
  'sams-club': 'Club-level pricing and membership scope require explicit approval. Walmart access alone does not cover Sam’s Club.',
  kroger: 'Cross-retailer comparisons require explicit permission beyond the public Kroger API use policy.',
  instacart: 'Marketplace handoff only with approved scope. Comparison requires separate written authorization.',
  flipp: 'Media partnership required for circulars and deals. Display, ZIP, expiry and permitted use must be in the agreement.',
};
const approved = process.env.MARKET_RETAILER_CONFIG ? JSON.parse(readFileSync(process.env.MARKET_RETAILER_CONFIG, 'utf8')) : {};
const health = prepareStatement('SELECT health, checked, success FROM provider_health WHERE id=?');
const saveHealth = prepareStatement(`INSERT INTO provider_health VALUES (?,?,?,?) ON CONFLICT(id)
  DO UPDATE SET health=excluded.health, checked=excluded.checked, success=COALESCE(excluded.success, provider_health.success)`);
function record(id, result, success = false) {
  const stamp = new Date().toISOString();
  saveHealth.run(id, result, stamp, success ? stamp : null);
}

const marketUrl = input => {
  try {
    const url = new URL(input);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password ? url : null;
  } catch { return null; }
};
const text = (value, limit = 150) => typeof value === 'string' ? value.trim().slice(0, limit) : '';
const validKey = value => typeof value === 'string' && /^[\w.-]{1,100}$/.test(value);
const validMethods = ['Shelf', 'Online', 'Pickup', 'Delivery'];
const promotionKinds = ['Weekly ad', 'BOGO', 'Digital coupon', 'Loyalty discount', 'Clearance', 'Multi-buy'];
const observation = prepareStatement(`SELECT cents, captured FROM price_observations WHERE retailer=? AND sku=? AND
  store=? AND zip=? AND method=? AND captured<? AND captured>=? ORDER BY captured DESC LIMIT 1`);
const insertObservation = prepareStatement('INSERT OR IGNORE INTO price_observations VALUES (?,?,?,?,?,?,?)');
const prune = prepareStatement('DELETE FROM price_observations WHERE retailer=? AND captured<?');
function withHistory(offers) {
  const limits = new Map();
  for (const id of Object.keys(names)) {
    const record = approval(id);
    if (!record?.scopes.includes('history') || !Number.isInteger(record.historyDays) || record.historyDays < 1 || record.historyDays > 365) {
      prune.run(id, '9999');
      continue;
    }
    const lower = new Date(Date.now() - record.historyDays * 86_400_000).toISOString();
    prune.run(id, lower);
    limits.set(id, lower);
  }
  return offers.map(offer => {
    const lower = limits.get(offer.retailerId);
    if (!lower) return offer;
    const key = [offer.retailerId, offer.productId, offer.storeKey, offer.zip, offer.method];
    const previous = observation.get(...key, offer.retrievedAt, lower);
    insertObservation.run(...key, offer.priceCents, offer.retrievedAt);
    return { ...offer, previousObservation: previous ?? null };
  });
}

function approval(id) {
  const entry = approved[id];
  if (!entry || !text(entry.reference) || entry.confirmed !== true || !Array.isArray(entry.scopes)
    || !entry.scopes.every(scope => typeof scope === 'string')) return null;
  return entry;
}
const pricingAllowed = entry => ['comparison', 'store-discovery', 'live-pricing'].every(scope => entry?.scopes?.includes(scope));
function partnerConfig(id, mode = 'prices') {
  const entry = approval(id);
  const base = marketUrl(entry?.endpoint);
  const permitted = mode === 'promotions' ? entry?.scopes.includes('promotions') && entry?.scopes.includes('display') : pricingAllowed(entry);
  if (!permitted || !base || base.search || base.hash || !validKey(entry.credentialEnv) || !/^[A-Z][A-Z0-9_]+$/.test(entry.credentialEnv)
    || !Array.isArray(entry.sourceHosts) || !entry.sourceHosts.length
    || !entry.sourceHosts.every(host => typeof host === 'string' && /^[a-z0-9.-]+$/i.test(host))
    || !process.env[entry.credentialEnv]) return null;
  return { base: base.href.replace(/\/$/, ''), token: process.env[entry.credentialEnv],
    hosts: new Set(entry.sourceHosts.map(host => host.toLowerCase())) };
}
export const opdAuthorized = () => pricingAllowed(approval('walmart-opd')) && approval('walmart-opd').scopes.includes('catalog');
const instacartAuthorized = () => approval('instacart')?.scopes?.includes('shopping-handoff') === true
  && Boolean(process.env.INSTACART_API_KEY);

export function adapterDashboard(connections = {}) {
  return Object.entries(names).map(([id, name]) => {
    const entry = approval(id);
    const partner = !['walmart-opd', 'instacart', 'flipp'].includes(id) && partnerConfig(id);
    const media = !['walmart-opd', 'instacart'].includes(id) && partnerConfig(id, 'promotions');
    const direct = id === 'kroger' && connections.kroger?.configured === true;
    const credentials = id === 'walmart-opd' ? Boolean(process.env.WALMART_CONSUMER_ID && process.env.WALMART_CLIENT_ID && process.env.WALMART_CLIENT_SECRET)
      : id === 'instacart' ? Boolean(process.env.INSTACART_API_KEY)
        : direct || Boolean(entry?.credentialEnv && process.env[entry.credentialEnv]);
    const enabled = id === 'walmart-opd' ? opdAuthorized() && providerStatus().Walmart === 'Configured for live requests'
      : id === 'instacart' ? instacartAuthorized() : direct || Boolean(partner || media);
    const previous = health.get(id);
    return { id, name, authorization: direct ? 'Developer API active'
      : entry ? 'Approval recorded' : contacted.has(id) ? 'Inquiry submitted' : 'Approval required',
      credentials: credentials ? 'Configured' : 'Not configured', enabled,
      capabilities: id === 'walmart-opd' ? ['Store discovery', 'Pickup quotes', 'Catalog and UPC matching']
        : id === 'instacart' ? ['Shopping handoff'] : [...(direct ? ['Store discovery', 'Product search', 'Store price presence'] : []),
          ...(partner ? ['Live quotes', 'Product and UPC matching'] : []),
          ...(media ? ['Authorized promotions'] : [])],
      health: direct && !partner && !media ? 'Ready for store and product lookup'
        : enabled ? previous?.health ?? 'Awaiting first retrieval'
        : id === 'walmart-opd' && credentials && opdAuthorized() ? 'Catalog import required' : 'Disabled',
      lastChecked: previous?.checked ?? null, lastSuccess: previous?.success ?? null,
      restrictions: direct ? 'Store and product search are active. Cross-retailer comparison and shopper cart use separate capability gates.'
        : restrictions[id] ?? 'Requires retailer-approved store, quote and display scope before activation.' };
  });
}

async function partnerRequest(config, action, payload) {
  const response = await fetch(config.base + '/' + action, { method: 'POST', redirect: 'error',
    signal: AbortSignal.timeout(8_000), headers: { authorization: 'Bearer ' + config.token, 'content-type': 'application/json' },
    body: JSON.stringify(payload) });
  if (!response.ok) { await response.body?.cancel(); throw new Error('Partner feed unavailable'); }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Partner feed has no response');
  const chunks = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 2_000_000) { await reader.cancel(); throw new Error('Partner response too large'); }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function partnerStores(rows, id, zip, radius) {
  if (!Array.isArray(rows) || rows.length > 100) throw new Error('Invalid store response');
  const seen = new Set();
  return rows.flatMap(row => {
    const methods = [...new Set(Array.isArray(row?.methods) ? row.methods.filter(method => validMethods.includes(method)) : [])];
    if (!validKey(row?.id) || row.zip !== zip || seen.has(row.id) || !text(row.address, 250) || !text(row.name)
      || !methods.length || typeof row.distance !== 'number' || row.distance < 0 || row.distance > radius) return [];
    seen.add(row.id);
    return [{ id: row.id, storeKey: id + ':' + row.id, retailer: names[id], retailerId: id,
      name: text(row.name), address: text(row.address, 250), distance: row.distance, methods,
      roadMiles: Number.isFinite(row.roadMiles) && row.roadMiles >= 0 && row.roadMiles <= 250 ? row.roadMiles : null }];
  }).sort((a,b) => a.distance - b.distance);
}
export function normalizePartnerQuote(row, id, store, item, zip, hosts, receivedAt = Date.now()) {
  const source = marketUrl(row?.sourceUrl);
  const size = text(row?.size, 100);
  const pkg = normalizePackage(size);
  const captured = Date.parse(row?.retrievedAt);
  if (!source || !hosts.has(source.hostname) || !store || !item || row.zip !== zip || row.storeId !== store.id
    || !store.methods.includes(row.method) || !validKey(row.productId) || !text(row.name) || !pkg
    || row.available !== true || row.currency !== 'USD' || !isCents(row.priceCents) || row.priceCents === 0
    || !Number.isFinite(captured) || captured > receivedAt + 30_000 || receivedAt - captured > 15 * 60_000
    || typeof row.membershipRequired !== 'boolean') return null;
  if (item.upc && gtinKey(item.upc) !== (gtinKey(row.gtin) ?? gtinKey(row.upc))) return null;
  if (!item.generic && item.brand && keyText(item.brand) !== keyText(row.brand)) return null;
  if (item.matchMode === 'exact-name' && !item.upc && keyText(item.name) !== keyText(row.name)) return null;
  if (item.size && keyText(item.size) !== keyText(size)) {
    const wanted = normalizePackage(item.size);
    const amount=wanted?convert(pkg.qty,pkg.unit,wanted.unit):null;
    if (amount===null || Math.abs(amount-wanted.qty)>wanted.qty*0.0001) return null;
  }
  return { retailer: names[id], retailerId: id, storeKey: store.storeKey, store, lineId: item.id,
    productId: row.productId, offerId: row.productId, name: text(row.name), brand: text(row.brand),
    upc: gtinKey(row.upc) ? row.upc : '', gtin: gtinKey(row.gtin) ? row.gtin : '', size, package: pkg, zip,
    method: row.method, available: true, currency: 'USD', priceCents: row.priceCents, retrievedAt: new Date(captured).toISOString(),
    url: source.href, sourceUrl: source.href, membershipRequired: row.membershipRequired,
    membershipFeeCents: isCents(row.membershipFeeCents) ? row.membershipFeeCents : null,
    fulfillmentFeeCents: isCents(row.fulfillmentFeeCents) ? row.fulfillmentFeeCents : null,
    maxPacks: Number.isSafeInteger(row.maxPacks) && row.maxPacks > 0 ? row.maxPacks : null,
    taxPerPackCents: isCents(row.taxPerPackCents) ? row.taxPerPackCents : null,
    depositPerPackCents: isCents(row.depositPerPackCents) ? row.depositPerPackCents : null,
    coupons: Array.isArray(row.coupons) ? row.coupons.slice(0,12).filter(coupon => validKey(coupon?.id)).map(coupon => ({
      id: id + ':' + coupon.id, group: text(coupon.group,60), minPacks: coupon.minPacks, maxUses: coupon.maxUses,
      discountCents: coupon.discountCents, startsAt: text(coupon.startsAt,40), endsAt: text(coupon.endsAt,40),
      membersOnly: coupon.membersOnly, requiresClip: coupon.requiresClip, withPromotion: coupon.withPromotion,
      methods: Array.isArray(coupon.methods) ? coupon.methods.filter(method => validMethods.includes(method)) : [],
      stackableWith: Array.isArray(coupon.stackableWith) ? coupon.stackableWith.filter(validKey).slice(0,8).map(key => id + ':' + key) : [],
    })) : [],
    promotion: row.promotion && typeof row.promotion === 'object' ? {
      type: text(row.promotion.type, 12), startsAt: text(row.promotion.startsAt, 40), endsAt: text(row.promotion.endsAt, 40),
      limitGroups: row.promotion.limitGroups, quantity: row.promotion.quantity, totalCents: row.promotion.totalCents,
      buy: row.promotion.buy, free: row.promotion.free, membersOnly: row.promotion.membersOnly, sameSku: row.promotion.sameSku,
    } : null };
}
function enabledPartners() {
  return Object.keys(names).filter(id => !['walmart-opd', 'instacart', 'flipp'].includes(id))
    .map(id => [id, partnerConfig(id)]).filter(([, config]) => config);
}
async function connected(id, fn) {
  try {
    const result = await fn();
    record(id, result.health ?? 'Healthy', result.success !== false);
    return result;
  } catch {
    record(id, 'Unavailable');
    return { stores: [], offers: [], health: 'Unavailable' };
  }
}
async function partnerDiscovery(id, config, zip, radius) {
  const data = await partnerRequest(config, 'stores', { zip, radius });
  return partnerStores(data.stores, id, zip, radius);
}
export async function marketDiscover(zip, radius) {
  const tasks = enabledPartners().map(([id, config]) => connected(id, async () => ({
    stores: await partnerDiscovery(id, config, zip, radius),
  })));
  if (opdAuthorized() && process.env.WALMART_CONSUMER_ID && process.env.WALMART_CLIENT_ID && process.env.WALMART_CLIENT_SECRET) {
    tasks.push(connected('walmart-opd', async () => {
      const result = await legacyDiscover(zip, radius, { includeInstacart: false });
      const success = result.status.Walmart !== 'Store lookup unavailable';
      return { stores: result.stores.map(store => ({ ...store, storeKey: 'walmart:' + store.id, retailerId: 'walmart-opd' })),
        success, health: success ? 'Healthy' : 'Unavailable' };
    }));
  }
  const snapshots = await Promise.all(tasks);
  return { stores: snapshots.flatMap(result => result.stores), nearbyRetailers: [], status: publicationStatus() };
}
export function publicationStatus() {
  return {
    Walmart: opdAuthorized() ? providerStatus().Walmart : 'Authorization required',
    'Sam’s Club': adapterDashboard().find(row => row.id === 'sams-club').health,
    Instacart: instacartAuthorized() ? 'Shopping handoff enabled' : 'Authorization required',
  };
}
export function marketAvailability() {
  const partners = enabledPartners().map(([id]) => id);
  const walmartDiscovery = opdAuthorized()
    && Boolean(process.env.WALMART_CONSUMER_ID && process.env.WALMART_CLIENT_ID && process.env.WALMART_CLIENT_SECRET);
  const pricing = walmartDiscovery && providerStatus().Walmart === 'Configured for live requests'
    ? [...partners, 'walmart-opd'] : partners;
  return {
    groceryPrices: pricing.length > 0,
    storeDiscovery: partners.length > 0 || walmartDiscovery,
    clubPrices: pricing.some(id => ['sams-club', 'costco', 'bjs'].includes(id)),
    promotions: Object.keys(names).some(id => !['walmart-opd', 'instacart'].includes(id) && partnerConfig(id, 'promotions')),
    priceWatch: pricing.some(id => approval(id)?.scopes.includes('monitoring')),
    shoppingHandoff: instacartAuthorized(),
  };
}
export async function marketPrices(zip, radius, items, preferred, { monitor=false }={}) {
  const tasks = enabledPartners().filter(([id])=>!monitor||approval(id)?.scopes.includes('monitoring')).map(([id, config]) => connected(id, async () => {
    const stores = (await partnerDiscovery(id, config, zip, radius))
      .sort((a,b) => Number(preferred.includes(b.storeKey)) - Number(preferred.includes(a.storeKey))).slice(0, 4);
    if (!stores.length) return { stores, offers: [] };
    const mapped = new Map(items.map(item => [item.id, item]));
    const found = new Map(stores.map(store => [store.id, store]));
    const data = await partnerRequest(config, 'prices', { zip, storeIds: [...found.keys()], items });
    if (!Array.isArray(data.offers) || data.offers.length > 500) throw new Error('Invalid quote response');
    const offers = data.offers.map(row => normalizePartnerQuote(row, id, found.get(row?.storeId), mapped.get(row?.lineId), zip, config.hosts)).filter(Boolean);
    const rejected = data.offers.filter(row => row?.available === true).length - offers.length;
    return { stores, offers, success: !rejected || offers.length > 0, health: rejected ? 'Some quotes failed verification' : 'Healthy' };
  }));
  let walmartStatus = publicationStatus().Walmart;
  if (opdAuthorized() && walmartStatus === 'Configured for live requests' && (!monitor||approval('walmart-opd')?.scopes.includes('monitoring'))) {
    tasks.push(connected('walmart-opd', async () => {
      const result = await walmartPrices(zip, radius, items,
        preferred.filter(key => key.startsWith('walmart:')).map(key => key.slice(8)));
      walmartStatus = result.status.Walmart;
      const success = !/unavailable/i.test(walmartStatus);
      return { ...result, offers: result.offers.filter(row => row.store?.address && row.package)
        .map(row => ({ ...row, sourceUrl: row.url, retailerId: 'walmart-opd', method: 'Pickup' })),
        success, health: success ? 'Healthy' : walmartStatus };
    }));
  }
  const responses = await Promise.all(tasks);
  const offers = withHistory(responses.flatMap(result => result.offers ?? []));
  const affiliations={ 'walmart-opd':'walmart', 'walmart-gateway':'walmart', safeway:'albertsons' };
  const independentRetailers=new Set(offers.map(offer=>affiliations[offer.retailerId]??offer.retailerId)).size;
  return { offers, stores: responses.flatMap(result => result.stores ?? []), independentRetailers, verifiedCrossRetailer:independentRetailers>=2,
    summary: offers.length ? 'Verified prices returned' : 'No verified prices are available for this search.',
    status: { ...publicationStatus(), Walmart: walmartStatus },
    coverage: Object.fromEntries(items.map(item => [item.id, offers.some(offer => offer.lineId === item.id)
      ? 'Verified offers available' : 'No verified in-stock price found'])) };
}
export async function marketHandoff(items) {
  if (!instacartAuthorized()) throw Object.assign(new Error('Approved Instacart shopping-handoff access is required.'), { status: 503 });
  try {
    const link = await shopOnInstacart(items);
    record('instacart', 'Healthy', true);
    return link;
  } catch (error) { record('instacart', 'Unavailable'); throw error; }
}
export async function marketPromotions(zip, radius) {
  const jobs = Object.keys(names).filter(id => !['walmart-opd','instacart'].includes(id)).map(id => [id, partnerConfig(id,'promotions')])
    .filter(([,config]) => config);
  const sources = await Promise.all(jobs.map(([id,config]) => connected(id, async () => {
    const data = await partnerRequest(config, 'promotions', { zip, radius });
    if (!Array.isArray(data.promotions) || data.promotions.length > 500) throw new Error('Invalid promotions response');
    const now = Date.now();
    return { promotions: data.promotions.flatMap(row => {
      const url = marketUrl(row.sourceUrl);
      const captured = Date.parse(row.retrievedAt), from = Date.parse(row.startsAt), to = Date.parse(row.endsAt);
      if (!validKey(row.id) || row.zip !== zip || !promotionKinds.includes(row.kind) || !text(row.title)
        || !url || !config.hosts.has(url.hostname) || !Number.isFinite(captured) || captured > now + 30_000
        || now - captured > 24 * 60 * 60_000 || !Number.isFinite(from) || !Number.isFinite(to) || now < from || now >= to) return [];
      return [{ id: id + ':' + row.id, retailerId: id, retailer: text(row.retailerName) || names[id],
        title: text(row.title), product: text(row.product), kind: row.kind, sourceUrl: url.href,
        store: text(row.store,200), startsAt: new Date(from).toISOString(), expires: new Date(to).toISOString(),
        eligibility: text(row.eligibility,500), terms: text(row.terms,500), limit: text(row.limit,120),
        requiresClip: row.requiresClip === true, retrievedAt: new Date(captured).toISOString(), zip }];
    }) };
  })));
  return { promotions: sources.flatMap(row => row.promotions ?? []), enabled: jobs.map(([id]) => names[id]),
    unavailable: jobs.filter((_,index) => sources[index].health === 'Unavailable').map(([id]) => names[id]) };
}
