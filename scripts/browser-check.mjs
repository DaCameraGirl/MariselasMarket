import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { chromium, devices } from 'playwright';

const hosted = process.env.MARKET_REVIEW_URL;
if (hosted && !process.env.MARKET_REVIEW_INVITE) throw new Error('Set MARKET_REVIEW_INVITE for the hosted check.');
const email = hosted ? 'review-' + randomUUID() + '@example.test' : 'owner@example.test';
const password = hosted ? randomUUID() : 'a-strong-review-only-password';
const directory=await mkdtemp(join(tmpdir(),'mariselas-browser-'));
const env={...process.env,MARKET_DB:join(directory,'market.sqlite'),PORT:'0',HOST:'127.0.0.1',
  MARKET_EDITION:'marisela',MARKET_REQUIRE_ACCOUNT:'true',MARKET_SECURE_COOKIES:'false',MARKET_ORIGIN:'',MARKET_RETAILER_CONFIG:'',
  MARKET_RESTAURANT_CONFIG:''};
const invite=hosted ? process.env.MARKET_REVIEW_INVITE
  : execFileSync(process.execPath,['src/invite.mjs'],{encoding:'utf8',env}).trim().split(' ').at(-1);
const server=hosted ? null : spawn(process.execPath,['src/server.mjs'],{env,stdio:['ignore','pipe','inherit']});
let browser;
let context;
let origin = hosted;
try {
  if (server) {
    const [log]=await once(server.stdout,'data');
    origin=String(log).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  }
  const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
  browser=await chromium.launch({executablePath:process.env.MARKET_BROWSER_PATH || (existsSync(chrome)?chrome:undefined),headless:true});
  context=await browser.newContext({viewport:{width:1450,height:1000}});
  const page=await context.newPage();
  page.setDefaultTimeout(9000);
  const errors=[];
  const photoUploads=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',req=>{ if (/multipart\/form-data/i.test(req.headers()['content-type'] ?? '')) photoUploads.push(req.url()); });
  const button=name=>page.getByRole('button',{name,exact:true});
  const heading=name=>page.getByRole('heading',{name,exact:true}).waitFor();
  const nav=name=>page.locator('nav').getByRole('link',{name,exact:true}).click();
  await page.goto(origin);
  await heading('Marisela’s Market');
  if (hosted) {
    assert.deepEqual(await (await context.request.get(origin + '/api/account')).json(), { email: null, privateMode: true });
    for (const path of ['/api/family/members', '/api/location?zip=45202', '/api/integrations', '/api/restaurants/status']) {
      assert.equal((await context.request.get(origin + path)).status(), 401, path);
    }
  }
  await button('Create account').click();
  await page.getByLabel('Email',{exact:true}).fill(email);
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByLabel('One-time invitation',{exact:true}).fill(invite);
  await button('Create household account').click();
  await button('My account').waitFor();
  if (hosted) {
    const cookie = (await context.cookies(origin)).find(item => item.name === '__Host-market_session');
    assert.ok(cookie?.secure && cookie.httpOnly && cookie.sameSite === 'Lax');
    const integrations = await (await context.request.get(origin + '/api/integrations')).json();
    assert.ok(integrations.retailers.length && integrations.retailers.every(row => row.enabled === false));
    const prices = await context.request.post(origin + '/api/prices', { data: {
      zip: '45202', radius: 10, items: [{id: 'rice', name: 'Rice', qty: 1, unit: 'lb'}],
    } });
    assert.equal(prices.status(), 200, await prices.text());
    assert.deepEqual((await prices.json()).offers, []);
  }
  await page.getByText('7 people',{exact:true}).waitFor();
  await nav('Meal planner');
  await button('Suggest my week').click();
  await page.getByLabel('Household request').fill('Plan meals for seven people with a $200 budget, including school lunches and batch cooking using the pantry.');
  await button('Review suggestions').click();
  await page.getByText('Affordability is unverified',{exact:false}).waitFor();
  await button('Add suggested meals').click();
  await button('Reusable menus').click(); await button('Save current week as menu').click();
  await page.getByLabel('Menu name').fill('Our school week'); await button('Save menu').click();
  await nav('Budget');
  await button('Scan receipt').click();
  await page.locator('input[data-image=receipt]').last().setInputFiles('test/fixtures/receipt.png');
  await page.getByLabel('Actual amount paid, USD').waitFor({timeout:40000});
  assert.equal(await page.getByLabel('Actual amount paid, USD').inputValue(),'18.73');
  assert.equal(await page.getByLabel('Tax from receipt, USD').inputValue(),'1.35');
  assert.equal(await page.getByLabel('Discounts recorded on receipt, USD').inputValue(),'1.00');
  await page.getByLabel('Add these purchased quantities to the pantry').check();
  await button('Save receipt').click();
  await page.getByText('Sample Family Market',{exact:true}).waitFor();
  await nav('Pantry');
  await button('Add pantry item').click();
  await page.getByText('Scan a product barcode',{exact:true}).click();
  await page.locator('input[data-image=barcode]').last().setInputFiles('test/fixtures/barcode.png');
  await page.waitForFunction(()=>document.querySelector('input[name=upc]').value.length>=12,{timeout:20000});
  assert.match(await page.getByLabel('Exact UPC or GTIN').inputValue(),/0?036000291452/);
  await page.getByLabel('Item name').fill('Tissue box');
  await button('Add item').click();
  await page.getByText('Tissue box',{exact:true}).waitFor();
  await nav('Grocery list');
  await button('My account').click(); await button('Save offline copy').click();
  await page.getByLabel('Offline passphrase').fill('long test offline phrase');
  await button('Save encrypted copy').click();
  await page.getByText('Offline copy saved on this device.').waitFor();
  await page.evaluate(async()=>await navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.reload({waitUntil:'domcontentloaded'});
  await button('Open offline copy').click();
  await page.getByLabel('Offline passphrase').fill('long test offline phrase');
  await button('Unlock copy').click();
  await heading('Offline menu and shopping list');
  await button('Close').click();
  await context.setOffline(false);
  await page.reload();
  await button('My account').waitFor();
  await nav('Cook or Order');
  await heading('Cook or Order');
  await button('Find restaurants').click();
  await page.getByLabel('ZIP code',{exact:true}).fill('45202');
  await button('Find my ZIP').click();
  await page.getByText('Shopping ZIP 45202',{exact:false}).waitFor();
  await button('Find restaurants').click();
  await page.getByLabel('Category',{exact:true}).selectOption('Pizza');
  await button('Search nearby').click();
  await page.getByText('No authorized restaurants were returned',{exact:false}).waitFor();
  if (!hosted) {
  const stamp=new Date().toISOString(), expiry=new Date(Date.now()+5*60_000).toISOString();
  const merchant={id:'fixture',provider:'direct',providerName:'Fixture provider',name:'Fixture family restaurant',
    address:'Test city',zip:'45202',methods:['Pickup'],sourceUrl:'https://fixture.invalid/menu',retrievedAt:stamp,expiresAt:expiry};
  const restaurantCost={subtotal:3000,tax:240,delivery:0,service:100,other:0,tip:0,discount:0};
  const quote={restaurantId:merchant.id,provider:merchant.provider,providerName:merchant.providerName,restaurant:merchant.name,
    method:'Pickup',cost:restaurantCost,zip:merchant.zip,verifiedCheckout:true,total:3340,servings:7,extra:0,
    packs:[{id:'bundle',qty:1,name:'Fixture family meal'}],sourceUrl:merchant.sourceUrl,retrievedAt:stamp,expiresAt:expiry,handoff:'fixture-ticket'};
  await page.route('**/api/restaurants/search',route=>route.fulfill({json:{providers:[],restaurants:[merchant]}}));
  await page.route('**/api/restaurants/quote',route=>route.fulfill({json:{merchant,methods:[{method:'Pickup',menu:[],quotes:[quote]}],unavailable:0}}));
  let checkoutCount=0;
  await page.route('**/api/restaurants/checkout',route=>{
    checkoutCount++;
    assert.deepEqual(route.request().postDataJSON(),{handoff:'fixture-ticket',confirmed:true});
    return route.fulfill({json:{url:origin+'/#cook-order'}});
  });
  await button('Find restaurants').click();
  await button('Search nearby').click();
  await button('Compare meals').click();
  await button('Verify meal costs').click();
  await page.getByText('Verified checkout quote $33.40',{exact:true}).waitFor();
  await button('Review provider checkout').click();
  await button('Open provider checkout').click();
  assert.equal(checkoutCount,0);
  await page.getByLabel('Continue to the provider for purchase review').check();
  await Promise.all([page.waitForResponse(r=>r.url().endsWith('restaurants/checkout')),button('Open provider checkout').click()]);
  assert.equal(checkoutCount,1);
  await button('Close').click();
  }
  await button('Plan a restaurant meal').click();
  await page.getByLabel('Restaurant or meal').fill('Family pizza night');
  assert.equal(await page.getByLabel('People to feed').inputValue(),'7');
  await page.getByLabel('Day',{exact:true}).selectOption('Saturday');
  await button('Save restaurant meal').click();
  await nav('Meal planner');
  await page.getByText('Family pizza night',{exact:false}).waitFor();
  await nav('Grocery list');
  assert.equal(await page.getByText('Family pizza night',{exact:true}).count(),0);
  await nav('Cook or Order');
  await button('Record order').click();
  await page.getByLabel('Retailer or store').fill('Receipt restaurant');
  await page.getByLabel('Actual amount paid, USD').fill('25.40');
  await button('Save receipt').click();
  await page.getByText('Receipt restaurant',{exact:false}).waitFor();
  await button('Price a home recipe').click();
  await button('Review ingredient costs').click();
  await heading('BasketScout');
  await page.getByText('No verified prices are available',{exact:false}).waitFor();
  await page.setViewportSize({width:390,height:844});
  for(const name of ['Home','Meal planner','Recipes','Grocery list','Pantry','BasketScout','Budget','Savings','Cook or Order']){
    await nav(name);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Overflow on '+name);
  }
  await page.getByRole('link',{name:'Food safety',exact:true}).click();
  await heading('Food safety');
  await page.getByRole('link',{name:'Warehouse clubs',exact:true}).click();
  await heading('Warehouse clubs');
  await button('Theme').click();
  await page.getByLabel('Theme').selectOption('dark');
  await button('Save appearance').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  assert.deepEqual(photoUploads,[]);
  assert.deepEqual(errors,[]);
  if (hosted) {
    const mobile = await browser.newContext({ ...devices['Pixel 7'] });
    const mobilePage = await mobile.newPage();
    await mobilePage.goto(origin);
    const signIn = await mobile.request.post(origin + '/api/account/login', { data: { email, password } });
    assert.equal(signIn.status(), 200, await signIn.text());
    const { household } = await signIn.json();
    assert.ok(household.pantry.some(item => item.name === 'Tissue box'));
    assert.ok(household.receipts.some(item => item.store === 'Sample Family Market' && item.total === 1873));
    await mobilePage.reload();
    await mobilePage.locator('nav').getByRole('link', { name: 'Cook or Order', exact: true }).click();
    await mobilePage.getByRole('heading', { name: 'Cook or Order', exact: true }).waitFor();
    assert.equal(await mobilePage.evaluate(() => isSecureContext), true);
    await mobilePage.waitForFunction(() => Boolean(navigator.serviceWorker.controller), { timeout: 15000 });
    const manifest = await (await mobile.request.get(origin + '/manifest.webmanifest')).json();
    assert.equal(manifest.display, 'standalone');
    assert.equal((await mobile.request.get(origin + '/api/family/members')).status(), 200);
    await mobile.close();
  }
  console.log('Desktop and phone browser checks passed, including receipt OCR, barcode, encrypted offline lists, and Cook or Order.');
} finally {
  if (hosted && context) {
    const account = await context.request.get(origin + '/api/account');
    if ((await account.json()).email === email) {
      const removal = await context.request.post(origin + '/api/family/delete-account', { data: { password } });
      assert.equal(removal.status(), 200, await removal.text());
    }
  }
  await browser?.close();
  if(server && server.exitCode===null&&server.signalCode===null){server.kill();await once(server,'exit');}
  await rm(directory,{recursive:true,force:true});
}
