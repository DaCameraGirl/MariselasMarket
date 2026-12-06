import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';

test('restaurant linking uses PKCE, expiring one-use state and encrypted per-account credentials',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'market-oauth-test-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const path=join(directory,'approvals.json');
  await writeFile(path,JSON.stringify({uber:{confirmed:true,reference:'fixture',scopes:['account-link'],oauth:{
    authorization:'https://provider.example.test/authorize',token:'https://provider.example.test/token',allowedHosts:['provider.example.test'],
    clientId:'client-fixture',secretEnv:'DINING_OAUTH_TEST_SECRET',scope:'dining.read',
  }}}));
  Object.assign(process.env,{MARKET_RESTAURANT_CONFIG:path,MARKET_DB:':memory:',MARKET_ORIGIN:'https://review.example.test',
    MARKET_SECURE_COOKIES:'true',MARKET_RESTAURANT_TOKEN_KEY:randomBytes(32).toString('base64url'),DINING_OAUTH_TEST_SECRET:'fixture-secret'});
  const {db}=await import('../src/database.mjs');
  const {startRestaurantLink,completeRestaurantLink,linkedCredential,restaurantAccountLinks,unlinkRestaurant}
    =await import('../src/restaurant-oauth.mjs');
  const actor={id:'first'}, other={id:'second'};
  const insert=db.prepare('INSERT INTO members(id,email,password) VALUES(?,?,?)');
  insert.run(actor.id,'user1@example.test','fixture');
  insert.run(other.id,'user2@example.test','fixture');
  const authorize=new URL(startRestaurantLink(actor,'uber').url);
  const state=authorize.searchParams.get('state');
  assert.equal(authorize.searchParams.get('code_challenge_method'),'S256');
  assert.equal(authorize.searchParams.get('redirect_uri'),'https://review.example.test/api/restaurants/oauth/uber');
  let calls=0;
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    calls++;
    assert.equal(url.href,'https://provider.example.test/token');
    const verifier=init.body.get('code_verifier');
    assert.equal(createHash('sha256').update(verifier).digest('base64url'),authorize.searchParams.get('code_challenge'));
    assert.equal(init.body.get('code'),'verified-provider-code');
    assert.match(init.headers.authorization,/^Basic /);
    return Response.json({access_token:'fixture-private-token',token_type:'Bearer',expires_in:3600,scope:'dining.read'});
  });
  await assert.rejects(completeRestaurantLink(other,'uber',state,'verified-provider-code'),/expired/);
  assert.equal(calls,0);
  await completeRestaurantLink(actor,'uber',state,'verified-provider-code');
  assert.equal(calls,1);
  assert.equal(linkedCredential(actor.id,'uber'),'fixture-private-token');
  const disk=db.prepare('SELECT token FROM restaurant_links WHERE member=?').get(actor.id);
  assert.doesNotMatch(disk.token,/fixture-private-token/);
  assert.deepEqual(restaurantAccountLinks(actor),['uber']);
  assert.deepEqual(restaurantAccountLinks(other),[]);
  await assert.rejects(completeRestaurantLink(actor,'uber',state,'verified-provider-code'),/expired/);
  unlinkRestaurant(actor,'uber');
  assert.equal(linkedCredential(actor.id,'uber'),null);
});
