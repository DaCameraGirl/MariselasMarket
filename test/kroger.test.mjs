import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';

test('Kroger public lookup and shopper cart use separate OAuth grants and protected tokens', async t => {
  Object.assign(process.env, { MARKET_DB: ':memory:', MARKET_ORIGIN: 'https://market.example.test',
    MARKET_SECURE_COOKIES: 'true', MARKET_RETAILER_TOKEN_KEY: randomBytes(32).toString('base64url'),
    KROGER_CLIENT_ID: 'fixture-client', KROGER_CLIENT_SECRET: 'fixture-secret', KROGER_CART_SCOPE_CONFIRMED: 'true' });
  const { db } = await import('../src/database.mjs');
  const kroger = await import('../src/kroger.mjs');
  const actor = { id: 'shopper' }, other = { id: 'other' };
  db.prepare('INSERT INTO members(id,email,password) VALUES(?,?,?)').run(actor.id, 'shopper@example.test', 'fixture');
  db.prepare('INSERT INTO members(id,email,password) VALUES(?,?,?)').run(other.id, 'other@example.test', 'fixture');
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const target = new URL(url);
    calls.push([target.pathname, init]);
    assert.equal(target.origin, 'https://api.kroger.com');
    if (target.pathname.endsWith('/connect/oauth2/token')) {
      assert.match(init.headers.authorization, /^Basic /);
      if (init.body.get('grant_type') === 'client_credentials') {
        assert.equal(init.body.get('scope'), 'product.compact');
        return Response.json({ access_token: 'app-token-123', expires_in: 3600 });
      }
      if (init.body.get('grant_type') === 'refresh_token') {
        assert.equal(init.body.get('refresh_token'), 'refresh-token-123');
        return Response.json({ access_token: 'shopper-token-refreshed', refresh_token: 'refresh-token-123', expires_in: 3600 });
      }
      assert.equal(init.body.get('grant_type'), 'authorization_code');
      assert.equal(init.body.get('redirect_uri'), 'https://market.example.test/api/kroger/oauth/callback');
      assert.equal(createHash('sha256').update(init.body.get('code_verifier')).digest('base64url'), authorize.searchParams.get('code_challenge'));
      return Response.json({ access_token: 'shopper-token-123', refresh_token: 'refresh-token-123',
        expires_in: 3600, scope: 'cart.basic:write' });
    }
    if (target.pathname.endsWith('/locations/01400513')) {
      assert.equal(init.headers.authorization, 'Bearer app-token-123');
      return Response.json({ data: { locationId: '01400513', name: 'Kroger',
        address: { addressLine1: '100 Main St', city: 'Cincinnati', state: 'OH', zipCode: '45202' } } });
    }
    if (target.pathname.endsWith('/locations')) {
      assert.equal(init.headers.authorization, 'Bearer app-token-123');
      assert.equal(target.searchParams.get('filter.zipCode.near'), '45202');
      return Response.json({ data: [{ locationId: '01400513', name: 'Kroger',
        address: { addressLine1: '100 Main St', city: 'Cincinnati', state: 'OH', zipCode: '45202' } }] });
    }
    if (target.pathname.endsWith('/products')) {
      assert.equal(target.searchParams.get('filter.locationId'), '01400513');
      return Response.json({ data: [{ productId: '0001111040101', upc: '0001111040101', description: 'Milk',
        brand: 'Kroger', items: [{ itemId: '0001111040101', size: '1 gal', price: { regular: 4.29 },
          fulfillment: { inStore: true, curbside: true } }] }] });
    }
    if (target.pathname.endsWith('/cart/add')) {
      assert.match(init.headers.authorization, /^Bearer shopper-token-(123|refreshed)$/);
      assert.equal(init.method, 'PUT');
      assert.deepEqual(JSON.parse(init.body), { items: [{ upc: '0001111040101', quantity: 1, modality: 'PICKUP' }] });
      return new Response(null, { status: 204 });
    }
    throw new Error('Unexpected API call');
  });

  assert.equal(kroger.krogerStatus().cartReady, true);
  assert.equal((await kroger.krogerStores('45202'))[0].id, '01400513');
  assert.equal((await kroger.krogerProducts('milk', '01400513'))[0].items[0].regular, 4.29);
  const basket = await kroger.krogerBasket([{ id:'milk', name:'Milk', qty:2, unit:'gal', upc:'0001111040101',
    brand:'Kroger', size:'1 gal', generic:false, matchMode:'exact-name' }], '01400513');
  assert.equal(basket.store.id, '01400513');
  assert.equal(basket.verifiedCrossRetailer, false);
  assert.equal(basket.offers.length, 1);
  assert.deepEqual({ lineId:basket.offers[0].lineId, priceCents:basket.offers[0].priceCents,
    package:basket.offers[0].package, maxPacks:basket.offers[0].maxPacks, available:basket.offers[0].available },
    { lineId:'milk', priceCents:429, package:{ qty:1, unit:'gal' }, maxPacks:2, available:true });
  assert.equal(calls.filter(([path]) => path.endsWith('/connect/oauth2/token')).length, 1);
  const authorize = new URL(kroger.startKrogerLink(actor).url);
  assert.equal(authorize.searchParams.get('scope'), 'cart.basic:write');
  assert.equal(authorize.searchParams.get('redirect_uri'), kroger.krogerStatus().callback);
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  await assert.rejects(kroger.completeKrogerLink(other, authorize.searchParams.get('state'), 'code'), /expired/);
  await kroger.completeKrogerLink(actor, authorize.searchParams.get('state'), 'code');
  assert.equal(kroger.krogerLinked(actor), true);
  assert.equal(kroger.krogerLinked(other), false);
  const disk = db.prepare('SELECT token,refresh FROM kroger_links WHERE member=?').get(actor.id);
  assert.doesNotMatch(disk.token + disk.refresh, /shopper-token|refresh-token/);
  await assert.rejects(kroger.completeKrogerLink(actor, authorize.searchParams.get('state'), 'code'), /expired/);
  const items = [{ upc: '0001111040101', quantity: 1, modality: 'PICKUP' }];
  await assert.rejects(kroger.addToKrogerCart(actor, items, false), /Confirm/);
  assert.deepEqual(await kroger.addToKrogerCart(actor, items, true), { added: 1 });
  db.prepare('UPDATE kroger_links SET expires=0 WHERE member=?').run(actor.id);
  assert.equal(kroger.krogerLinked(actor), true);
  assert.deepEqual(await kroger.addToKrogerCart(actor, items, true), { added: 1 });
  kroger.unlinkKroger(actor);
  assert.equal(kroger.krogerLinked(actor), false);
});
