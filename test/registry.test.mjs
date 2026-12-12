import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('blocks unapproved scopes and preserves verified provenance and health for an authorized adapter', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'market-registry-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const config = join(directory, 'approval.json');
  const entry = { confirmed: true, reference: 'fixture', scopes: ['comparison', 'store-discovery', 'live-pricing'],
    endpoint: 'https://partner.example.test/v1', credentialEnv: 'ADAPTER_TEST_TOKEN', sourceHosts: ['target.example.test'] };
  await writeFile(config, JSON.stringify({
    target: entry, aldi: { ...entry, scopes: ['store-discovery', 'live-pricing'] },
    'sams-club': { ...entry, confirmed: false },
    'walmart-gateway': { ...entry, scopes: ['store-discovery', 'live-pricing'] },
  }));
  process.env.MARKET_RETAILER_CONFIG = config;
  process.env.MARKET_DB = ':memory:';
  process.env.ADAPTER_TEST_TOKEN = 'fixture';
  const { marketPrices, adapterDashboard } = await import('../src/provider-registry.mjs');
  const retailerList = new Map(adapterDashboard().map(row => [row.id, row]));
  assert.equal(retailerList.get('target').enabled, true);
  for (const id of ['aldi', 'sams-club', 'walmart-gateway', 'walmart-opd', 'instacart']) assert.equal(retailerList.get(id).enabled, false);
  const directKroger = new Map(adapterDashboard({ kroger: { configured: true, cartReady: false } }).map(row => [row.id, row])).get('kroger');
  assert.equal(directKroger.enabled, true);
  assert.equal(directKroger.authorization, 'Developer API active');
  assert.equal(directKroger.credentials, 'Configured');
  assert.deepEqual(directKroger.capabilities, ['Store discovery', 'Product search', 'Store price presence']);
  assert.match(directKroger.restrictions, /Cross-retailer comparison/);
  const stamp = new Date().toISOString();
  const quote = { lineId: 'paper', storeId: '123', zip: '45202', method: 'Pickup', productId: 'paper-stock',
    name: 'Paper', size: '4 rolls', available: true, currency: 'USD', priceCents: 500, membershipRequired: false,
    sourceUrl: 'https://target.example.test/p/item', retrievedAt: stamp, upc: '036000291452' };
  let outage = false;
  t.mock.method(globalThis, 'fetch', async (url, headers) => {
    assert.equal(new URL(url).hostname, 'partner.example.test');
    assert.equal(headers.headers.authorization, 'Bearer fixture');
    if (outage) return new Response(null, { status: 503 });
    if (url.endsWith('/stores')) return Response.json({ stores: [
      { id: '123', name: 'Nearest store', address: 'Example store address', distance: 2, zip: '45202', methods: ['Pickup'] },
      { id: '456', name: 'Out of area', address: 'Another address', distance: 2, zip: '03301', methods: ['Pickup'] },
    ] });
    assert.deepEqual(JSON.parse(headers.body).storeIds, ['123']);
    return Response.json({ offers: [quote, { ...quote, storeId: '456' }, { ...quote, zip: '03301' },
      { ...quote, size: 'Variable mix' }, { ...quote, upc: '036000291453' },
      { ...quote, sourceUrl: 'https://wrong.example.test' }, { ...quote, retrievedAt: '2000-01-01T00:00:00Z' },
      { ...quote, method: 'Delivery' }, { ...quote, available: false }] });
  });
  const items = [{ id: 'paper', name: 'Paper', qty: 1, unit: 'pack', upc: '036000291452' }];
  const result = await marketPrices('45202', 10, items, []);
  assert.equal(result.offers.length, 1);
  const row = result.offers[0];
  assert.deepEqual([row.retailer, row.store.address, row.method, row.size, row.available, row.sourceUrl, row.retrievedAt],
    ['Target', 'Example store address', 'Pickup', '4 rolls', true, quote.sourceUrl, stamp]);
  let status = adapterDashboard().find(row => row.id === 'target');
  assert.equal(status.health, 'Some quotes failed verification');
  assert.ok(status.lastSuccess);
  const success = status.lastSuccess;
  outage = true;
  assert.equal((await marketPrices('45202', 10, items, [])).offers.length, 0);
  status = adapterDashboard().find(row => row.id === 'target');
  assert.equal(status.health, 'Unavailable');
  assert.equal(status.lastSuccess, success);
});
