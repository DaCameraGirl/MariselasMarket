const fdaEndpoint = 'https://api.fda.gov/food/enforcement.json';
const fsisEndpoint = 'https://www.fsis.usda.gov/fsis/api/recall/v/1';
const cache = new Map();
const pending = new Map();
const fdaHome = 'https://www.fda.gov/safety/recalls-market-withdrawals-safety-alerts';
const fsisHome = 'https://www.fsis.usda.gov/recalls';
const clip = (value, length = 1000) => typeof value === 'string' ? value.trim().slice(0, length) : '';
const cleanHtml = value => clip(value, 10000).replace(/<[^>]*>/g, ' ').replace(/&(?:nbsp|amp|quot|lt|gt);/g, ' ').replace(/\s+/g, ' ').slice(0, 1500);
function day(value) {
  if (value === undefined || value === null || value === '') return '';
  if (/^\d{8}$/.test(String(value))) return String(value).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) ? new Date(stamp).toISOString().slice(0, 10) : '';
}
function officialFsisUrl(value) {
  try {
    const url = new URL(value, fsisHome);
    if (url.hostname === 'www.fsis.usda.gov' && !url.port && !url.username && !url.password && /^\/recalls-alerts\//.test(url.pathname)) {
      return 'https://www.fsis.usda.gov' + url.pathname;
    }
  } catch {}
  return fsisHome;
}
function codeList(text, kind) {
  const prefix = kind === 'upc' ? '(?:UPC|GTIN)(?:[- ]?(?:A|8|12|13|14))?(?:\\s+codes?)?'
    : '(?:LOT(?:\\s+(?:CODES?|NUMBERS?|NO\\.?))?|BATCH(?:\\s+NO\\.?)?)';
  const expression = new RegExp('\\b' + prefix + '\\s*[:#]?\\s*([\\d][\\d -]{6,21}\\d|[A-Z0-9][A-Z0-9-]{1,28})', 'gi');
  return [...new Set([...text.matchAll(expression)].map(match => match[1].trim()))].slice(0, 40);
}
export function fdaRecall(raw) {
  const id = clip(raw.recall_number, 25);
  if (!id) return null;
  const details = clip([raw.code_info, raw.more_code_info].filter(Boolean).join(' '), 2500);
  const product = clip(raw.product_description, 850);
  const href = fdaEndpoint + '?' + new URLSearchParams({ search: 'recall_number:"' + id.replace(/[^A-Z0-9-]/gi, '') + '"', limit: '1' });
  return { id, agency: 'FDA', product, firm: clip(raw.recalling_firm, 200), details, date: day(raw.report_date ?? raw.recall_initiation_date),
    reason: clip(raw.reason_for_recall, 500), sourceUrl: href,
    upcs: codeList(product + ' ' + details, 'upc'), lots: codeList(details, 'lot') };
}
export function fsisRecall(raw) {
  const title = cleanHtml(raw.field_title ?? raw.title ?? raw.recall_title);
  const id = clip(String(raw.recall_number ?? raw.field_recall_number ?? raw.id ?? raw.nid ?? title.slice(0, 120)), 120);
  if (!id || !title) return null;
  const details = cleanHtml(raw.product_items ?? raw.recalled_products ?? raw.field_recalled_products ?? raw.description ?? raw.field_recall_summary);
  return { id, agency: 'USDA FSIS', product: title, firm: clip(raw.establishment_name ?? raw.field_establishment_name ?? raw.establishment, 200), details,
    date: day(raw.recall_date ?? raw.field_recall_date ?? raw.date ?? raw.field_year),
    reason: cleanHtml(raw.reason_for_recall ?? raw.field_reason_for_recall ?? raw.recall_reason),
    sourceUrl: officialFsisUrl(raw.recall_url ?? raw.path ?? raw.url ?? raw.view_node),
    upcs: codeList(title + ' ' + details, 'upc'), lots: codeList(details, 'lot') };
}
async function refresh(name) {
  const fda = name === 'FDA';
  const endpoint = fda ? fdaEndpoint + '?' + new URLSearchParams({ limit: '100', sort: 'report_date:desc' }) : fsisEndpoint;
  const response = await fetch(endpoint, { signal: AbortSignal.timeout(9000), redirect: 'error', headers: { accept: 'application/json' } });
  if (!response.ok) { await response.body?.cancel(); throw new Error('Official feed unavailable'); }
  const reader = response.body.getReader();
  let size = 0;
  const chunks = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 12_000_000) { await reader.cancel(); throw new Error('Official feed exceeded size limit'); }
    chunks.push(value);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const rows = fda ? data.results : Array.isArray(data) ? data : data.results ?? data.recalls ?? data.data;
  if (!Array.isArray(rows)) throw new Error('Official feed format changed');
  const notices = rows.map(fda ? fdaRecall : fsisRecall).filter(Boolean).sort((a,b) => b.date.localeCompare(a.date)).slice(0, 100);
  if (rows.length && !notices.length) throw new Error('Official records have no readable notices');
  const item = { name, state: 'available', fetchedAt: new Date().toISOString(), publishedThrough: fda ? day(data.meta?.last_updated) : '',
    home: fda ? fdaHome : fsisHome, notices };
  cache.set(name, item);
  return item;
}
async function source(name) {
  const recent = cache.get(name);
  if (recent && Date.now() - Date.parse(recent.fetchedAt) < 30 * 60 * 1000) return recent;
  if (!pending.has(name)) pending.set(name, refresh(name).catch(() =>
    recent ? { ...recent, state: 'stale' } : { name, state: 'unavailable', home: name === 'FDA' ? fdaHome : fsisHome, notices: [] }
  ).finally(() => pending.delete(name)));
  return pending.get(name);
}
export const getRecalls = () => Promise.all(['FDA', 'USDA FSIS'].map(source));
