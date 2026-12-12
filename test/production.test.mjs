import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { compareBaskets, gtinKey, normalizePackage } from '../public/pricing.mjs';
import { ledger } from '../public/household.mjs';
import { fresh, emptyWeek } from '../public/state.mjs';
import { itemKey } from '../public/domain.mjs';
import { roleCapabilities } from '../src/accounts.mjs';
import { openDatabase } from '../src/database.mjs';

test('household roles keep administration, planning and restricted shopping permissions separate',()=>{
  assert.deepEqual(roleCapabilities('admin'),{manageMembers:true,editHousehold:true,shopAssigned:true,requestMeals:true});
  assert.equal(roleCapabilities('adult').manageMembers,false);
  assert.equal(roleCapabilities('adult').editHousehold,true);
  assert.equal(roleCapabilities('restricted').editHousehold,false);
  assert.equal(roleCapabilities('viewer').shopAssigned,false);
});

test('upgrades legacy household role tables without losing members or open invitations',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'market-role-migration-'));
  try{
    const path=join(dir,'legacy.sqlite'),legacy=new DatabaseSync(path);
    legacy.exec(`PRAGMA foreign_keys=ON;
      CREATE TABLE members(id TEXT PRIMARY KEY,email TEXT NOT NULL UNIQUE,password TEXT NOT NULL,household TEXT,version INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE family_links(member TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,owner TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('editor','shopper','viewer')));
      CREATE TABLE family_invites(hash TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('editor','shopper','viewer')),expires INTEGER NOT NULL);
      INSERT INTO members(id,email,password) VALUES ('owner','owner@example.test','x'),('member','member@example.test','x');
      INSERT INTO family_links VALUES ('member','owner','shopper');
      INSERT INTO family_invites VALUES ('legacy-invite','owner','editor',9999999999999);`);
    legacy.close();
    const migrated=openDatabase(path);
    assert.equal(migrated.prepare('SELECT role FROM family_links WHERE member=?').get('member').role,'shopper');
    assert.equal(migrated.prepare('SELECT role FROM family_invites WHERE hash=?').get('legacy-invite').role,'editor');
    assert.match(migrated.prepare("SELECT sql FROM sqlite_master WHERE name='family_links'").get().sql,/restricted/);
    assert.equal(migrated.prepare('SELECT revoked FROM family_invites WHERE hash=?').get('legacy-invite').revoked,0);
    migrated.close();
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('normalizes comparable packages and validates barcode check digits', () => {
  assert.deepEqual(normalizePackage('2 × 12 fl. oz.'), { qty: 24, unit: 'fl oz' });
  assert.deepEqual(normalizePackage('500 milliliters (pack of 6)'), { qty: 3000, unit: 'ml' });
  assert.deepEqual(normalizePackage('1/2 gallon'), { qty: 0.5, unit: 'gal' });
  assert.deepEqual(normalizePackage('12 rolls'), { qty: 12, unit: 'each' });
  assert.equal(normalizePackage('12 oz 2'), null);
  assert.equal(normalizePackage('2–3 lb'), null);
  assert.equal(gtinKey('036000291452'), '00036000291452');
  assert.equal(gtinKey('00036000291452'), '00036000291452');
  assert.equal(gtinKey('036000291453'), null);
});

const now = Date.parse('2026-12-05T15:00:00Z');
function offer(lineId, retailerId, priceCents, extras = {}) {
  return { lineId, retailerId, storeKey: retailerId + ':store', offerId: lineId, name: lineId,
    method: 'Pickup', available: true, package: { qty: 1, unit: 'each' }, priceCents, maxPacks: 10,
    store: { name: retailerId, distance: 3 }, retrievedAt: new Date(now).toISOString(), ...extras };
}
const groceries = ['eggs', 'milk'].map(id => ({ id, name: id, qty: 1, unit: 'each' }));

test('compares individual, single and multi-retailer plans including fulfillment, travel and an unknown fee', () => {
  const list = [
    offer('eggs', 'a', 200, { fulfillmentFeeCents: 0 }), offer('milk', 'a', 700, { fulfillmentFeeCents: 0 }),
    offer('eggs', 'b', 500, { fulfillmentFeeCents: 50, method: 'Delivery' }),
    offer('milk', 'b', 250, { fulfillmentFeeCents: 50, method: 'Delivery' }),
    offer('eggs', 'c', 50), offer('milk', 'c', 50),
  ];
  const calculated = compareBaskets(groceries, list, { now, maxStops: 2, mileCents: 10, stopCostCents: 30 });
  assert.equal(calculated.single.total, 800);
  assert.equal(calculated.multi.total, 590);
  assert.equal(calculated.multi.travel, 90);
  assert.equal(calculated.cheapestItems[0].total, 50);
  assert.ok(calculated.options.some(result => result.total === null && result.unknown.length));
});

test('handles dated BOGO, excess units, bundle limits and membership charged once per retailer', () => {
  const terms = { type: 'bogo', buy: 1, free: 1, sameSku: true, membersOnly: true,
    startsAt: new Date(now - 60_000).toISOString(), endsAt: new Date(now + 60_000).toISOString(), limitGroups: 1 };
  const x = [offer('eggs', 'club', 420, { promotion: terms, membershipRequired: true, membershipFeeCents: 800, fulfillmentFeeCents: 0 }),
    offer('milk', 'club', 310, { promotion: terms, membershipRequired: true, membershipFeeCents: 800, fulfillmentFeeCents: 0 })];
  const eligible = groceries.map(row => ({ ...row, qty: 2 }));
  assert.equal(compareBaskets(eligible, x, { now }).options.length, 0);
  const joined = compareBaskets(eligible, x, { now, joinMemberships: true }).single;
  assert.equal(joined.membership, 800);
  assert.equal(joined.total, 1530);
  assert.ok(joined.lines.every(row => row.packs === 2 && row.promotion));
  const extra = compareBaskets([groceries[0]], [x[0]], { now, memberships: ['club'] }).single;
  assert.equal(extra.lines[0].packs, 2);
  assert.equal(extra.lines[0].excess, 1);
  const bundle = { type: 'bundle', quantity: 2, totalCents: 600, membersOnly: false, limitGroups: 1,
    startsAt: terms.startsAt, endsAt: terms.endsAt };
  const result = compareBaskets([{ ...groceries[0], qty: 3 }], [
    offer('eggs', 'a', 400, { promotion: bundle, fulfillmentFeeCents: 0 }),
  ], { now }).single;
  assert.equal(result.total, 1000);
  assert.equal(compareBaskets([groceries[0]], [offer('eggs', 'a', 500, {
    promotion: { ...bundle, totalCents: 300 }, fulfillmentFeeCents: 0,
  })], { now }).single.lines[0].excess, 1);
});

test('budgets use actual receipts and independent Monday and calendar-month boundaries', () => {
  const totals = ledger([{ date: '2026-11-30', total: 789 }, { date: '2026-12-01', total: 456 },
    { date: '2026-12-07', total: 123 }], { week: { '2026-11-30': 3000 }, month: { '2026-12': 2000 } }, '2026-12-05');
  assert.equal(totals.week.spent, 1245);
  assert.equal(totals.week.remaining, 1755);
  assert.equal(totals.month.spent, 579);
  assert.equal(totals.month.remaining, 1421);
});

test('invited household authentication, private API, revision conflict and sign out', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'market-account-test-'));
  const env = { ...process.env, PORT: '0', HOST: '127.0.0.1', MARKET_ORIGIN: '', MARKET_RETAILER_CONFIG: '',
    MARKET_DB: join(dir, 'market.sqlite'), MARKET_REQUIRE_ACCOUNT: 'true', MARKET_ALLOW_GUESTS: 'false',
    MARKET_SECURE_COOKIES: 'false', MARKET_EDITION: 'standard' };
  const invite = () => execFileSync(process.execPath, ['src/invite.mjs'], { env, encoding: 'utf8' }).trim().split(' ').at(-1);
  const server = spawn(process.execPath, ['src/server.mjs'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) { server.kill(); await once(server, 'exit'); }
    await rm(dir, { recursive: true, force: true });
  });
  const [logs] = await once(server.stdout, 'data');
  const base = String(logs).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  const request = (path, options) => fetch(base + '/api/' + path, options);
  const post = (path, data, cookie = '', headers = {}) => request(path, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie, ...headers }, body: JSON.stringify(data) });
  assert.equal((await request('integrations')).status, 401);
  const token = invite();
  const credentials = { email: 'demo@example.test', password: 'password-for-this-test' };
  assert.equal((await post('account/register', { ...credentials, invite: token }, '', { Origin: 'https://other.test' })).status, 403);
  const registered = await post('account/register', { ...credentials, invite: token });
  const cookie = registered.headers.get('set-cookie').split(';')[0];
  assert.match(registered.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
  assert.doesNotMatch(registered.headers.get('set-cookie'), /Max-Age|Expires/i);
  assert.equal((await registered.json()).defaults.size, 4);
  assert.equal((await post('account/register', { ...credentials, email: 'other@example.test', invite: token })).status, 400);
  const listing = await (await request('integrations', { headers: { Cookie: cookie } })).json();
  assert.equal(listing.retailers.length, 24);
  assert.equal(listing.retailers.some(row => row.enabled), false);
  const document = fresh({ name: 'Test', size: 9, diet: '', allergies: '' });
  document.retailerStores.kroger = { id:'01400513', name:'Synthetic Kroger',
    address:'100 Main St, Cincinnati, OH, 45202', zip:'45202' };
  document.receipts.push({ id: 'entry', date: '2026-12-02', store: 'Receipt store', total: 567, items: [] });
  document.pantry.push({id:'spinach',name:'Spinach',qty:1,unit:'bag',category:'Produce',storage:'Refrigerator',
    expiration:'2026-12-16',lowStock:1,reorderQty:2,lot:'synthetic-lot'});
  const week = '2026-11-30';
  const supplies = ['Paper towels','Pet food'].map(name=>({name,qty:1,unit:'pack',category:'Other'}));
  supplies[0].source = { provider:'Kroger Products API', store:'Synthetic Kroger', productId:'fixture-product',
    retrievedAt:'2026-12-02T12:00:00.000Z' };
  document.weeks[week] = { ...emptyWeek(), manual: supplies, meals:[{id:'rice-meal',name:'Rice bowls',day:0,slot:'Dinner',
    baseServings:1,servings:null,ingredients:[{name:'Rice',qty:1,unit:'cup',category:'Pantry'}]}] };
  assert.equal((await post('account/save', { version: 0, household: document }, cookie)).status, 200);
  assert.equal((await post('account/save', { version: 0, household: document }, cookie)).status, 409);
  const two = await post('account/register', { ...credentials, email: 'second@example.test', invite: invite() });
  const otherCookie = two.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await request('account', { headers: { Cookie: otherCookie } })).json()).household, null);
  const savedHousehold = (await (await request('account', { headers: { Cookie: cookie } })).json()).household;
  assert.equal(savedHousehold.household.size, 9);
  assert.equal(savedHousehold.retailerStores.kroger.id, '01400513');
  const shopperInviteResponse=await post('family/invite', { role: 'restricted' }, cookie);
  assert.equal(shopperInviteResponse.status,200,await shopperInviteResponse.clone().text());
  const shopperInvite = await shopperInviteResponse.json();
  const shopper = await post('account/register', { ...credentials, email:'shopper@example.test', invite:shopperInvite.token });
  assert.equal(shopper.status,200,await shopper.clone().text());
  const shopperCookie = shopper.headers.get('set-cookie').split(';')[0];
  assert.equal((await shopper.json()).role,'restricted');
  assert.equal((await post('account/save', { household:document, version:1 },shopperCookie)).status,403);
  assert.equal((await post('family/check', {week,id:itemKey(supplies[0]),checked:true},shopperCookie)).status,403);
  assert.equal((await post('family/assign',{week,id:itemKey(supplies[0]),assignee:'shopper@example.test'},cookie)).status,200);
  assert.equal((await post('family/check', {week,id:itemKey(supplies[0]),checked:true},shopperCookie)).status,200);
  assert.equal((await post('family/check', {week,id:itemKey(supplies[1]),checked:true},cookie)).status,200);
  assert.equal((await post('family/meal',{week,name:'Baked chicken'},shopperCookie)).status,200);
  const profile=await post('family/profile',{email:'shopper@example.test',displayName:'Alex',portion:.75,diet:'vegetarian',allergies:'peanuts'},shopperCookie);
  assert.equal(profile.status,200,await profile.clone().text());
  assert.equal((await profile.json()).members.find(row=>row.email==='shopper@example.test').profile.portion,.75);
  const shared = await (await request('account',{headers:{Cookie:cookie}})).json();
  assert.ok(supplies.every(row=>shared.household.weeks[week].checked[itemKey(row)]));
  assert.equal(shared.household.mealRequests[0].requester,'shopper@example.test');
  const listShare=await (await post('family/share',{week,hours:1},cookie)).json();
  const publicList=await fetch(base+listShare.path);
  assert.equal(publicList.status,200);
  const publicHtml=await publicList.text();
  assert.match(publicHtml,/Paper towels/);
  assert.match(publicHtml,/8\.75 cup/);
  assert.doesNotMatch(publicHtml,/shopper@example\.test/);
  assert.equal((await post('family/share/revoke',{id:listShare.id},cookie)).status,200);
  assert.equal((await fetch(base+listShare.path)).status,404);
  const revokedInvite=await (await post('family/invite',{role:'adult'},cookie)).json();
  assert.equal((await post('family/invite/revoke',{id:revokedInvite.id},cookie)).status,200);
  assert.equal((await post('account/register',{...credentials,email:'revoked@example.test',invite:revokedInvite.token})).status,400);
  const history=await (await request('family/activity',{headers:{Cookie:cookie}})).json();
  assert.ok(['item-assigned','item-completed','profile-updated','list-revoked'].every(action=>history.activity.some(row=>row.action===action)));
  const adminInvite=await (await post('family/invite',{role:'admin'},cookie)).json();
  const admin=await post('account/register',{...credentials,email:'admin@example.test',invite:adminInvite.token});
  assert.equal(admin.status,200,await admin.clone().text());
  const adminCookie=admin.headers.get('set-cookie').split(';')[0];
  assert.equal((await post('family/invite',{role:'adult'},adminCookie)).status,200);
  assert.equal((await post('family/invite',{role:'admin'},adminCookie)).status,403);
  assert.equal((await post('family/member',{email:'shopper@example.test',role:'adult'},adminCookie)).status,200);
  assert.equal((await post('family/member',{email:'admin@example.test',role:'restricted'},adminCookie)).status,403);
  assert.equal((await post('family/member',{email:'shopper@example.test',role:'restricted'},cookie)).status,200);
  assert.equal((await post('family/assign',{week,id:itemKey(supplies[0]),assignee:''},cookie)).status,200);
  assert.equal((await post('family/check',{week,id:itemKey(supplies[0]),checked:false},shopperCookie)).status,403);
  assert.equal((await post('family/delete-account',{ password:credentials.password },shopperCookie)).status,200);
  const exported=await (await request('family/export',{headers:{Cookie:cookie}})).json();
  assert.doesNotMatch(JSON.stringify(exported),/shopper@example\.test/);
  assert.equal(exported.household.mealRequests.length,0);
  assert.equal((await request('integrations',{headers:{Cookie:shopperCookie}})).status,401);
  const remembered = await post('account/login', { ...credentials, remember: true }, cookie);
  assert.equal(remembered.status, 200);
  assert.match(remembered.headers.get('set-cookie'), /Max-Age=2592000/);
  const rememberedCookie = remembered.headers.get('set-cookie').split(';')[0];
  assert.notEqual(rememberedCookie, cookie);
  assert.equal((await request('integrations', { headers: { Cookie: cookie } })).status, 401);
  const signedOut = await post('account/logout', {}, rememberedCookie);
  assert.equal(signedOut.status, 200);
  assert.match(signedOut.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal((await request('family/members', { headers: { Cookie: rememberedCookie } })).status, 401);
});
