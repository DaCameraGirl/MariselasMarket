import { readFileSync } from 'node:fs';
import { db } from './database.mjs';

const categories = ['Kitchen', 'Groceries', 'Pets', 'Cleaning', 'Appliances', 'Family essentials', 'Household services'];
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const safeUrl = value => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url.href : '';
  } catch { return ''; }
};
const affiliateUrl = value => {
  const safe = safeUrl(value);
  if (!safe) return '';
  const hostname = new URL(safe).hostname.toLowerCase();
  return hostname === 'click.linksynergy.com' || hostname.endsWith('.linksynergy.com') ? safe : '';
};
const readJson = path => {
  if (!path) return {};
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return {}; }
};
const permission = (partner, scope) => partner?.enabled === true && partner?.status === 'active'
  && Array.isArray(partner.scopes) && partner.scopes.includes(scope)
  && Number.isFinite(Date.parse(partner.checkedAt)) && Date.parse(partner.checkedAt) <= Date.now() + 5 * 60_000
  && Date.now() - Date.parse(partner.checkedAt) < 25 * 60 * 60_000;
const publishable = partner => ['links','web','mobile-web'].every(scope => permission(partner,scope));
const publisher = actor => actor?.role === 'owner' && actor.email?.toLowerCase() === process.env.MARKET_PUBLISHER_EMAIL?.toLowerCase()
  && Boolean(process.env.MARKET_PUBLISHER_EMAIL);
const paused = mid => db.prepare('SELECT disabled FROM affiliate_partner_controls WHERE mid=?').get(String(mid))?.disabled === 1;

export function catalog() {
  const settings = readJson(process.env.MARKET_AFFILIATE_CONFIG);
  const data = readJson(process.env.MARKET_AFFILIATE_DATA);
  const partners = settings.partners ?? {};
  const stamp = Date.parse(data.syncedAt);
  const fresh = Number.isFinite(stamp) && stamp <= Date.now() + 5 * 60_000
    && Date.now() - stamp < 25 * 60 * 60_000;
  const products = fresh && Array.isArray(data.products) ? data.products.filter(row => {
    const partner = partners[String(row.mid)];
    const required = row.sponsored ? 'sponsored' : row.deal ? 'promotions' : 'products';
    return !paused(row.mid) && permission(partner, required) && publishable(partner)
      && /^[a-z0-9-]{2,100}$/.test(row.slug ?? '') && typeof row.name === 'string'
      && row.name.length <= 180 && categories.includes(row.category) && affiliateUrl(row.link)
      && (!row.expiresAt || Date.parse(row.expiresAt) > Date.now())
      && (!row.priceCents || Number.isSafeInteger(row.priceCents) && row.priceCents > 0);
  }).map(row => ({ slug:row.slug, mid:row.mid, merchant:String(row.merchant ?? '').slice(0,80),
    name:row.name, category:row.category, description:String(row.description ?? '').slice(0,500),
    link:affiliateUrl(row.link), priceCents:row.priceCents ?? null, currency:row.currency === 'USD' ? 'USD' : null,
    deal:row.deal === true, sponsored:row.sponsored === true, expiresAt:row.expiresAt ?? null,
    syncedAt:data.syncedAt })) : [];
  return { products, categories, syncedAt:fresh ? data.syncedAt : null };
}

function shell(title, description, body, canonical) {
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>' + escape(title) + ' | Marisela’s Market</title><meta name="description" content="' + escape(description) + '">'
    + (canonical.startsWith('/owner/') ? '<meta name="robots" content="noindex,nofollow">' : '')
    + '<link rel="canonical" href="https://mariselasmarket.com' + escape(canonical) + '"><link rel="stylesheet" href="/styles.css"></head>'
    + '<body><a class="skip" href="#main">Skip to content</a><header class="top market-header"><div class="shell top-inner">'
    + '<a class="brand" href="/">Marisela’s <strong>Market</strong></a><nav aria-label="Marketplace navigation">'
    + '<a href="/marketplace">Household marketplace</a><a href="/deals">Deals & sponsored offers</a><a href="/">Planning app</a>'
    + '</nav></div></header><main id="main" class="shell market-page">' + body + '</main>'
    + '<footer class="shell footer"><p>Some links may earn us a commission. We do not use commissions to rank BasketScout prices.</p>'
    + '<p>No personal shopping activity is collected here unless you choose anonymous click counting. Read our <a href="/marketplace/privacy">marketplace privacy choices</a>.</p></footer></body></html>';
}
const price = product => product.currency === 'USD' && product.priceCents
  ? '<p class="market-price">Catalog price: $' + (product.priceCents / 100).toFixed(2) + '</p><p class="micro muted">Feed price may change. Check the merchant before buying.</p>' : '';
const card = product => '<article class="panel market-card"><span class="eyebrow">' + escape(product.category) + '</span>'
  + '<h2><a href="/product/' + product.slug + '">' + escape(product.name) + '</a></h2><p>' + escape(product.merchant) + '</p>'
  + price(product) + (product.sponsored ? '<p class="pill">Sponsored offer</p>' : '')
  + '<p class="micro">We may earn a commission if you buy through this link.</p><a class="btn" href="/product/' + product.slug + '">View product</a></article>';
export function marketplacePage(kind, slug = '') {
  const { products, categories } = catalog();
  if (kind === 'privacy') return shell('Marketplace privacy', 'Marketplace privacy choices',
    '<h1>Marketplace privacy</h1><p>Affiliate links can tell the merchant that a visit came from Marisela’s Market. The merchant controls its own site and privacy policy.</p>'
    + '<p>We count product clicks only when you choose “Allow anonymous click count” on a product page. Counts are stored without your name, account, IP address, or household data. You can open the merchant link without this count.</p>', '/marketplace/privacy');
  if (kind === 'site-privacy') return shell('Privacy policy', 'How Marisela’s Market handles household and shopping data',
    '<h1>Privacy policy</h1><p>Marisela’s Market stores invited household accounts, meal plans, pantry, grocery lists, budgets, and receipts to provide synchronization. Guest plans stay on the device unless you choose to import them into an account. An optional encrypted offline copy stays on your device.</p>'
    + '<p>Location is used only after you choose or confirm a ZIP code. Receipt and barcode images are processed on your device. Retailer searches send the ZIP and search terms needed for that request to the approved provider. We do not sell household records.</p>'
    + '<p>Affiliate merchants receive a referral when you open an affiliate link. Anonymous click counts are optional. Account data can be exported or deleted from My account. For deletion instructions see <a href="/delete-account">Delete your account</a>.</p>'
    + '<p>Contact the publisher through the contact details listed on the DaCameraGirl Software Studios publisher website for privacy requests.</p>', '/privacy');
  if (kind === 'terms') return shell('Terms of service', 'Marisela’s Market terms of service',
    '<h1>Terms of service</h1><p>Marisela’s Market provides meal planning, household records, and shopping information. Retailer prices and availability can change; confirm details, taxes, fees, and eligibility at checkout. Purchases occur with the merchant under that merchant’s terms.</p>'
    + '<p>Use the service lawfully and keep your account credentials private. Household owners manage invitations and shared records. Affiliate relationships are disclosed beside shopping links. The service does not guarantee savings, product availability, or earnings.</p>'
    + '<p>For account deletion, open My account or see <a href="/delete-account">Delete your account</a>.</p>', '/terms');
  if (kind === 'delete') return shell('Delete your account', 'Delete a Marisela’s Market account and household data',
    '<h1>Delete your account</h1><p>Sign in to the <a href="/">Marisela’s Market app</a>, open <strong>My account</strong>, and choose <strong>Delete my account</strong>. Confirm with your password. A household owner’s deletion also removes the shared household record and invited members. Other members can delete only their own account.</p>'
    + '<p>Export your data from My account first if you want a copy. Remove a saved offline copy separately from the same menu. If you cannot sign in, contact the publisher using the contact details on the DaCameraGirl Software Studios publisher website.</p>', '/delete-account');
  if (kind === 'product') {
    const product = products.find(row => row.slug === slug);
    if (!product) return null;
    return shell(product.name, product.description || product.name, '<article class="panel market-detail"><a href="/marketplace">← Marketplace</a>'
      + '<span class="eyebrow">' + escape(product.category) + '</span><h1>' + escape(product.name) + '</h1><p>'
      + escape(product.description || product.merchant) + '</p><p>Sold by ' + escape(product.merchant) + '</p>' + price(product)
      + (product.sponsored ? '<p class="pill">Sponsored offer</p>' : '')
      + '<p><strong>We may earn a commission if you buy through this link.</strong></p>'
      + '<div class="actions"><a class="btn primary" href="' + escape(product.link) + '" rel="sponsored noopener noreferrer">Open merchant</a>'
      + '<a class="btn" href="/out/' + product.slug + '?count=1" rel="nofollow">Allow anonymous click count & open merchant</a></div>'
      + '<p class="micro muted">Your purchase and checkout take place on the merchant’s website. Product details and prices can change.</p></article>', '/product/' + slug);
  }
  const deals = kind === 'deals';
  const visible = products.filter(row => deals ? row.deal || row.sponsored : !row.deal && !row.sponsored);
  const heading = deals ? 'Deals & sponsored offers' : 'Household marketplace';
  const intro = deals ? 'Separate merchant promotions and paid placements, shown only while authorized and current.'
    : 'Explore useful household products and services from authorized partners.';
  const body = '<section class="page-head"><div><span class="eyebrow">Marisela’s Market</span><h1>' + heading + '</h1><p>' + intro + '</p></div></section>'
    + (deals ? '' : '<p class="market-categories">' + categories.map(row => '<span class="pill">' + escape(row) + '</span>').join(' ') + '</p>')
    + '<p class="micro">We may earn a commission if you buy through an affiliate link. Merchant commissions do not affect BasketScout rankings.</p>'
    + (visible.length ? '<div class="market-grid">' + visible.map(card).join('') + '</div>'
      : '<section class="panel"><h2>Offers are being prepared</h2><p>Products will appear after current partner and content permissions are verified.</p></section>');
  return shell(heading, intro, body, deals ? '/deals' : '/marketplace');
}

export function outbound(slug, count) {
  const product = catalog().products.find(row => row.slug === slug);
  if (!product) return null;
  if (count === true) db.prepare('INSERT INTO affiliate_clicks(product,day,clicks) VALUES (?,?,1) '
    + 'ON CONFLICT(product,day) DO UPDATE SET clicks=clicks+1').run(slug, new Date().toISOString().slice(0,10));
  return product.link;
}

export function revenue(actor) {
  if (!publisher(actor)) return null;
  const clicks = db.prepare('SELECT COALESCE(SUM(clicks),0) total FROM affiliate_clicks').get().total;
  const report = readJson(process.env.MARKET_AFFILIATE_REPORT);
  const partners = readJson(process.env.MARKET_AFFILIATE_CONFIG).partners ?? {};
  return { clicks, conversions: report.conversions ?? null, pendingCommissionsCents: report.pendingCommissionsCents ?? null,
    approvedCommissionsCents: report.approvedCommissionsCents ?? null, payoutsCents: report.payoutsCents ?? null,
    reportAsOf: report.asOf ?? null, reportSource: report.source ?? null,
    partners:Object.entries(partners).map(([mid,row]) => ({mid, name:String(row.name ?? '').slice(0,80),
      active:publishable(row), paused:paused(mid), enabled:publishable(row) && !paused(mid)})) };
}

export function setPartnerEnabled(actor, mid, enabled) {
  if (!publisher(actor)) return null;
  if (!/^\d{1,8}$/.test(String(mid)) || typeof enabled !== 'boolean') throw Object.assign(new Error('Invalid partner setting.'),{status:400});
  const row = readJson(process.env.MARKET_AFFILIATE_CONFIG).partners?.[String(mid)];
  if (!row || enabled && !publishable(row)) throw Object.assign(new Error('Partner is not currently authorized.'),{status:409});
  db.prepare('INSERT INTO affiliate_partner_controls(mid,disabled) VALUES (?,?) ON CONFLICT(mid) DO UPDATE SET disabled=excluded.disabled')
    .run(String(mid), enabled ? 0 : 1);
  return {mid:String(mid), enabled};
}

export function revenuePage(actor) {
  const data = revenue(actor);
  if (!data) return null;
  const money = value => value === null ? 'Unavailable from connected report' : '$' + (value / 100).toFixed(2);
  return shell('Publisher revenue', 'Private publisher revenue dashboard', '<h1>Publisher revenue</h1>'
    + '<p>Private reporting for the publisher account. Figures below come from recorded clicks and imported Rakuten reports.</p>'
    + '<div class="market-grid">' + [['Clicks',data.clicks],['Conversions',data.conversions ?? 'Unavailable from connected report'],
      ['Pending commissions',money(data.pendingCommissionsCents)],['Approved commissions',money(data.approvedCommissionsCents)],
      ['Payouts',money(data.payoutsCents)]].map(([label,value]) => '<section class="panel"><h2>' + escape(label)
      + '</h2><p class="market-price">' + escape(value) + '</p></section>').join('') + '</div>'
    + '<p class="micro">Report source: ' + escape(data.reportSource || 'No report imported') + '. As of: '
    + escape(data.reportAsOf || 'Not available') + '.</p><section class="panel"><h2>Partner controls</h2><p>Pause an authorized partner immediately. Re-enable only while its verified status remains current.</p><ul class="row-list">'
    + data.partners.map(row => '<li class="list-row"><span class="detail">' + escape(row.name || row.mid) + ' · '
      + escape(row.active ? row.paused ? 'Paused' : 'Active' : 'Unavailable') + '</span>'
      + (row.active ? '<button class="btn small" data-mid="' + escape(row.mid) + '" data-enable="'
        + (row.paused ? 'true' : 'false') + '">' + (row.paused ? 'Resume' : 'Pause') + '</button>' : '') + '</li>').join('')
    + '</ul><p id="partner-message" role="status"></p></section><script type="module" src="/publisher.mjs"></script>', '/owner/revenue');
}

export function sitemap(origin) {
  const pages = ['/marketplace', '/deals', '/marketplace/privacy', '/privacy', '/terms', '/delete-account',
    ...catalog().products.map(row => '/product/' + row.slug)];
  return '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
    + pages.map(path => '<url><loc>' + escape(origin + path) + '</loc></url>').join('') + '</urlset>';
}
