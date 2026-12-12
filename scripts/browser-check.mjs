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
  MARKET_EDITION:'marisela',MARKET_REQUIRE_ACCOUNT:'true',MARKET_ALLOW_GUESTS:'true',MARKET_SECURE_COOKIES:'false',MARKET_ORIGIN:'',MARKET_RETAILER_CONFIG:'',
  MARKET_RESTAURANT_CONFIG:'',MARKET_RECIPE_HOSTS:''};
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
  if (!hosted) {
    await page.route('**/api/kroger/status', route => route.fulfill({ json:{ configured:true, cartReady:false, linked:false } }));
    await page.route('**/api/kroger/stores?*', route => {
      const zip = new URL(route.request().url()).searchParams.get('zip');
      return route.fulfill({ json:{ stores:zip === '32246' ? [] : [{ id:'01400513', name:'Synthetic Kroger',
        address:'100 Main St, Cincinnati, OH, 45202', chain:'Kroger', phone:'555-0100' }] } });
    });
  }
  const errors=[];
  const photoUploads=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',req=>{ if (/multipart\/form-data/i.test(req.headers()['content-type'] ?? '')) photoUploads.push(req.url()); });
  const button=name=>page.getByRole('button',{name,exact:true});
  const heading=name=>page.getByRole('heading',{name,exact:true}).waitFor();
  const nav=name=>page.locator('nav').getByRole('link',{name,exact:true}).click();
  const construction=(feature, target=page)=>target.getByText('Under construction · ' + feature, { exact:false }).waitFor();
  const sessionName = hosted ? '__Host-market_session' : 'market_session';
  const guestStorage = 'mariselas-market.household.v1';
  await page.goto(origin);
  assert.equal(await page.locator('[data-action="install-market"]').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.getByText('4 people', { exact:true }).waitFor();
  await button('Share app').click();
  assert.equal(await page.getByLabel('App link', { exact:true }).inputValue(), new URL('/', origin).href);
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  await button('Copy app link').click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), new URL('/', origin).href);
  await button('Close').click();
  assert.deepEqual(await (await context.request.get(origin + '/api/account')).json(),
    { email: null, privateMode: true, guestAccess: true });
  assert.equal((await context.request.get(origin + '/api/family/members')).status(), 401);
  assert.equal((await context.request.post(origin + '/api/account/save', { data: {} })).status(), 401);
  assert.equal((await context.request.get(origin + '/api/location?zip=45202')).status(), 200);
  assert.equal((await context.request.get(origin + '/api/restaurants/status')).status(), 200);
  if (hosted) {
    const integrations = await (await context.request.get(origin + '/api/integrations')).json();
    assert.ok(integrations.retailers.length && integrations.retailers.every(row => row.enabled === false));
    const prices = await context.request.post(origin + '/api/prices', { data: {
      zip: '45202', radius: 10, items: [{id: 'rice', name: 'Rice', qty: 1, unit: 'lb'}],
    } });
    assert.equal(prices.status(), 200, await prices.text());
    assert.deepEqual((await prices.json()).offers, []);
  }
  await button('Household settings').click();
  await page.getByLabel('Household size').fill('7');
  await button('Save household').click();
  await page.getByText('7 people',{exact:true}).waitFor();
  await nav('Meal planner');
  await button('Suggest my week').click();
  await page.getByLabel('Household request').fill('Plan meals for seven people with a $200 budget, including school lunches and batch cooking using the pantry.');
  await button('Review suggestions').click();
  await page.getByText('Affordability is unverified',{exact:false}).waitFor();
  await button('Add suggested meals').click();
  await button('Month view').click();
  await page.getByRole('heading',{name:new Date().toLocaleDateString('en-US',{month:'long',year:'numeric'}),exact:true}).waitFor();
  assert.equal(await page.locator('.month-day').count(),42);
  await page.locator('.month-day:has(span)').first().click();
  await heading('Meal planner');
  await button('Reusable menus').click(); await button('Save current week as menu').click();
  await page.getByLabel('Menu name').fill('Our school week'); await button('Save menu').click();
  await nav('Grocery list');
  await button('Add grocery item').click();
  await page.getByLabel('Item name').fill('Guest groceries');
  await button('Add item').click();
  if (!hosted) {
    await nav('BasketScout');
    await button('Record a price').click();
    const guestItemId = await page.locator('select[name=line] option').filter({ hasText: 'Guest groceries' }).getAttribute('value');
    await page.getByLabel('Grocery item').selectOption(guestItemId);
    await page.getByLabel('Store name or number').fill('Sample store 1');
    await page.getByLabel('Exact product name').fill('Guest groceries, one pack');
    await page.getByLabel('Package size (for example, 1 gal)').fill('1 pack');
    await page.getByLabel('Price in USD').fill('4.99');
    await page.getByLabel('Service ZIP').fill('45202');
    await button('Save observed price').click();
    await button('Record a price').click();
    await page.getByLabel('Grocery item').selectOption(guestItemId);
    await page.getByLabel('Retailer').selectOption('publix');
    await page.getByLabel('Store name or number').fill('Sample store 2');
    await page.getByLabel('Exact product name').fill('Guest groceries, one pack');
    await page.getByLabel('Package size (for example, 1 gal)').fill('1 pack');
    await page.getByLabel('Price in USD').fill('5.99');
    await page.getByLabel('Service ZIP').fill('45202');
    await button('Save observed price').click();
    await page.getByText('Price history (2)').waitFor();
    await page.reload();
    await nav('BasketScout');
    await page.getByText('Price history (2)').waitFor();
    await button('Find Kroger store').click();
    await page.getByLabel('ZIP code',{exact:true}).fill('32246');
    await button('Find stores').click();
    await page.getByText('No Kroger store returned for ZIP 32246',{exact:true}).waitFor();
    await button('Try another ZIP').click();
    await page.getByLabel('ZIP code',{exact:true}).fill('45202');
    await button('Find stores').click();
    await button('Use store').click();
    await page.getByText('Selected store: Synthetic Kroger · 100 Main St, Cincinnati, OH, 45202',{exact:true}).waitFor();
    await page.reload();
    await page.getByText('Selected store: Synthetic Kroger · 100 Main St, Cincinnati, OH, 45202',{exact:true}).waitFor();
  }
  await nav('Pantry');
  await button('Add pantry item').click();
  await page.getByLabel('Item name').fill('Guest pantry stock');
  await page.getByLabel('Quantity',{exact:true}).fill('1');
  await page.getByLabel('Package label date').fill(new Date(Date.now()+2*86400000).toISOString().slice(0,10));
  await page.getByLabel('Low stock threshold').fill('2');
  await page.getByLabel('Quantity to add when low').fill('3');
  await button('Add item').click();
  await page.getByRole('heading',{name:'Use first',exact:true}).waitFor();
  await button('Plan with these ingredients').click();
  assert.match(await page.getByLabel('Household request').inputValue(),/Guest pantry stock/);
  await button('Close').click();
  await nav('Pantry');
  await button('Add 1 low-stock item to list').click();
  await nav('Grocery list');
  await page.getByText('Guest pantry stock',{exact:true}).first().waitFor();
  await nav('Cook or Order');
  await construction('Live restaurant search and checkout');
  await button('Enter prices').click();
  await page.getByLabel('Meal or restaurant').fill('Guest restaurant meal');
  await page.getByLabel('Cooking total in USD').fill('20.50');
  await page.getByLabel('Order total in USD').fill('34.75');
  await button('Save comparison').click();
  await page.getByText('Cooking costs $14.25 less.', { exact:true }).waitFor();
  await page.getByText('$2.93', { exact:true }).waitFor();
  await page.reload();
  await page.getByText('Cooking costs $14.25 less.', { exact:true }).waitFor();
  await button('Plan this order').click();
  assert.equal(await page.getByLabel('Restaurant or meal').inputValue(), 'Guest restaurant meal');
  assert.equal(await page.getByLabel('People to feed').inputValue(), '7');
  await button('Save restaurant meal').click();
  await nav('Meal planner');
  await page.getByRole('button',{name:/^Guest restaurant meal/}).waitFor();
  await page.reload();
  await page.getByRole('button',{name:/^Guest restaurant meal/}).waitFor();
  await nav('Grocery list');
  await page.getByText('Guest groceries',{exact:true}).waitFor();
  await nav('Pantry');
  await page.getByText('Guest pantry stock',{exact:true}).first().waitFor();
  const localDraft = await page.evaluate(key => localStorage.getItem(key), guestStorage);

  await button('Account').click();
  await button('Create account').click();
  await page.getByLabel('Email',{exact:true}).fill(email);
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByLabel('One-time invitation',{exact:true}).fill(invite);
  assert.ok(await page.getByLabel('Copy my guest plans and preferences to my new household').isChecked());
  assert.equal(await page.getByLabel('Keep me signed in').isChecked(), false);
  await page.getByLabel('Keep me signed in').check();
  const registeredResponse = page.waitForResponse(response => response.url().endsWith('/api/account/register'));
  const copiedResponse = page.waitForResponse(response => response.url().endsWith('/api/account/save'), { timeout: 15000 });
  await button('Create household account').click();
  const registered = await registeredResponse;
  assert.equal(registered.status(), 200, await registered.text());
  const copied = await copiedResponse;
  assert.equal(copied.status(), 200, await copied.text());
  await button('My account').waitFor();
  const cookie = (await context.cookies(origin)).find(item => item.name === sessionName);
  assert.ok(cookie?.httpOnly && cookie.secure === Boolean(hosted) && cookie.sameSite === 'Lax');
  assert.ok(cookie.expires > Date.now() / 1000 + 29 * 24 * 60 * 60);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), guestStorage), localDraft);
  const restored = await browser.newContext({ storageState: { cookies: [cookie], origins: [] } });
  try {
    const restoredPage = await restored.newPage();
    if (!hosted) await restoredPage.route('**/api/kroger/status', route =>
      route.fulfill({ json:{ configured:true, cartReady:false, linked:false } }));
    await restoredPage.goto(origin + '/#pantry');
    await restoredPage.getByRole('button',{name:'My account'}).waitFor({timeout:10000});
    await restoredPage.getByText('Guest pantry stock',{exact:true}).first().waitFor({timeout:10000});
    const synced = await (await restored.request.get(origin + '/api/account')).json();
    assert.equal(synced.household.household.size, 7);
    assert.deepEqual(synced.household.mealCostComparison, { name:'Guest restaurant meal', portions:7, cook:2050, order:3475 });
    assert.ok(Object.values(synced.household.weeks).some(week => week.manual.some(item => item.name === 'Guest groceries')
      && week.meals.some(meal => meal.name === 'Guest restaurant meal')));
    assert.equal(synced.household.retailerStores.kroger.id, '01400513');
    await restoredPage.locator('nav').getByRole('link',{name:'BasketScout',exact:true}).click();
    await restoredPage.getByText('Selected store: Synthetic Kroger · 100 Main St, Cincinnati, OH, 45202',{exact:true}).waitFor();
  } finally { await restored.close(); }

  await button('My account').click();
  await button('Family sharing').click();
  await page.getByRole('heading',{name:'Household team',exact:true}).waitFor();
  await button('Edit my profile').click();
  await page.getByLabel('Name used in the household').fill('Synthetic household owner');
  await page.getByLabel('Portion size').fill('1.25');
  await page.getByLabel('Dietary preferences').fill('vegan');
  await page.getByLabel('Allergies and ingredient exclusions').fill('milk');
  await button('Save profile').click();
  await page.getByText('Synthetic household owner',{exact:true}).waitFor();
  await button('Close').click();
  await nav('Home');
  await page.getByText('7.25 planned portions',{exact:true}).waitFor();
  await nav('Recipes');
  await page.getByText(/Synthetic household owner: milk/).first().waitFor();
  await page.getByText(/Synthetic household owner: vegan preference/).first().waitFor();
  await nav('Grocery list');
  await button('Private link').click();
  const privateListLink=await page.getByLabel('Private link').inputValue();
  const sharedList=await page.request.get(privateListLink);
  const sharedListText=await sharedList.text();
  assert.equal(sharedList.status(),200,sharedListText);
  assert.match(sharedListText,/Guest groceries/);
  assert.doesNotMatch(sharedListText,new RegExp(email.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
  await button('Manage links').click();
  await button('Revoke').click();
  assert.equal((await page.request.get(privateListLink)).status(),404);
  await button('Close').click();

  await nav('Budget');
  await button('Scan receipt').click();
  await page.getByRole('group',{name:'Add a receipt image'}).waitFor();
  await page.getByText('The image is read on this device and is not added to your household account.',{exact:false}).waitFor();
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
  await page.locator('footer').getByRole('button',{name:'Offline copy',exact:true}).click();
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
  if (!hosted) {
    await nav('BasketScout');
    await page.getByText('Walmart · Sample store 1', { exact: true }).waitFor();
    await page.getByText('Lowest entered price', { exact: false }).waitFor();
    await nav('Cook or Order');
  }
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
  await construction('Live grocery prices');
  await construction('Nearby store lookup');
  await construction('Instacart shopping handoff');
  await page.getByText('No verified prices are available',{exact:false}).waitFor();
  await page.setViewportSize({width:720,height:1280});
  await nav('Home');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Overflow on tablet Home');
  await page.setViewportSize({width:390,height:844});
  for(const name of ['Home','Meal planner','Recipes','Grocery list','Pantry','BasketScout','Budget','Savings','Cook or Order']){
    await nav(name);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Overflow on '+name);
  }
  await nav('Meal planner');
  await button('Month view').click();
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Overflow in phone month calendar');
  assert.equal(await page.locator('.month-calendar').evaluate(element=>element.scrollWidth<=element.clientWidth),true);
  await button('Close').click();
  await nav('Savings');
  await construction('Live deals and coupons');
  await construction('Live price watches');
  await nav('Recipes');
  await button('Import recipe').click();
  await construction('Recipe link import', page.getByRole('dialog'));
  await button('Paste recipe text').waitFor();
  await button('Read a photo').waitFor();
  await button('Close').click();
  await page.getByRole('link',{name:'Food safety',exact:true}).click();
  await heading('Food safety');
  await page.getByRole('link',{name:'Warehouse clubs',exact:true}).click();
  await heading('Warehouse clubs');
  await construction('Live warehouse club comparison');
  await button('Theme').click();
  await page.getByLabel('Theme').selectOption('dark');
  await button('Save appearance').click();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  assert.deepEqual(photoUploads,[]);
  assert.deepEqual(errors,[]);
  const mobile = await browser.newContext({ ...devices['Pixel 7'] });
  try {
    const mobilePage = await mobile.newPage();
    mobilePage.setDefaultTimeout(12000);
    const mobileButton = name => mobilePage.getByRole('button', { name, exact: true });
    const mobileNav = name => mobilePage.locator('nav').getByRole('link', { name, exact: true }).click();
    await mobilePage.goto(origin + '/#grocery');
    await mobileButton('Add grocery item').click();
    await mobilePage.getByLabel('Item name').fill('Mobile guest groceries');
    await mobileButton('Add item').click();
    await mobilePage.reload();
    await mobilePage.getByText('Mobile guest groceries', { exact: true }).waitFor();
    await mobileNav('Cook or Order');
    await construction('Live restaurant search and checkout', mobilePage);
    await mobileButton('Enter prices').click();
    await mobilePage.getByLabel('Meal or restaurant').fill('Mobile dinner');
    await mobilePage.getByLabel('Cooking total in USD').fill('0');
    await mobilePage.getByLabel('Order total in USD').fill('17.90');
    await mobileButton('Save comparison').click();
    await mobilePage.getByText('Cooking costs $17.90 less.', { exact:true }).waitFor();
    await mobileButton('Edit comparison').click();
    assert.equal(await mobilePage.getByLabel('Cooking total in USD').inputValue(), '0.00');
    await mobilePage.getByLabel('Cooking total in USD').fill('17.90');
    await mobileButton('Save comparison').click();
    await mobilePage.getByText('Both options have the same total.', { exact:true }).waitFor();
    await mobileButton('Clear comparison').click();
    await mobileButton('Enter prices').waitFor();
    await mobileButton('Account').click();
    await mobileButton('Sign in').click();
    await mobilePage.getByLabel('Email',{exact:true}).fill(email);
    await mobilePage.getByLabel('Password',{exact:true}).fill(password);
    const [signedIn] = await Promise.all([
      mobilePage.waitForResponse(response => response.url().endsWith('/api/account/login')),
      mobileButton('Sign in').click(),
    ]);
    assert.equal(signedIn.status(), 200);
    const signedInCookie = (await mobile.cookies(origin)).find(item => item.name === sessionName);
    assert.equal(signedInCookie.expires, -1);
    const signIn = await mobile.request.get(origin + '/api/account');
    assert.equal(signIn.status(), 200, await signIn.text());
    const { household } = await signIn.json();
    assert.ok(household.pantry.some(item => item.name === 'Tissue box'));
    assert.ok(household.receipts.some(item => item.store === 'Sample Family Market' && item.total === 1873));
    await mobileButton('My account').waitFor();
    await mobilePage.getByRole('heading', { name: 'Cook or Order', exact: true }).waitFor();
    assert.equal(await mobilePage.evaluate(() => isSecureContext), true);
    await mobilePage.waitForFunction(() => Boolean(navigator.serviceWorker.controller), { timeout: 15000 });
    const manifest = await (await mobile.request.get(origin + '/manifest.webmanifest')).json();
    assert.equal(manifest.display, 'standalone');
    assert.equal((await mobile.request.get(origin + '/api/family/members')).status(), 200);
    await mobileButton('My account').click();
    await mobileButton('Sign out').click();
    await mobileButton('Account').waitFor();
    await mobileNav('Grocery list');
    await mobilePage.getByText('Mobile guest groceries', { exact: true }).waitFor();
    assert.equal(await mobilePage.getByText('Guest groceries', { exact: true }).count(), 0);
    assert.equal((await mobile.request.get(origin + '/api/family/members')).status(), 401);
    assert.equal((await (await mobile.request.get(origin + '/api/account', {
      headers: { Cookie: sessionName + '=' + signedInCookie.value },
    })).json()).email, null);
  } finally { await mobile.close(); }
  console.log('Desktop, tablet and phone browser checks passed for guest plans, account upgrade, household profiles, private list revocation, store sync, OCR, and offline recovery.');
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
