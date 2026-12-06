import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const zipFile = process.env.LAMBDA_TASK_ROOT ? join(process.env.LAMBDA_TASK_ROOT, 'data/geonames/US.txt')
  : new URL('../data/geonames/US.txt', import.meta.url);
const rows = readFileSync(zipFile, 'utf8')
  .trim().split(/\r?\n/).map(line => {
    const [, zip, city, stateName, state, , , , , lat, lon] = line.split('\t');
    return { zip, city, state, stateName, lat: Number(lat), lon: Number(lon) };
  });
const byZip = new Map(rows.map(row => [row.zip, row]));
const normalized = value => value.normalize('NFKD').replace(/\p{M}/gu, '').trim().toLowerCase();

export function distanceMiles(a, b) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
  return 3959 * 2 * Math.asin(Math.sqrt(Math.min(h, 1)));
}

export function lookup(query) {
  const zip = query.get('zip')?.trim();
  if (zip) return byZip.has(zip) ? [byZip.get(zip)] : [];
  const city = normalized(query.get('city') ?? '');
  const state = normalized(query.get('state') ?? '');
  if (city && state) {
    return rows.filter(row => normalized(row.city) === city
      && [row.state.toLowerCase(), normalized(row.stateName)].includes(state)).slice(0, 200);
  }
  if (!query.has('lat') || !query.has('lon') || !query.get('lat') || !query.get('lon')) return [];
  const lat = Number(query.get('lat'));
  const lon = Number(query.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return [];
  return rows.map(row => ({ ...row, distance: distanceMiles({ lat, lon }, row) }))
    .filter(row => Number.isFinite(row.distance) && row.distance <= 35)
    .sort((a, b) => a.distance - b.distance).slice(0, 5);
}

export const findZip = zip => byZip.get(zip);
