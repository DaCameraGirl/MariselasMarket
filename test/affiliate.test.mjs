import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { catalog, marketplacePage, recommendations, receivePostback, revenue, setPartnerEnabled, sitemap } from '../src/affiliate.mjs';
import { openDatabase, withDatabase } from '../src/database.mjs';

test('publishes only fresh explicitly approved partner content and keeps finance private', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'market-affiliate-'));
  const previous = Object.fromEntries(['MARKET_AFFILIATE_CONFIG','MARKET_AFFILIATE_DATA','MARKET_AFFILIATE_REPORT',
    'MARKET_PUBLISHER_EMAIL','MARKET_RAKUTEN_POSTBACK_SECRET','MARKET_DB'].map(key => [key, process.env[key]]));
  t.after(async () => {
    for (const [key,value] of Object.entries(previous)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
    await rm(dir, {recursive:true,force:true});
  });
  const config = join(dir,'config.json'), data = join(dir,'data.json');
  process.env.MARKET_AFFILIATE_CONFIG = config;
  process.env.MARKET_AFFILIATE_DATA = data;
  process.env.MARKET_PUBLISHER_EMAIL = 'publisher@example.test';
  process.env.MARKET_RAKUTEN_POSTBACK_SECRET = 'a'.repeat(64);
  const checkedAt = new Date().toISOString();
  const product = {slug:'p-test-product',mid:53950,merchant:'Synthetic merchant',name:'Test filter',kind:'product',
    category:'Kitchen',link:'https://click.linksynergy.com/test',priceCents:1234,currency:'USD'};
  await writeFile(data,JSON.stringify({syncedAt:checkedAt,products:[product,{...product,slug:'p-pending',mid:47453}]}));
  await writeFile(config,JSON.stringify({partners:{53950:{enabled:true,status:'active',offerEligible:true,checkedAt,scopes:['products','links','web','mobile-web']},
    47453:{enabled:false,status:'pending',checkedAt,scopes:[]}}}));
  const database = openDatabase(':memory:');
  const inside = action => withDatabase(database, action);
  const publisher = {role:'owner',email:'publisher@example.test'};
  try {
    assert.deepEqual(inside(() => catalog().products.map(row=>row.slug)),['p-test-product']);
    assert.deepEqual(inside(() => recommendations('Kitchen').map(row=>row.slug)),['p-test-product']);
    assert.deepEqual(inside(() => recommendations('Pets')),[]);
    assert.equal(inside(() => receivePostback('b'.repeat(64), new URLSearchParams('sid=4790810&is_event=Y&etransaction_id=test-1'))),false);
    assert.equal(inside(() => receivePostback('a'.repeat(64), new URLSearchParams('sid=4790810&is_event=Y&etransaction_id=test-1'))),true);
    assert.equal(inside(() => database.prepare('SELECT count(*) n FROM rakuten_postback_events').get().n),1);
    assert.equal(inside(() => database.prepare('SELECT event_hash FROM rakuten_postback_events').get().event_hash.includes('test-1')),false);
    assert.match(inside(() => marketplacePage('marketplace')), /We may earn a commission/);
    assert.match(inside(() => marketplacePage('marketplace')), /Search products/);
    assert.match(inside(() => marketplacePage('marketplace')), /Partner storefronts/);
    assert.match(inside(() => marketplacePage('storefront','synthetic-merchant')), /Test filter/);
    assert.doesNotMatch(inside(() => marketplacePage('marketplace','',new URLSearchParams('q=unmatched'))), /View product/);
    assert.match(inside(() => marketplacePage('marketplace','',new URLSearchParams('department=Kitchen'))), /Test filter/);
    assert.doesNotMatch(inside(() => marketplacePage('marketplace','',new URLSearchParams('department=Pets'))), /View product/);
    assert.doesNotMatch(inside(() => marketplacePage('deals')), /Test filter/);
    assert.match(inside(() => sitemap('https://mariselasmarket.com')), /product\/p-test-product/);
    assert.match(inside(() => sitemap('https://mariselasmarket.com')), /storefront\/synthetic-merchant/);
    assert.equal(inside(() => revenue({role:'owner',email:'other@example.test'})),null);
    assert.equal(inside(() => revenue({role:'viewer',email:'publisher@example.test'})),null);
    assert.equal(inside(() => revenue(publisher)).pendingCommissionsCents,null);
    assert.deepEqual(inside(() => setPartnerEnabled(publisher,'53950',false)),{mid:'53950',enabled:false});
    assert.equal(inside(() => catalog().products.length),0);
    inside(() => setPartnerEnabled(publisher,'53950',true));
    assert.equal(inside(() => catalog().products.length),1);
    await writeFile(config,JSON.stringify({partners:{53950:{enabled:false,status:'inactive',checkedAt,scopes:['products','links']}}}));
    assert.equal(inside(() => catalog().products.length),0);
  }
  finally { database.close(); }
});
