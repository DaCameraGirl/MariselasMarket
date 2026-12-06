import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { walmart, walmartCatalog } from './retailers.mjs';
import { opdAuthorized } from './provider-registry.mjs';

if (!opdAuthorized()) throw new Error('Record approved Walmart OPD catalog and comparison scope before importing.');

const categories = (process.env.WALMART_CATEGORY_IDS ?? '').split(',').map(value => value.trim()).filter(Boolean);
if (!categories.length || !categories.every(id => /^\d+$/.test(id))) {
  throw new Error('Set WALMART_CATEGORY_IDS to approved numeric Walmart catalog category IDs.');
}
await mkdir(dirname(walmartCatalog), { recursive: true });
const pending = walmartCatalog + '.' + process.pid + '.tmp';
let db = new DatabaseSync(pending);
let count = 0;
try {
  db.exec(`CREATE VIRTUAL TABLE products USING fts5(
    offerId UNINDEXED, productId UNINDEXED, upc UNINDEXED, gtin UNINDEXED,
    name, brand UNINDEXED, size UNINDEXED, url UNINDEXED, tokenize='unicode61 remove_diacritics 2'
  );
  CREATE TABLE seen (id TEXT PRIMARY KEY) WITHOUT ROWID;
  BEGIN;`);
  const insert = db.prepare('INSERT INTO products VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const seen = db.prepare('INSERT OR IGNORE INTO seen VALUES (?)');
  for (const category of categories) {
    const data = await walmart('/affil/catalog-api/v2/product/feeds/items?categoryId=' + category);
    if (!Array.isArray(data.product_snapshot_data) || !data.product_snapshot_data.length) throw new Error('Catalog is unavailable');
    for (const signed of data.product_snapshot_data) {
      const url = new URL(signed);
      if (url.origin !== 'https://storage.googleapis.com' || url.username || url.password) throw new Error('Unexpected catalog storage origin');
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(180_000) });
      if (!response.ok || !response.body) throw new Error('Catalog download failed');
      const input = Readable.fromWeb(response.body);
      const stream = response.headers.get('content-encoding')?.includes('gzip') ? input : input.pipe(createGunzip());
      for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
        if (!line.trim()) continue;
        const row = JSON.parse(line);
        if (row.marketplace === true || !/^[0-9a-f]{32}$/i.test(row.offerId ?? '') || !row.name
          || !/^\d+$/.test(String(row.itemId)) || !seen.run(row.offerId).changes) continue;
        let size = row.size;
        if (typeof size === 'string' && size.startsWith('[')) {
          try {
            const parsed = JSON.parse(size);
            size = Array.isArray(parsed) && parsed.length === 1 ? parsed[0] : '';
          } catch { size = ''; }
        }
        if (!size || typeof size !== 'string') {
          size = row.name.match(/(?:,|\s)\s*(\d+(?:\.\d+)?\s*(?:fl\.?\s*oz\.?|oz|lbs?|kg|g|ml|l|gal|qt|pt|ct|count|pack))\s*$/i)?.[1] ?? '';
        }
        insert.run(row.offerId, String(row.productId ?? row.itemId), String(row.upc ?? ''),
          String(row.gtin ?? ''), String(row.name), String(row.brandName ?? ''), size, 'https://www.walmart.com/ip/' + row.itemId);
        count++;
      }
    }
  }
  if (!count) throw new Error('No usable Walmart catalog products were imported.');
  db.exec('DROP TABLE seen; COMMIT;');
  db.close();
  db = null;
  await rename(pending, walmartCatalog);
  console.log('Imported ' + count + ' catalog products.');
} catch {
  db?.close();
  await rm(pending, { force: true });
  console.error('Walmart catalog import failed. Verify credentials, permissions, category IDs, and catalog access.');
  process.exitCode = 1;
}
