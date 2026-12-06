import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';

const approved = new Set((process.env.MARKET_RECIPE_HOSTS ?? '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean));
export const recipeLinksAvailable = () => approved.size > 0;
const reserved = new BlockList();
for (const [ip, bits] of [['0.0.0.0',8], ['10.0.0.0',8], ['100.64.0.0',10], ['127.0.0.0',8], ['169.254.0.0',16],
  ['172.16.0.0',12], ['192.0.0.0',24], ['192.168.0.0',16], ['198.18.0.0',15], ['224.0.0.0',4], ['240.0.0.0',4]]) {
  reserved.addSubnet(ip, bits);
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
const publicAddress = ({ address, family }) => family === 4 ? !reserved.check(address) : family === 6 && globalV6.check(address,'ipv6')
  && !/^2001:(?:db8|0):/i.test(address);
const error = (status, message) => Object.assign(new Error(message), { status });
const text = (value, limit) => typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ')
  .replace(/&(?:amp|quot|apos|nbsp|gt|lt|#39);/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) : '';
function recipes(value) {
  if (Array.isArray(value)) return value.flatMap(recipes);
  if (!value || typeof value !== 'object') return [];
  const types = Array.isArray(value['@type']) ? value['@type'] : [value['@type']];
  if (types.some(type => type === 'Recipe' || typeof type === 'string' && /schema\.org\/Recipe\/?$/.test(type))) return [value];
  return recipes(value['@graph']);
}
function instructions(value) {
  if (Array.isArray(value)) return value.flatMap(instructions);
  if (typeof value === 'string') return [text(value, 1200)];
  if (value?.itemListElement) return instructions(value.itemListElement);
  return value?.text ? [text(value.text, 1200)] : [];
}
export function recipeMetadata(markup) {
  for (const match of markup.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/\btype\s*=\s*(['"])application\/ld\+json\1/i.test(match[1])) continue;
    let data;
    try { data = JSON.parse(match[2]); } catch { continue; }
    for (const record of recipes(data)) {
      if (!text(record.name,100) || !Array.isArray(record.recipeIngredient)) continue;
      const servings = String(Array.isArray(record.recipeYield) ? record.recipeYield[0] : record.recipeYield ?? '').match(/\d{1,3}/)?.[0];
      const time = /PT(?:(\d+)H)?(?:(\d+)M)?/i.exec(record.totalTime ?? '');
      return { name: text(record.name,100), baseServings: Math.min(100, Number(servings) || 4),
        minutes: time ? Number(time[1] ?? 0) * 60 + Number(time[2] ?? 0) : null,
        ingredientText: record.recipeIngredient.slice(0,120).map(line => text(line,300)).filter(Boolean),
        instructions: instructions(record.recipeInstructions).filter(Boolean).join('\n').slice(0,3500) };
    }
  }
  return null;
}
export async function importRecipeLink(raw) {
  const url = URL.parse(raw);
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password || isIP(url.hostname) || !approved.has(url.hostname)) {
    throw error(400, 'This recipe host is not approved. Paste the ingredients and instructions instead.');
  }
  const addresses = await lookup(url.hostname, { all: true, verbatim: true });
  if (!addresses.length || !addresses.every(publicAddress)) throw error(400, 'The approved host did not resolve to a public address.');
  const chosen = addresses[0];
  const html = await new Promise((resolve, reject) => {
    const req = request(url, { signal: AbortSignal.timeout(9000), headers: { accept: 'text/html', 'accept-encoding': 'identity' },
      lookup: (_, options, done) => options.all ? done(null, [chosen]) : done(null, chosen.address, chosen.family) }, response => {
      if (response.statusCode !== 200 || !/^text\/html\b/i.test(response.headers['content-type'] ?? '')) {
        response.resume(); reject(error(502, 'The approved recipe page is unavailable.')); return;
      }
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > 4_000_000) req.destroy(error(413, 'The recipe page is too large.'));
        else chunks.push(chunk);
      });
      response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      response.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
  const recipe = recipeMetadata(html);
  if (!recipe) throw error(422, 'This page did not provide structured recipe ingredients.');
  return { ...recipe, sourceUrl: url.href };
}
