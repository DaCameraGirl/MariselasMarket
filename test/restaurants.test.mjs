import test from 'node:test';
import assert from 'node:assert/strict';
import { restaurantCartOptions, orderTotal, compareCookAndOrder } from '../public/cook-order.mjs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const now=Date.now();
const time={retrievedAt:new Date(now).toISOString(),expiresAt:new Date(now+3*60_000).toISOString()};
const menu=(id,serves,priceCents,max,extra={})=>({id,name:id,serves,priceCents,max,available:true,membersOnly:false,...time,...extra});
const breakdown={subtotal:3000,tax:240,delivery:0,service:100,other:0,tip:200,discount:500};
test('optimizes verified family bundles for seven and extra portions with stock and eligibility',()=>{
  const items=[menu('individual',1,600,10),menu('small',3,1500,2),menu('family',6,2500,1),
    menu('club',8,2000,1,{membersOnly:true}),menu('expired',7,1,1,{expiresAt:new Date(now-1000).toISOString()})];
  const plan=restaurantCartOptions(items,7,{now})[0];
  assert.equal(plan.portions,7);
  assert.equal(plan.menuSubtotal,3100);
  assert.equal(restaurantCartOptions(items,7,{now,members:true})[0].packs[0].id,'club');
  assert.equal(restaurantCartOptions(items,7,{now,leftovers:2})[0].portions,9);
  assert.deepEqual(restaurantCartOptions([menu('small',3,1000,2)],7,{now}),[]);
});
test('checkout includes real taxes, delivery, service charges, tips and discounts and declines incomplete totals',()=>{
  assert.equal(orderTotal(breakdown),3040);
  assert.equal(orderTotal({...breakdown,delivery:450,tip:300}),3590);
  assert.equal(orderTotal({...breakdown,tax:null}),null);
  assert.equal(orderTotal({...breakdown,discount:4000}),null);
  const result=compareCookAndOrder({verified:true,total:1234},[
    { ...time,method:'Delivery',cost:breakdown,verifiedCheckout:false },
    { ...time,method:'Pickup',cost:breakdown,verifiedCheckout:true,restaurant:'Test restaurant' },
  ],now);
  assert.deepEqual(result.options.map(row=>row.type),['Cook','Pickup']);
  assert.equal(result.incomplete,true);
});
test('provider discovery and quote contracts protect provenance and bind explicit checkout to the requesting account',async t=>{
  const folder=await mkdtemp(join(tmpdir(),'market-dining-test-'));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const file=join(folder,'approval.json');
  const entry={confirmed:true,reference:'fixture',scopes:['discovery','menu','quote','comparison','checkout-handoff'],
    endpoint:'https://partner.example.test/dining',credentialEnv:'DINING_TEST_TOKEN',hosts:['restaurant.example.test']};
  await writeFile(file,JSON.stringify({direct:entry,uber:{...entry,scopes:['discovery','menu','quote']},olo:{...entry,confirmed:false}}));
  process.env.MARKET_RESTAURANT_CONFIG=file;
  process.env.MARKET_DB=':memory:';
  process.env.DINING_TEST_TOKEN='test-adapter';
  const {restaurantStatus,discoverDining,quoteDining,releaseCheckout}=await import('../src/restaurants.mjs');
  assert.deepEqual(restaurantStatus().filter(row=>row.enabled).map(row=>row.id),['direct']);
  const sourceUrl='https://restaurant.example.test/official-menu';
  const merchant={...time,id:'local-diner',name:'Test Local Diner',zip:'45202',available:true,
    address:'1 Test Street, Cincinnati, OH',methods:['Pickup','Delivery'],distance:2,sourceUrl};
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    assert.equal(new URL(url).hostname,'partner.example.test');
    assert.equal(init.headers.authorization,'Bearer test-adapter');
    const payload=JSON.parse(init.body);
    assert.equal(payload.zip,'45202');
    if(url.endsWith('/restaurants'))return Response.json({restaurants:[merchant,{...merchant,id:'wrong-zip',zip:'03301'}]});
    if(url.endsWith('/menu'))return Response.json({restaurantId:merchant.id,method:payload.method,zip:payload.zip,
      packages:[{...menu('bundle',7,3000,1),category:'Family bundle',sourceUrl}]});
    assert.ok(url.endsWith('/quote'));
    assert.deepEqual(payload.packs,[{id:'bundle',qty:1}]);
    const delivery=payload.method==='Delivery';
    const cost={...breakdown,delivery:delivery?450:0};
    return Response.json({...time,restaurantId:merchant.id,zip:payload.zip,method:payload.method,packs:payload.packs,currency:'USD',
      sourceUrl,available:true,checkoutVerified:true,destinationVerified:false,totalCents:orderTotal(cost),cost,
      checkoutUrl:'https://restaurant.example.test/checkout/review'});
  });
  const search=await discoverDining({zip:'45202',radius:10,query:'pizza',category:'Pizza'});
  assert.deepEqual(search.restaurants.map(row=>row.id),[merchant.id]);
  const quote=await quoteDining({provider:'direct',zip:'45202',radius:10,name:merchant.name,restaurantId:merchant.id,
    servings:7,leftovers:0,tip:200},{id:'household-owner'});
  const pickup=quote.methods.find(row=>row.method==='Pickup').quotes[0];
  const delivery=quote.methods.find(row=>row.method==='Delivery').quotes[0];
  assert.equal(pickup.total,3040);
  assert.equal(delivery.total,null);
  assert.equal(delivery.handoff,null);
  assert.ok(pickup.handoff);
  assert.throws(()=>releaseCheckout(pickup.handoff,{id:'different'},true));
  assert.throws(()=>releaseCheckout(pickup.handoff,{id:'household-owner'},false));
  assert.equal(releaseCheckout(pickup.handoff,{id:'household-owner'},true).url,'https://restaurant.example.test/checkout/review');
  assert.throws(()=>releaseCheckout(pickup.handoff,{id:'household-owner'},true));
});
