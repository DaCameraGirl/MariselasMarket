import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalog, marketplacePage, revenue, sitemap } from '../src/affiliate.mjs';
import { openDatabase, withDatabase } from '../src/database.mjs';

test('publishes only fresh explicitly approved partner content and keeps finance private', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'market-affiliate-'));
  const previous = Object.fromEntries(['MARKET_AFFILIATE_CONFIG','MARKET_AFFILIATE_DATA','MARKET_AFFILIATE_REPORT',
    'MARKET_PUBLISHER_EMAIL','MARKET_DB'].map(key => [key, process.env[key]]));
  t.after(async () => {
    for (const [key,value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    await rm(dir, {recursive:true,force:true});
  });
  const config = join(dir,'config.json'), data = join(dir,'data.json');
  process.env.MARKET_AFFILIATE_CONFIG = config;
  process.env.MARKET_AFFILIATE_DATA = data;
  process.env.MARKET_PUBLISHER_EMAIL = 'publisher@example.test';
  const checkedAt = new Date().toISOString();
  const product = {slug:'p-test-product',mid:53950,merchant:'Synthetic merchant',name:'Test filter',
    category:'Kitchen',link:'https://click.linksynergy.com/test',priceCents:1234,currency:'USD'};
  await writeFile(data,JSON.stringify({syncedAt:checkedAt,products:[product,{...product,slug:'p-pending',mid:47453}]}));
  await writeFile(config,JSON.stringify({partners:{53950:{enabled:true,status:'active',checkedAt,scopes:['products','links','web','mobile-web']},
    47453:{enabled:false,status:'pending',checkedAt,scopes:[]}}}));
  assert.deepEqual(catalog().products.map(row=>row.slug),['p-test-product']);
  assert.match(marketplacePage('marketplace'),/We may earn a commission/);
  assert.doesNotMatch(marketplacePage('deals'),/Test filter/);
  assert.match(sitemap('https://mariselasmarket.com'),/product\/p-test-product/);
  assert.equal(revenue({role:'owner',email:'other@example.test'}),null);
  assert.equal(revenue({role:'viewer',email:'publisher@example.test'}),null);
  const database = openDatabase(':memory:');
  try { assert.equal(withDatabase(database, () => revenue({role:'owner',email:'publisher@example.test'})).pendingCommissionsCents,null); }
  finally { database.close(); }
  await writeFile(config,JSON.stringify({partners:{53950:{enabled:false,status:'inactive',checkedAt,scopes:['products','links']}}}));
  assert.equal(catalog().products.length,0);
});
