import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { findZip, lookup } from './location.mjs';
import { adapterDashboard, marketAvailability, marketDiscover, marketHandoff, marketPrices, marketPromotions, publicationStatus } from './provider-registry.mjs';
import { getRecalls } from './recalls.mjs';
import { importRecipeLink, recipeLinksAvailable } from './recipe-import.mjs';
import { discoverDining, quoteDining, restaurantStatus, releaseCheckout, cuisines } from './restaurants.mjs';
import { startRestaurantLink, completeRestaurantLink, restaurantAccountLinks, unlinkRestaurant } from './restaurant-oauth.mjs';
import { krogerStatus, krogerStores, krogerProducts, startKrogerLink, completeKrogerLink,
  krogerLinked, addToKrogerCart, unlinkKroger, krogerBasket } from './kroger.mjs';
import { accountInfo, authenticate, guestAccess, logout, privateMode, session, updateAccount,
  familyMembers, familyInvite, familyInvitations, revokeFamilyInvite, manageFamily, sharedChecklist, assignShopping,
  mealRequest, updateMemberProfile, householdActivity, exportHouseholdData, createListShare, listShares, revokeListShare, openListShare,
  deleteAccount } from './accounts.mjs';
import { gtinKey } from '../public/pricing.mjs';
import { tidy, units } from '../public/domain.mjs';
import { affiliateImage, marketplacePage, outbound, recommendations, receivePostback, revenue, revenuePage, setPartnerEnabled, sitemap } from './affiliate.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/app.mjs', ['app.mjs', 'text/javascript']],
  ['/publisher.mjs', ['publisher.mjs', 'text/javascript']],
  ['/recipes.mjs', ['recipes.mjs', 'text/javascript']],
  ['/state.mjs', ['state.mjs', 'text/javascript']],
  ['/views.mjs', ['views.mjs', 'text/javascript']],
  ['/domain.mjs', ['domain.mjs', 'text/javascript']],
  ['/pricing.mjs', ['pricing.mjs', 'text/javascript']],
  ['/price-notes.mjs', ['price-notes.mjs', 'text/javascript']],
  ['/household.mjs', ['household.mjs', 'text/javascript']],
  ...['receipt','meal-tools','pantry-tools','media','savings','route-tools','recall-match','expansion-view','offline','cook-order','restaurant-view'].map(name =>
    ['/' + name + '.mjs', [name + '.mjs', 'text/javascript']]),
  ['/manifest.webmanifest', ['manifest.webmanifest', 'application/manifest+json']],
  ['/worker.js', ['worker.js', 'text/javascript']],
  ['/icon-192.png', ['icon-192.png', 'image/png']],
  ['/icon-512.png', ['icon-512.png', 'image/png']],
  ['/market.webp', ['market.webp', 'image/webp']],
  ['/display.woff2', ['display.woff2', 'font/woff2']],
  ['/body.woff2', ['body.woff2', 'font/woff2']],
]);
const libs = new Map([
  ['/vendor/ocr/tesseract.min.js', ['tesseract.js/dist/tesseract.min.js','text/javascript']],
  ['/vendor/ocr/worker.min.js', ['tesseract.js/dist/worker.min.js','text/javascript']],
  ['/vendor/ocr/language/eng.traineddata.gz', ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz','application/gzip']],
  ['/vendor/barcode.js', ['@zxing/library/umd/index.min.js','text/javascript']],
]);
for (const name of ['tesseract-core', 'tesseract-core-simd', 'tesseract-core-lstm', 'tesseract-core-simd-lstm',
  'tesseract-core-relaxedsimd', 'tesseract-core-relaxedsimd-lstm']) {
  libs.set('/vendor/ocr/core/' + name + '.wasm.js', ['tesseract.js-core/' + name + '.wasm.js','text/javascript']);
  libs.set('/vendor/ocr/core/' + name + '.wasm', ['tesseract.js-core/' + name + '.wasm','application/wasm']);
}
const limits = new Map();
const accountLimits = new Map();
export function requirePrivateHosting(origin) {
  if (!privateMode || process.env.MARKET_SECURE_COOKIES !== 'true' || !origin?.startsWith('https://')) {
    throw new Error('Hosted review requires an HTTPS MARKET_ORIGIN, private accounts and secure cookies.');
  }
}
function sameOrigin(req, expectedOrigin, port) {
  const origin = req.headers.origin;
  return !origin || origin === expectedOrigin || (!expectedOrigin &&
    ['http://127.0.0.1:' + port, 'http://localhost:' + port].includes(origin));
}
function limitAccount(req) {
  const now = Date.now();
  for (const [key, record] of accountLimits) if (record.reset <= now) accountLimits.delete(key);
  const key = req.socket.remoteAddress;
  const record = accountLimits.get(key) ?? { count: 0, reset: now + 60_000 };
  if (++record.count > 10) throw new HttpError(429, 'Too many sign-in attempts. Try again in a minute.');
  accountLimits.set(key, record);
}
let inFlight = 0;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
function reply(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}
const escapeHtml=value=>String(value).replace(/[&<>"']/g,character=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;',
}[character]));
function sharedListPage(list) {
  const groups=[...new Set(list.items.map(item=>item.category))];
  const items=groups.map(category=>'<section><h2>'+escapeHtml(category)+'</h2><ul>'+list.items.filter(item=>item.category===category)
    .map(item=>'<li'+(item.checked?' class="done"':'')+'><span aria-hidden="true">'+(item.checked?'✓':'□')+'</span><strong>'+escapeHtml(item.name)
      +'</strong><small>'+escapeHtml(item.qty+' '+item.unit)+'</small></li>').join('')+'</ul></section>').join('');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    +'<meta name="robots" content="noindex,nofollow"><title>Shared grocery list · Marisela’s Market</title><link rel="stylesheet" href="/styles.css"></head>'
    +'<body><main class="shared-page shell"><a class="brand" href="/"><span class="logo"><i></i></span>Marisela’s <strong>Market</strong></a>'
    +'<div class="shared-board"><p class="eyebrow">Read-only household list</p><h1>'+escapeHtml(list.household)+'</h1><p class="muted">Week of '+escapeHtml(list.week)
    +'. Ask the household that shared this link to make changes.</p>'+items+'</div><p class="muted micro">This private link can expire or be revoked at any time.</p></main></body></html>';
}
async function readJson(req, limit = 64_000) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new HttpError(415, 'Expected application/json.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw new HttpError(413, 'Request is too large.');
    }
    chunks.push(chunk);
  }
  let parsed;
  try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'Invalid JSON.'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new HttpError(400, 'Expected a JSON object.');
  return parsed;
}
function prepareItems(body) {
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 100) {
    throw new HttpError(400, 'Send between 1 and 100 grocery items.');
  }
  const ids = new Set();
  return body.items.map(item => {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id || item.id.length > 400
      || ids.has(item.id) || typeof item.name !== 'string' || !tidy(item.name) || item.name.length > 100 ||
      !Number.isFinite(item.qty) || item.qty <= 0 || item.qty > 100_000 || !units.includes(item.unit)) {
      throw new HttpError(400, 'An item is missing a valid name, quantity, or unit.');
    }
    ids.add(item.id);
    if (item.upc && !gtinKey(item.upc)) throw new HttpError(400, 'Enter a UPC or GTIN with a valid check digit.');
    return { id: item.id, name: tidy(item.name), qty: item.qty, unit: item.unit, upc: item.upc || '',
      brand: typeof item.brand === 'string' ? tidy(item.brand).slice(0, 80) : '',
      size: typeof item.size === 'string' ? tidy(item.size).slice(0, 50) : '', generic: item.generic !== false,
      matchMode: item.matchMode === 'exact-name' ? 'exact-name' : 'review-equivalents' };
  });
}
function checkLocation(zip, radius) {
  if (typeof zip !== 'string' || !findZip(zip)) throw new HttpError(400, 'Choose a recognized U.S. ZIP code.');
  if (!Number.isInteger(radius) || radius < 1 || radius > 100) throw new HttpError(400, 'Choose a radius between 1 and 100 miles.');
}
async function withProviderLimit(req, callback) {
  const address = req.socket.remoteAddress;
  const now = Date.now();
  for (const [key, limit] of limits) if (limit.until <= now) limits.delete(key);
  const limit = limits.get(address) ?? { count: 0, until: now + 60_000 };
  if (limit.count >= 12 || inFlight >= 6) throw new HttpError(429, 'Too many requests. Try again shortly.');
  limits.set(address, limit);
  limit.count++;
  inFlight++;
  try { return await callback(); }
  finally { inFlight--; }
}

export async function handleRequest(req, res, { expectedOrigin, port } = {}) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=()');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; worker-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
  try {
    const url = new URL(req.url, 'http://local.invalid');
    if (url.pathname.startsWith('/api/')) {
      const postback = req.method === 'GET' && url.pathname.match(/^\/api\/rakuten\/postback\/([a-f0-9]{64})$/);
      if (postback) {
        if (req.url.length > 3000 || !receivePostback(postback[1], url.searchParams)) throw new HttpError(404, 'Not found.');
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        return res.end();
      }
      if (req.method === 'GET' && url.pathname === '/api/kroger/oauth/callback') {
        await completeKrogerLink(session(req), url.searchParams.get('state'), url.searchParams.get('code'));
        res.writeHead(303, { Location: '/#basket', 'Cache-Control': 'no-store' });
        return res.end();
      }
      const oauth = url.pathname.match(/^\/api\/restaurants\/oauth\/([a-z]+)$/);
      if (req.method==='GET' && oauth) {
        await completeRestaurantLink(session(req),oauth[1],url.searchParams.get('state'),url.searchParams.get('code'));
        res.writeHead(303,{ Location:'/#cook-order', 'Cache-Control':'no-store' });
        return res.end();
      }
      if (!sameOrigin(req, expectedOrigin, port) || req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) {
        throw new HttpError(403, 'Cross-origin requests are unavailable.');
      }
      const user = session(req);
      if (req.method === 'GET' && url.pathname === '/api/marketplace/recommendations') {
        return reply(res, 200, {products:recommendations(url.searchParams.get('category'))});
      }
      if (req.method === 'GET' && url.pathname === '/api/owner/revenue') {
        const data = revenue(user);
        if (!data) throw new HttpError(403, 'Publisher access required.');
        return reply(res, 200, data);
      }
      if (req.method === 'POST' && url.pathname === '/api/owner/partner') {
        const body = await readJson(req, 1000);
        const result = setPartnerEnabled(user, body.mid, body.enabled);
        if (!result) throw new HttpError(403, 'Publisher access required.');
        return reply(res, 200, result);
      }
      if (req.method === 'GET' && url.pathname === '/api/account') {
        if (user && url.searchParams.get('ifVersion') === String(user.version) && url.searchParams.get('role') === user.role) {
          return reply(res, 200, { email: user.email, role: user.role, version: user.version, unchanged: true });
        }
        return reply(res, 200, accountInfo(user));
      }
      if (req.method === 'POST' && ['/api/account/login', '/api/account/register'].includes(url.pathname)) {
        limitAccount(req);
        return reply(res, 200, await authenticate(req, res, await readJson(req), url.pathname.endsWith('/register')));
      }
      if (req.method === 'POST' && url.pathname === '/api/account/logout') {
        await readJson(req);
        logout(req, res);
        return reply(res, 200, { ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/account/save') {
        if (!user) throw new HttpError(401, 'Sign in to save this household.');
        return reply(res, 200, updateAccount(user, await readJson(req, 1_500_000)));
      }
      if (url.pathname.startsWith('/api/family/')) {
        if (!user) throw new HttpError(401, 'Sign in to use family sharing.');
        if (req.method === 'GET' && url.pathname === '/api/family/members') return reply(res, 200, { members: familyMembers(user) });
        if (req.method === 'GET' && url.pathname === '/api/family/invitations') return reply(res, 200, { invitations: familyInvitations(user) });
        if (req.method === 'GET' && url.pathname === '/api/family/activity') return reply(res, 200, { activity: householdActivity(user) });
        if (req.method === 'GET' && url.pathname === '/api/family/export') return reply(res, 200, exportHouseholdData(user));
        if (req.method === 'GET' && url.pathname === '/api/family/shares') return reply(res, 200, { shares: listShares(user) });
        if (req.method === 'POST') {
          const body = await readJson(req, 8000);
          if (url.pathname === '/api/family/invite') return reply(res, 200, familyInvite(user, body.role));
          if (url.pathname === '/api/family/invite/revoke') return reply(res, 200, revokeFamilyInvite(user, body.id));
          if (url.pathname === '/api/family/member') return reply(res, 200, { members: manageFamily(user, body.email, body.role) });
          if (url.pathname === '/api/family/profile') return reply(res, 200, { members: updateMemberProfile(user, body) });
          if (url.pathname === '/api/family/check') return reply(res, 200, sharedChecklist(user, body));
          if (url.pathname === '/api/family/assign') return reply(res, 200, assignShopping(user, body));
          if (url.pathname === '/api/family/meal') return reply(res, 200, mealRequest(user, body));
          if (url.pathname === '/api/family/share') return reply(res, 200, createListShare(user, body));
          if (url.pathname === '/api/family/share/revoke') return reply(res, 200, revokeListShare(user, body.id));
          if (url.pathname === '/api/family/delete-account') {
            limitAccount(req);
            return reply(res, 200, await deleteAccount(user, res, body));
          }
        }
      }
      if (!guestAccess && !user) throw new HttpError(401, 'Sign in for private review.');
      if (url.pathname.startsWith('/api/kroger/')) {
        if (req.method === 'GET' && url.pathname === '/api/kroger/status') {
          return reply(res, 200, { ...krogerStatus(), linked: krogerLinked(user) });
        }
        if (req.method === 'GET' && url.pathname === '/api/kroger/stores') {
          const zip = url.searchParams.get('zip');
          if (!zip || !findZip(zip)) throw new HttpError(400, 'Choose a recognized U.S. ZIP code.');
          return reply(res, 200, { stores: await withProviderLimit(req, () => krogerStores(zip)) });
        }
        if (req.method === 'GET' && url.pathname === '/api/kroger/products') {
          return reply(res, 200, { products: await withProviderLimit(req, () =>
            krogerProducts(url.searchParams.get('term'), url.searchParams.get('locationId'))) });
        }
        if (req.method === 'POST' && url.pathname === '/api/kroger/basket') {
          const body = await readJson(req);
          const items = prepareItems(body);
          return reply(res, 200, await withProviderLimit(req, () => krogerBasket(items, body.locationId)));
        }
        if (!user) throw new HttpError(401, 'Sign in before linking a Kroger cart.');
        if (req.method === 'POST' && url.pathname === '/api/kroger/link') {
          await readJson(req, 1000);
          return reply(res, 200, startKrogerLink(user));
        }
        if (req.method === 'POST' && url.pathname === '/api/kroger/unlink') {
          await readJson(req, 1000);
          return reply(res, 200, unlinkKroger(user));
        }
        if (req.method === 'POST' && url.pathname === '/api/kroger/cart') {
          const body = await readJson(req, 8000);
          return reply(res, 200, await withProviderLimit(req, () => addToKrogerCart(user, body.items, body.confirmed)));
        }
      }
      if (url.pathname.startsWith('/api/restaurants/')) {
        const action=url.pathname.split('/').at(-1);
        if (req.method==='GET' && action==='status') return reply(res,200,{providers:restaurantStatus(), linked:restaurantAccountLinks(user)});
        if (req.method==='POST') {
          const body=await readJson(req,8000);
          if (action==='search'||action==='quote') {
            checkLocation(body.zip,body.radius);
            if (action==='search') {
              return reply(res,200,await withProviderLimit(req,()=>discoverDining({zip:body.zip,radius:body.radius,
                category:cuisines.includes(body.category)?body.category:'Any',
                query:typeof body.query==='string'?tidy(body.query).slice(0,100):''})));
            }
            if (!Number.isInteger(body.servings)||body.servings<1||body.servings>100||!Number.isInteger(body.leftovers)
              ||body.leftovers<0||body.leftovers+body.servings>120||!Number.isSafeInteger(body.tip)||body.tip<0||body.tip>100_000
              ||body.method&&!['Pickup','Delivery'].includes(body.method)
              ||typeof body.restaurantId!=='string'||!/^[\w.-]{1,100}$/.test(body.restaurantId)) {
              throw new HttpError(400,'Enter valid servings, leftovers, and fulfillment details.');
            }
            const address=typeof body.address==='string'?tidy(body.address).slice(0,260):'';
            if (address && body.destinationConsent !== true) throw new HttpError(400,'Confirm permission to send your address for the delivery quote.');
            return reply(res,200,await withProviderLimit(req,()=>quoteDining({
              ...body,useLinked:body.useLinked===true,address:address||undefined,name:typeof body.name==='string'?tidy(body.name).slice(0,100):'',
              couponCode:typeof body.couponCode==='string'?tidy(body.couponCode).slice(0,60):'',
            },user)));
          }
          if (!user) throw new HttpError(401,'Sign in before linking accounts or opening a checkout.');
          if (action==='link') return reply(res,200,startRestaurantLink(user,body.provider));
          if (action==='unlink') return reply(res,200,unlinkRestaurant(user,body.provider));
          if (action==='checkout') return reply(res,200,releaseCheckout(body.handoff,user,body.confirmed));
        }
      }
      if (req.method === 'GET' && url.pathname === '/api/recalls') return reply(res, 200, { sources: await getRecalls() });
      if (req.method === 'POST' && url.pathname === '/api/recipe-link') {
        const body = await readJson(req, 4000);
        if (typeof body.url !== 'string' || body.url.length > 1800) throw new HttpError(400, 'Enter an approved recipe URL.');
        return reply(res, 200, await withProviderLimit(req, () => importRecipeLink(body.url)));
      }
      if (req.method === 'GET' && url.pathname === '/api/promotions') {
        const zip = url.searchParams.get('zip'), radius = Number(url.searchParams.get('radius'));
        checkLocation(zip, radius);
        return reply(res, 200, await withProviderLimit(req, () => marketPromotions(zip, radius)));
      }
      if (req.method === 'GET' && url.pathname === '/api/status') return reply(res, 200, {
        ...publicationStatus(),
        availability: { ...marketAvailability(), recipeLinks: recipeLinksAvailable() },
      });
      if (req.method === 'GET' && url.pathname === '/api/integrations') {
        return reply(res, 200, { retailers: adapterDashboard({ kroger: krogerStatus() }) });
      }
      if (req.method === 'GET' && url.pathname === '/api/location') return reply(res, 200, { places: lookup(url.searchParams) });
      if (req.method === 'GET' && url.pathname === '/api/stores') {
        const zip = url.searchParams.get('zip');
        const radius = Number(url.searchParams.get('radius'));
        checkLocation(zip, radius);
        return reply(res, 200, await withProviderLimit(req, () => marketDiscover(zip, radius)));
      }
      if (req.method === 'POST' && url.pathname === '/api/prices') {
        const body = await readJson(req);
        checkLocation(body.zip, body.radius);
        const items = prepareItems(body);
        const storeIds = body.storeIds ?? [];
        if (!Array.isArray(storeIds) || storeIds.length > 4 || !storeIds.every(id => typeof id === 'string' && /^\d{1,8}$/.test(id))) {
          throw new HttpError(400, 'Choose up to four local stores.');
        }
        const preferred = body.preferredStores ?? [];
        if (!Array.isArray(preferred) || preferred.length > 100 || !preferred.every(id => typeof id === 'string'
          && /^[\w.-]{1,40}:[\w.-]{1,100}$/.test(id))) throw new HttpError(400, 'Invalid preferred-store selection.');
        return reply(res, 200, await withProviderLimit(req,
          () => marketPrices(body.zip, body.radius, items, [...preferred, ...storeIds.map(id => 'walmart:' + id)], {monitor:body.monitor===true})));
      }
      if (req.method === 'POST' && url.pathname === '/api/instacart') {
        const items = prepareItems(await readJson(req));
        const link = await withProviderLimit(req, () => marketHandoff(items));
        return reply(res, 200, { link });
      }
      throw new HttpError(404, 'This API route does not exist.');
    }
    if (['GET','HEAD'].includes(req.method)) {
      const shared=url.pathname.match(/^\/shared-list\/([-\w]{43})$/);
      if(shared){
        const list=openListShare(shared[1]);
        if(!list) throw new HttpError(404,'This shared grocery list is unavailable or has expired.');
        const page=sharedListPage(list);
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'});
        return res.end(req.method==='HEAD'?undefined:page);
      }
      if (/^\/affiliate-image\/p-[a-f0-9]{24}\.(?:jpg|png|webp)$/.test(url.pathname)) {
        const name = affiliateImage(url.pathname);
        if (!name || !process.env.MARKET_AFFILIATE_DATA) throw new HttpError(404, 'Image unavailable.');
        const data = await readFile(join(dirname(process.env.MARKET_AFFILIATE_DATA), 'affiliate-images', name));
        const type = name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
        res.writeHead(200, {'Content-Type':type, 'Content-Length':data.length, 'Cache-Control':'public, max-age=3600'});
        return res.end(req.method === 'HEAD' ? undefined : data);
      }
      let page;
      if (url.pathname === '/marketplace') page = marketplacePage('marketplace', '', url.searchParams);
      else if (url.pathname === '/deals') page = marketplacePage('deals', '', url.searchParams);
      else if (url.pathname === '/marketplace/privacy') page = marketplacePage('privacy');
      else if (url.pathname === '/privacy') page = marketplacePage('site-privacy');
      else if (url.pathname === '/terms') page = marketplacePage('terms');
      else if (url.pathname === '/delete-account') page = marketplacePage('delete');
      else if (/^\/product\/[a-z0-9-]{2,100}$/.test(url.pathname)) page = marketplacePage('product', url.pathname.slice(9));
      else if (/^\/storefront\/[a-z0-9-]{2,80}$/.test(url.pathname)) page = marketplacePage('storefront', url.pathname.slice(12));
      else if (url.pathname === '/owner/revenue') page = revenuePage(session(req));
      if (url.pathname === '/owner/revenue' && !page) throw new HttpError(403, 'Publisher access required.');
      if (page) {
        res.writeHead(200, {'Content-Type':'text/html; charset=utf-8', 'Cache-Control': 'no-store'});
        return res.end(req.method === 'HEAD' ? undefined : page);
      }
      if (url.pathname === '/sitemap.xml') {
        const xml = sitemap(expectedOrigin || 'https://mariselasmarket.com');
        res.writeHead(200, {'Content-Type':'application/xml; charset=utf-8', 'Cache-Control':'no-cache'});
        return res.end(req.method === 'HEAD' ? undefined : xml);
      }
      if (url.pathname === '/robots.txt') {
        res.writeHead(200, {'Content-Type':'text/plain; charset=utf-8', 'Cache-Control':'no-cache'});
        return res.end(req.method === 'HEAD' ? undefined : 'User-agent: *\nDisallow: /owner/\nDisallow: /api/\nDisallow: /out/\nSitemap: https://mariselasmarket.com/sitemap.xml\n');
      }
      if (/^\/out\/[a-z0-9-]{2,100}$/.test(url.pathname)) {
        const link = outbound(url.pathname.slice(5), url.searchParams.get('count') === '1');
        if (!link) throw new HttpError(404, 'Product unavailable.');
        res.writeHead(303, {Location: link, 'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer'});
        return res.end();
      }
    }
    const library = libs.get(url.pathname);
    const asset = library ?? assets.get(url.pathname);
    if (!asset || !['GET', 'HEAD'].includes(req.method)) throw new HttpError(404, 'Page not found.');
    const [filename, type] = asset;
    const data = await readFile(new URL((library ? '../node_modules/' : '../public/') + filename, import.meta.url));
    res.writeHead(200, { 'Content-Type': type + (type.startsWith('text/') ? '; charset=utf-8' : ''),
      'Content-Length': data.length, 'Cache-Control': type.startsWith('text/') ? 'no-cache' : 'public, max-age=3600' });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch (error) {
    const status = error.status ?? (error.code === 'ENOENT' ? 404 : error.upstreamStatus ? 502 : 500);
    if (status === 500) console.error('Request failed', error.name, error.code ?? '');
    return reply(res, status, { error: error.status ? error.message : status === 404 ? 'File not found.' : 'Service unavailable. Try again shortly.' });
  }
}
