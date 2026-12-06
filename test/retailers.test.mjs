import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

test('authorized retailer contracts scope availability to the selected store and ZIP', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'mariselas-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const catalog = join(dir, 'catalog.sqlite');
  process.env.WALMART_CONSUMER_ID = 'test-consumer';
  process.env.WALMART_CLIENT_ID = 'test-client';
  process.env.WALMART_CLIENT_SECRET = 'test-secret';
  process.env.WALMART_CATALOG_PATH = catalog;
  process.env.INSTACART_API_KEY = 'test-key';
  const { discover, livePrices, providerStatus, shopOnInstacart } = await import('../src/retailers.mjs');
  assert.match(providerStatus().Walmart, /import/);
  const db = new DatabaseSync(catalog);
  db.exec('CREATE VIRTUAL TABLE products USING fts5(offerId, productId, upc, gtin, name, brand, size, url)');
  const offerId = '80000000000000000000000000000001';
  db.prepare('INSERT INTO products VALUES (?,?,?,?,?,?,?,?)').run(offerId, '1001', '019876543210', '',
    'Whole milk 1 gal', 'Example brand', '1 gal', 'https://www.walmart.com/ip/1001');
  db.close();
  const points = ['123', '456'].map((fulfillmentStoreId, index) => ({
    fulfillmentStoreId, accessPointName: 'Walmart #' + fulfillmentStoreId,
    distance: { measurementValue: 3 + 20 * index, unitOfMeasure: 'Miles' }, fulfillmentType: 'INSTORE_PICKUP',
    serviceAddress: { addressLineOne: 'Test Address', city: 'Cincinnati', state: 'OH' },
  }));
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (uri, init) => {
    const url = new URL(uri);
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    if (url.pathname.endsWith('/token')) {
      assert.equal(body.get('grant_type'), 'client_credentials');
      return Response.json({ access_token: 'test-token', expires_in: 3600 });
    }
    if (url.pathname.endsWith('/storeServiceLocator')) {
      assert.deepEqual(body, { payload: { postalCode: '45202' } });
      assert.equal(init.headers.authorization, 'Bearer test-token');
      return Response.json({ status: 'OK', payload: { accessPointList: points } });
    }
    if (url.pathname.endsWith('/price-availability/')) {
      assert.deepEqual(body, { offerIds: [offerId], storeIds: [123], zipCode: '45202' });
      calls++;
      if (calls > 1) return Response.json({}, { status: 429 });
      const quote = { offerId, storeId: 123, availability: 'AVAILABLE', availableQuantity: 2, maxQuantity: 5,
        currentPrice: { currentValue: { currencyUnit: 'USD', currencyAmount: 3.21 } } };
      return Response.json({ status: 'OK', payload: [
        { ...quote, storeId: 456 },
        { ...quote, availability: 'NOT_AVAILABLE' },
        { ...quote, availability: 42 },
        { ...quote, currentPrice: { currentValue: { currencyUnit: 'CAD', currencyAmount: 2 } } },
        quote,
      ] });
    }
    assert.equal(url.host, 'connect.instacart.com');
    assert.equal(init.headers.authorization, 'Bearer test-key');
    if (url.pathname.endsWith('/retailers')) {
      assert.equal(url.searchParams.get('postal_code'), '45202');
      return Response.json({ retailers: [{ name: 'Local retailer', retailer_key: 'local-retailer' }] });
    }
    assert.ok(url.pathname.endsWith('/products_link'));
    assert.equal(body.line_items[0].line_item_measurements[0].unit, 'gallon');
    return Response.json({ products_link_url: 'https://www.instacart.com/store/recipes/123' });
  });
  const discovery = await discover('45202', 10);
  assert.deepEqual(discovery.stores.map(store => store.id), ['123']);
  assert.equal(discovery.nearbyRetailers[0].name, 'Local retailer');
  const items = [{ id: 'milk', name: 'Whole milk', qty: 1, unit: 'gal' }];
  const result = await livePrices('45202', 10, items, []);
  assert.equal(result.status.Walmart, 'Live lookup complete');
  assert.equal(result.offers.length, 1);
  assert.equal(result.offers[0].priceCents, 321);
  assert.equal(result.offers[0].zip, '45202');
  assert.equal(result.offers[0].maxPacks, 2);
  assert.deepEqual(result.offers[0].package, { qty: 1, unit: 'gal' });
  assert.equal(await shopOnInstacart(items), 'https://www.instacart.com/store/recipes/123');
  const failed = await livePrices('45202', 10, items, []);
  assert.equal(failed.status.Walmart, 'Live pricing unavailable');
  assert.deepEqual(failed.offers, []);
});
