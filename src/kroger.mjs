import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { db } from './database.mjs';
import { convert, gtinKey, keyText } from '../public/domain.mjs';
import { normalizePackage } from '../public/pricing.mjs';

const base = 'https://api.kroger.com/v1';
const id = process.env.KROGER_CLIENT_ID ?? '';
const secret = process.env.KROGER_CLIENT_SECRET ?? '';
const origin = URL.parse(process.env.MARKET_ORIGIN ?? '');
const key = Buffer.from(process.env.MARKET_RETAILER_TOKEN_KEY ?? '', 'base64url');
const redirect = origin?.protocol === 'https:' && !origin.username && !origin.password && !origin.port
  ? origin.origin + '/api/kroger/oauth/callback' : null;
const cartReady = Boolean(id && secret && redirect && key.length === 32
  && process.env.MARKET_SECURE_COOKIES === 'true' && process.env.KROGER_CART_SCOPE_CONFIRMED === 'true');
let appToken;
let pending;
const fault = (status, message) => Object.assign(new Error(message), { status });
const hash = value => createHash('sha256').update(value).digest('base64url');
const nonce = () => randomBytes(32).toString('base64url');

async function krogerRequest(path, { method = 'GET', token, body, form } = {}) {
  const response = await fetch(base + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(10_000),
    headers: { accept: 'application/json',
      ...(token ? { authorization: 'Bearer ' + token } : {}),
      ...(form ? { authorization: 'Basic ' + Buffer.from(id + ':' + secret).toString('base64'),
        'content-type': 'application/x-www-form-urlencoded' } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}) },
    body: form ? new URLSearchParams(form) : body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw fault(response.status === 401 ? 401 : 502, 'Kroger rejected the request. Check permissions and try again.');
  }
  return response.status === 204 ? null : response.json();
}

async function tokenForApp() {
  if (!id || !secret) throw fault(503, 'Kroger credentials are unavailable.');
  if (appToken?.expires > Date.now()) return appToken.value;
  pending ??= krogerRequest('/connect/oauth2/token', {
    method: 'POST', form: { grant_type: 'client_credentials', scope: 'product.compact' },
  }).then(data => {
    if (typeof data?.access_token !== 'string' || !data.access_token || !Number.isFinite(data.expires_in)) {
      throw fault(502, 'Kroger returned an invalid token.');
    }
    appToken = { value: data.access_token, expires: Date.now() + Math.max(0, data.expires_in - 60) * 1000 };
    return appToken.value;
  }).finally(() => { pending = null; });
  return pending;
}

export function krogerStatus() {
  return { configured: Boolean(id && secret), cartReady, callback: redirect };
}

export async function krogerStores(zip) {
  if (!/^\d{5}$/.test(zip)) throw fault(400, 'Enter a five-digit ZIP code.');
  const query = new URLSearchParams({ 'filter.zipCode.near': zip, 'filter.limit': '20' });
  const data = await krogerRequest('/locations?' + query, { token: await tokenForApp() });
  if (!Array.isArray(data?.data)) throw fault(502, 'Kroger returned an invalid store list.');
  return data.data.map(row => ({ id: row.locationId, name: row.name,
    address: [row.address?.addressLine1, row.address?.city, row.address?.state, row.address?.zipCode].filter(Boolean).join(', '),
    chain: row.chain, phone: row.phone })).filter(row => /^\d{8}$/.test(row.id ?? '') && row.name);
}

export async function krogerProducts(term, locationId) {
  if (typeof term !== 'string' || !term.trim() || term.length > 100 || !/^\d{8}$/.test(locationId ?? '')) {
    throw fault(400, 'Enter a product and select a Kroger store.');
  }
  const query = new URLSearchParams({ 'filter.term': term.trim(), 'filter.locationId': locationId, 'filter.limit': '20' });
  const data = await krogerRequest('/products?' + query, { token: await tokenForApp() });
  if (!Array.isArray(data?.data)) throw fault(502, 'Kroger returned an invalid product list.');
  const retrievedAt = new Date().toISOString();
  return data.data.map(row => ({ productId: row.productId, upc: row.upc, name: row.description,
    locationId, retrievedAt, source: 'Kroger Products API',
    brand: row.brand, items: Array.isArray(row.items) ? row.items.map(item => ({ itemId: item.itemId,
      size: item.size, regular: item.price?.regular ?? null, promo: item.price?.promo ?? null,
      fulfillment: item.fulfillment ?? null })).filter(item => item.itemId) : [] }))
    .filter(row => row.productId && row.name);
}

const ignoredWords = new Set(['and', 'for', 'the', 'with', 'fresh', 'original', 'natural']);
const words = value => new Set(keyText(value).split(' ').filter(word => word.length > 1 && !ignoredWords.has(word)));
const cents = value => {
  const result = Math.round(Number(value) * 100);
  return Number.isSafeInteger(result) && result > 0 && result <= 100_000_000 ? result : null;
};
function productScore(item, product, productItem) {
  const exactUpc = Boolean(item.upc && gtinKey(item.upc) === gtinKey(product.upc));
  if (item.upc && !exactUpc) return null;
  const requested = words(item.name), found = words(product.name);
  const matched = [...requested].filter(word => found.has(word)).length;
  if (!exactUpc && (!requested.size || !matched)) return null;
  const normalizedName = keyText(product.name), wantedName = keyText(item.name);
  if (!exactUpc && item.matchMode === 'exact-name' && !normalizedName.includes(wantedName)) return null;
  const wantedBrand = keyText(item.brand), foundBrand = keyText(product.brand);
  if (!item.generic && wantedBrand && wantedBrand !== foundBrand) return null;
  let score = exactUpc ? 10_000 : matched / requested.size * 100;
  if (wantedBrand && wantedBrand === foundBrand) score += 30;
  if (normalizedName.includes(wantedName)) score += 25;
  const wantedPackage = normalizePackage(item.size), productPackage = normalizePackage(productItem.size);
  if (wantedPackage && productPackage) {
    const converted = convert(productPackage.qty, productPackage.unit, wantedPackage.unit);
    if (converted !== null) score += Math.max(0, 20 - Math.abs(converted - wantedPackage.qty) / wantedPackage.qty * 20);
  }
  return { score, exactUpc, package: productPackage };
}
function basketCandidate(item, product, productItem, store) {
  const ranking = productScore(item, product, productItem);
  const priceCents = cents(productItem.promo) ?? cents(productItem.regular);
  if (!ranking || !priceCents || !ranking.package) return null;
  const coverage = item.unit === 'pack' ? 1 : convert(ranking.package.qty, ranking.package.unit, item.unit);
  if (!(coverage > 0)) return null;
  const packs = Math.ceil(item.qty / coverage - 1e-10);
  if (!Number.isSafeInteger(packs) || packs < 1 || packs > 99) return null;
  const fulfillment = productItem.fulfillment && typeof productItem.fulfillment === 'object' ? productItem.fulfillment : {};
  const available = fulfillment.curbside === true || fulfillment.delivery === true || fulfillment.inStore === true;
  const method = fulfillment.curbside ? 'Pickup' : fulfillment.delivery ? 'Delivery' : 'Shelf';
  const availableLabel = fulfillment.curbside ? 'Pickup availability returned by Kroger'
    : fulfillment.delivery ? 'Delivery availability returned by Kroger'
      : fulfillment.inStore ? 'In-store availability returned by Kroger' : 'Availability not provided by Kroger';
  return { score:ranking.score, exactUpc:ranking.exactUpc, lineId:item.id, retailer:'Kroger', retailerId:'kroger',
    storeKey:'kroger:' + store.id, store, method, offerId:productItem.itemId, productId:product.productId,
    name:product.name, brand:product.brand ?? '', upc:product.upc ?? '', size:productItem.size,
    package:ranking.package, priceCents, regularPriceCents:cents(productItem.regular), available,
    availabilityStatus:availableLabel, currency:'USD', maxPacks:packs, retrievedAt:product.retrievedAt,
    source:'Kroger Products API', unitPriceDisplay:'$' + (priceCents / ranking.package.qty / 100).toFixed(2)
      + ' per ' + ranking.package.unit };
}

async function krogerStore(locationId) {
  if (!/^\d{8}$/.test(locationId ?? '')) throw fault(400, 'Choose a Kroger store.');
  const data = await krogerRequest('/locations/' + locationId, { token: await tokenForApp() });
  const row = data?.data;
  if (!row || row.locationId !== locationId || !row.name) throw fault(502, 'Kroger returned an invalid store.');
  return { id:row.locationId, name:row.name,
    address:[row.address?.addressLine1,row.address?.city,row.address?.state,row.address?.zipCode].filter(Boolean).join(', '),
    zip:row.address?.zipCode ?? '' };
}

export async function krogerBasket(items, locationId) {
  if (!Array.isArray(items) || !items.length || items.length > 30) throw fault(400, 'Choose between 1 and 30 grocery items.');
  const store = await krogerStore(locationId);
  const offers = [], coverage = {};
  for (let start = 0; start < items.length; start += 4) {
    const group = items.slice(start, start + 4);
    const results = await Promise.allSettled(group.map(item => krogerProducts(item.upc || [item.brand,item.name].filter(Boolean).join(' '), locationId)));
    for (let index = 0; index < group.length; index++) {
      const item = group[index], result = results[index];
      if (result.status !== 'fulfilled') {
        coverage[item.id] = 'Kroger could not check this item. Try it again.';
        continue;
      }
      const candidates = result.value.flatMap(product => product.items.map(productItem => basketCandidate(item, product, productItem, store)).filter(Boolean))
        .sort((a, b) => b.score - a.score || a.priceCents - b.priceCents).slice(0, 3);
      offers.push(...candidates);
      coverage[item.id] = candidates.length ? candidates.length + ' Kroger match' + (candidates.length === 1 ? '' : 'es') + ' found'
        : 'No package-compatible Kroger price was returned.';
    }
  }
  return { store, offers, coverage, verifiedCrossRetailer:false,
    summary:offers.length ? 'Kroger returned current store product matches for review' : 'Kroger returned no package-compatible matches' };
}

function encrypt(value, member) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('kroger|' + member));
  return Buffer.concat([iv, cipher.update(value, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64url');
}
function decrypt(value, member) {
  const data = Buffer.from(value, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
  decipher.setAAD(Buffer.from('kroger|' + member));
  decipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString('utf8');
}

export function startKrogerLink(actor) {
  if (!actor || !cartReady) throw fault(503, 'Kroger cart linking is unavailable.');
  const state = nonce(), verifier = nonce();
  db.prepare('DELETE FROM kroger_oauth WHERE expires<=? OR member=?').run(Date.now(), actor.id);
  db.prepare('INSERT INTO kroger_oauth VALUES (?,?,?,?)').run(hash(state), actor.id, verifier, Date.now() + 8 * 60_000);
  const url = new URL(base + '/connect/oauth2/authorize');
  for (const [name, value] of Object.entries({ response_type: 'code', client_id: id, redirect_uri: redirect,
    scope: 'cart.basic:write', state, code_challenge: hash(verifier), code_challenge_method: 'S256' })) url.searchParams.set(name, value);
  return { url: url.href };
}

export async function completeKrogerLink(actor, state, code) {
  if (!actor || !cartReady || !/^[\w-]{43}$/.test(state ?? '') || typeof code !== 'string' || !code || code.length > 2048) {
    throw fault(400, 'Kroger link expired. Start again.');
  }
  const row = db.prepare('DELETE FROM kroger_oauth WHERE hash=? AND member=? AND expires>? RETURNING verifier')
    .get(hash(state), actor.id, Date.now());
  if (!row) throw fault(400, 'Kroger link expired. Start again.');
  const result = await krogerRequest('/connect/oauth2/token', { method: 'POST',
    form: { grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: row.verifier } });
  if (typeof result?.access_token !== 'string' || result.access_token.length < 8 || result.access_token.length > 6000
    || !Number.isFinite(result.expires_in) || result.expires_in <= 0
    || typeof result.scope !== 'string' || !result.scope.split(/\s+/).includes('cart.basic:write')) {
    throw fault(502, 'Kroger did not grant cart access.');
  }
  db.prepare(`INSERT INTO kroger_links VALUES (?,?,?,?) ON CONFLICT(member)
    DO UPDATE SET token=excluded.token,refresh=excluded.refresh,expires=excluded.expires`)
    .run(actor.id, encrypt(result.access_token, actor.id),
      typeof result.refresh_token === 'string' ? encrypt(result.refresh_token, actor.id) : null,
      Date.now() + Math.min(result.expires_in, 24 * 60 * 60) * 1000);
}

export function krogerLinked(actor) {
  if (!actor || !cartReady) return false;
  return Boolean(db.prepare('SELECT 1 FROM kroger_links WHERE member=? AND (expires>? OR refresh IS NOT NULL)')
    .get(actor.id, Date.now()));
}

async function shopperToken(actor) {
  const row = db.prepare('SELECT token,refresh,expires FROM kroger_links WHERE member=?').get(actor.id);
  if (!row) throw fault(401, 'Link your Kroger account first.');
  if (row.expires > Date.now() + 30_000) return decrypt(row.token, actor.id);
  if (!row.refresh) throw fault(401, 'Reconnect your Kroger cart.');
  const result = await krogerRequest('/connect/oauth2/token', { method: 'POST',
    form: { grant_type: 'refresh_token', refresh_token: decrypt(row.refresh, actor.id) } });
  if (typeof result?.access_token !== 'string' || result.access_token.length < 8 || result.access_token.length > 6000
    || !Number.isFinite(result.expires_in) || result.expires_in <= 0) {
    throw fault(502, 'Kroger returned an invalid refreshed token.');
  }
  db.prepare('UPDATE kroger_links SET token=?,refresh=?,expires=? WHERE member=?')
    .run(encrypt(result.access_token, actor.id), result.refresh_token
      ? encrypt(result.refresh_token, actor.id) : row.refresh,
    Date.now() + Math.min(result.expires_in, 24 * 60 * 60) * 1000, actor.id);
  return result.access_token;
}

export async function addToKrogerCart(actor, items, confirmed) {
  if (!actor || !cartReady || !krogerLinked(actor)) throw fault(401, 'Link your Kroger account first.');
  if (confirmed !== true || !Array.isArray(items) || !items.length || items.length > 50
    || !items.every(item => /^\d{8,14}$/.test(item?.upc ?? '') && Number.isInteger(item.quantity)
      && item.quantity >= 1 && item.quantity <= 99 && ['PICKUP', 'DELIVERY'].includes(item.modality))) {
    throw fault(400, 'Confirm the exact UPCs, quantities and fulfillment before adding to Kroger cart.');
  }
  await krogerRequest('/cart/add', { method: 'PUT', token: await shopperToken(actor), body: { items } });
  return { added: items.length };
}

export function unlinkKroger(actor) {
  if (!actor) throw fault(401, 'Sign in first.');
  db.prepare('DELETE FROM kroger_links WHERE member=?').run(actor.id);
  db.prepare('DELETE FROM kroger_oauth WHERE member=?').run(actor.id);
  return { ok: true };
}
