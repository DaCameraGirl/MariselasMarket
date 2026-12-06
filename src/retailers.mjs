import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { convert, keyText } from '../public/domain.mjs';
import { gtinKey, normalizePackage as parseSize } from '../public/pricing.mjs';

const walmartBase = 'https://developer.api.walmart.com/api-proxy/service';
const instacartBase = 'https://connect.instacart.com/idp/v1';
export const walmartCatalog = process.env.WALMART_CATALOG_PATH || 'data/walmart-catalog.sqlite';
const consumer = process.env.WALMART_CONSUMER_ID;
const clientId = process.env.WALMART_CLIENT_ID;
const clientSecret = process.env.WALMART_CLIENT_SECRET;
const instacartKey = process.env.INSTACART_API_KEY;
const walmartEnabled = Boolean(consumer && clientId && clientSecret);
const instacartEnabled = Boolean(instacartKey);
const authHeaders = { 'wm_consumer.id': consumer };
let token = null;
let tokenPending = null;

async function json(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(10_000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error('Retailer rejected the request'), { upstreamStatus: response.status });
  }
  return response.json();
}

async function walmartToken() {
  if (!walmartEnabled) throw new Error('Walmart partner access is unconfigured');
  if (token?.until > Date.now()) return token.value;
  if (!tokenPending) {
    tokenPending = (async () => {
      const data = await json(walmartBase + '/identity/oauth/v1/token', {
        method: 'POST',
        headers: { ...authHeaders, 'content-type': 'application/x-www-form-urlencoded', 'cache-control': 'no-cache' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }),
      });
      if (typeof data.access_token !== 'string' || !data.access_token) throw new Error('Invalid Walmart token response');
      token = { value: data.access_token, until: Date.now() + Math.max(0, Number(data.expires_in) - 60) * 1000 };
      return token.value;
    })().finally(() => { tokenPending = null; });
  }
  return tokenPending;
}

export async function walmart(path, payload) {
  const call = async () => json(walmartBase + path, {
    method: payload ? 'POST' : 'GET',
    headers: { ...authHeaders, authorization: 'Bearer ' + await walmartToken(), 'content-type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  try {
    return await call();
  } catch (error) {
    if (error.upstreamStatus !== 401) throw error;
    token = null;
    return call();
  }
}

export function walmartStores(data, radius) {
  const points = data?.payload?.accessPointList;
  if (data?.status !== 'OK' || !Array.isArray(points)) throw new Error('Invalid Walmart location response');
  const stores = new Map();
  for (const row of points) {
    if (typeof row.fulfillmentStoreId !== 'string' || !/^\d{1,8}$/.test(row.fulfillmentStoreId)) continue;
    const distance = row.distance?.measurementValue;
    if (typeof distance !== 'number' || distance < 0 || distance > radius
      || row.distance?.unitOfMeasure?.toLowerCase() !== 'miles') continue;
    const id = row.fulfillmentStoreId;
    const address = row.serviceAddress;
    const method = ({ INSTORE_PICKUP: 'Pickup', INSTOREPICKUP: 'Pickup', DELIVERY: 'Delivery' })[row.fulfillmentType];
    if (!method) continue;
    const existing = stores.get(id) ?? { id, retailer: 'Walmart', name: 'Walmart #' + id,
      distance, address: [address?.addressLineOne, address?.city, address?.state].filter(Boolean).join(', '), methods: [] };
    if (!existing.methods.includes(method)) existing.methods.push(method);
    existing.distance = Math.min(existing.distance, distance);
    if (method === 'Pickup' && row.accessPointName) existing.name = row.accessPointName;
    stores.set(id, existing);
  }
  return [...stores.values()].sort((a, b) => a.distance - b.distance);
}
const findWalmartStores = async (zip, radius) => walmartStores(await walmart(
  '/affil/storeservice/v1/storeServiceLocator?storesLimit=20', { payload: { postalCode: zip } },
), radius);

function instacart(path, payload) {
  return json(instacartBase + path, {
    method: payload ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + instacartKey, accept: 'application/json', 'content-type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
  });
}

export function providerStatus() {
  return {
    Walmart: !walmartEnabled ? 'Authorization required' : existsSync(walmartCatalog)
      ? 'Configured for live requests' : 'Catalog import required',
    "Sam’s Club": 'Club-specific pricing connection unavailable',
    Instacart: instacartEnabled ? 'Discovery and shopping links configured' : 'Authorization required',
  };
}

export async function discover(zip, radius, { includeInstacart = true } = {}) {
  const tasks = await Promise.allSettled([
    walmartEnabled ? findWalmartStores(zip, radius) : [],
    includeInstacart && instacartEnabled ? instacart('/retailers?' + new URLSearchParams({ postal_code: zip, country_code: 'US' }))
      .then(data => {
        if (!Array.isArray(data.retailers)) throw new Error('Invalid Instacart response');
        return data.retailers.filter(row => typeof row.name === 'string' && row.name && typeof row.retailer_key === 'string')
          .map(row => ({ key: row.retailer_key, name: row.name,
            pricing: 'Available on Instacart when you choose a store' }));
      }) : [],
  ]);
  const status = providerStatus();
  if (tasks[0].status === 'rejected') status.Walmart = 'Store lookup unavailable';
  if (tasks[1].status === 'rejected') status.Instacart = 'Retailer lookup unavailable';
  return { stores: tasks[0].value ?? [], nearbyRetailers: tasks[1].value ?? [], status };
}

const instacartUnits = { pack: 'package', lb: 'pound', oz: 'ounce', g: 'gram', kg: 'kilogram',
  'fl oz': 'fluid ounce', pt: 'pint', qt: 'quart', gal: 'gallon', ml: 'milliliter', l: 'liter',
  tbsp: 'tablespoon', tsp: 'teaspoon' };
export async function shopOnInstacart(items) {
  if (!instacartEnabled) throw Object.assign(new Error('Instacart authorization is required.'), { status: 503 });
  const data = await instacart('/products/products_link', {
    title: "Marisela’s Market grocery list",
    link_type: 'shopping_list',
    expires_in: 7,
    line_items: items.map(item => ({
      name: item.name + (item.size ? ', ' + item.size : ''),
      line_item_measurements: [{ quantity: item.qty, unit: instacartUnits[item.unit] ?? item.unit }],
      ...(item.brand && !item.generic ? { filters: { brand_filters: [item.brand] } } : {}),
    })),
  });
  const url = new URL(data.products_link_url);
  if (url.protocol !== 'https:' || !['instacart.com', 'www.instacart.com', 'shop.instacart.com'].includes(url.hostname)
    || url.port || url.username || url.password) throw new Error('Invalid Instacart link');
  return url.href;
}

function matchesSize(label, preferred) {
  if (!preferred || keyText(label) === keyText(preferred)) return true;
  const actual = parseSize(label), wanted = parseSize(preferred);
  if (!actual || !wanted) return false;
  const amount = convert(actual.qty, actual.unit, wanted.unit);
  return amount !== null && Math.abs(amount - wanted.qty) <= wanted.qty * 0.0001;
}

function searchCatalog(catalog, item) {
  if (item.upc) {
    const gtin = gtinKey(item.upc);
    if (!gtin) return [];
    const candidates = [gtin, gtin.slice(-13), gtin.slice(-12), gtin.slice(-8)];
    return catalog.prepare('SELECT offerId, productId, upc, gtin, name, brand, size, url FROM products WHERE upc IN (?,?,?,?) OR gtin IN (?,?,?,?) LIMIT 50')
      .all(...candidates, ...candidates).filter(row => (gtinKey(row.gtin) ?? gtinKey(row.upc)) === gtin && matchesSize(row.size, item.size)).slice(0, 5);
  }
  const tokens = keyText(item.name).split(' ').filter(Boolean);
  if (!tokens.length) return [];
  const query = tokens.map(word => '"' + word + '"' + (word.length >= 4 ? '*' : '')).join(' AND ');
  const products = catalog.prepare(`SELECT offerId, productId, upc, gtin, name, brand, size, url
    FROM products WHERE products MATCH ? ORDER BY rank LIMIT 50`).all(query);
  return products.filter(p => (item.matchMode !== 'exact-name' || keyText(item.name) === keyText(p.name))
    && (!item.brand || item.generic || keyText(p.brand) === keyText(item.brand))
    && matchesSize(p.size, item.size))
    .sort((a, b) => Number(keyText(b.brand) === keyText(item.brand)) - Number(keyText(a.brand) === keyText(item.brand)))
    .slice(0, 5);
}

export function normalizeWalmartPrice(quote, product, lineId, store, zip, retrievedAt) {
  const retail = quote?.currentPrice?.currentValue;
  if (String(quote?.storeId) !== store.id || quote?.offerId !== product.offerId
    || typeof quote?.availability !== 'string' || quote.availability.toUpperCase() !== 'AVAILABLE' || retail?.currencyUnit !== 'USD'
    || typeof retail.currencyAmount !== 'number' || !(retail.currencyAmount > 0)) return null;
  const cents = Math.round(retail.currencyAmount * 100);
  if (!Number.isSafeInteger(cents) || cents < 1) return null;
  const knownLimits = [quote.availableQuantity, quote.maxQuantity]
    .filter(n => typeof n === 'number' && Number.isFinite(n) && n >= 0);
  if (knownLimits.includes(0)) return null;
  const unitPrice = quote.currentPrice?.unitValue;
  return {
    ...product, lineId, retailer: 'Walmart', storeKey: 'walmart:' + store.id, store,
    zip, retrievedAt, available: true, currency: 'USD', priceCents: cents, package: parseSize(product.size),
    maxPacks: knownLimits.length ? Math.floor(Math.min(...knownLimits)) : null,
    unitPrice: unitPrice?.currencyUnit === 'USD' && typeof unitPrice.currencyAmount === 'number' ? unitPrice.currencyAmount : null,
    unitPriceDisplay: typeof quote.unitPriceDisplay === 'string' ? quote.unitPriceDisplay : '',
  };
}

export async function livePrices(zip, radius, items, storeIds) {
  const result = { offers: [], stores: [], status: providerStatus(), coverage: {} };
  if (result.status.Walmart !== 'Configured for live requests') return result;
  try {
    result.stores = (await findWalmartStores(zip, radius))
      .filter(store => store.methods.includes('Pickup'))
      .sort((a,b) => Number(storeIds.includes(b.id)) - Number(storeIds.includes(a.id))).slice(0, 4);
    if (!result.stores.length) {
      result.status.Walmart = 'No eligible pickup stores in this radius';
      return result;
    }
    const matches = new Map();
    const catalog = new DatabaseSync(walmartCatalog, { readOnly: true });
    try {
      for (const item of items) {
        for (const product of searchCatalog(catalog, item)) {
          const entries = matches.get(product.offerId) ?? [];
          entries.push({ product, lineId: item.id });
          matches.set(product.offerId, entries);
        }
      }
    } finally { catalog.close(); }
    const ids = [...matches.keys()];
    let partial = false;
    let successes = 0;
    const deadline = Date.now() + 35_000;
    for (let start = 0; start < ids.length; start += 20) {
      if (Date.now() >= deadline) { partial = true; break; }
      const offerIds = ids.slice(start, start + 20);
      const requests = await Promise.allSettled(result.stores.map(async store => {
        const data = await walmart('/affil/catalog-api/v2/product/items/price-availability/', {
          offerIds, storeIds: [Number(store.id)], zipCode: zip,
        });
        if (!['OK', 'PARTIAL'].includes(data?.status) || !Array.isArray(data.payload)) throw new Error('Invalid quote response');
        const stamp = new Date().toISOString();
        const offers = data.payload.filter(quote => offerIds.includes(quote?.offerId)).flatMap(quote =>
          matches.get(quote.offerId).map(({ product, lineId }) => normalizeWalmartPrice(quote, product, lineId, store, zip, stamp))
            .filter(Boolean));
        return { offers, partial: data.status === 'PARTIAL' };
      }));
      for (const request of requests) {
        if (request.status === 'rejected') partial = true;
        else {
          successes++;
          result.offers.push(...request.value.offers);
          partial ||= request.value.partial;
        }
      }
    }
    result.status.Walmart = partial ? (successes ? 'Some quotes unavailable' : 'Live pricing unavailable') : 'Live lookup complete';
    for (const item of items) result.coverage[item.id] = result.offers.some(offer => offer.lineId === item.id)
      ? 'Verified offers available' : 'No verified in-stock price found';
  } catch {
    result.status.Walmart = 'Live pricing unavailable';
  }
  return result;
}
