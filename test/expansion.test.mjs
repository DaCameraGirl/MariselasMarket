import test from 'node:test';
import assert from 'node:assert/strict';
import { extractReceipt } from '../public/receipt.mjs';
import { importRecipeText, menuRequest, suggestMenu } from '../public/meal-tools.mjs';
import { recipes } from '../public/recipes.mjs';
import { pantryWarnings, useFirstIngredients, replenishmentSuggestions } from '../public/pantry-tools.mjs';
import { compareRecall } from '../public/recall-match.mjs';
import { applyCoupons } from '../public/savings.mjs';
import { buyLine, compareBaskets } from '../public/pricing.mjs';
import { directions, breakEven, bulkCheck } from '../public/route-tools.mjs';
import { sealOffline, unsealOffline } from '../public/offline.mjs';
import { recipeMetadata } from '../src/recipe-import.mjs';
import { fdaRecall, fsisRecall } from '../src/recalls.mjs';
import { groceryList, planningServings, recipeConflicts } from '../public/domain.mjs';
import { listFor } from '../public/state.mjs';

test('extracts receipt money, product quantities and date without inferring a missing total', () => {
  const scan = extractReceipt('Sample Family Market\n12/06/26\n2 x EGGS 5.98\nCHICKEN 12.40\nCLIPPED COUPON -1.00\nSALES TAX 1.35\nTOTAL $18.73\nVISA 18.73');
  assert.equal(scan.store, 'Sample Family Market');
  assert.equal(scan.date, '2026-12-06');
  assert.equal(scan.total, 1873);
  assert.equal(scan.tax, 135);
  assert.equal(scan.discounts, 100);
  assert.equal(scan.items[0].qty, 2);
  assert.equal(scan.items[1].paidCents, 1240);
  assert.equal(extractReceipt('Market\nTAX 0.45\nCARD 13.45').total, null);
});

test('family of seven menu selects pantry ingredients, covers school lunches and scales a batch once', () => {
  const request = menuRequest('Plan meals for seven people this week with a $200 grocery budget, including school lunches, using rice and chicken on hand; use leftovers.', { size: 3 });
  assert.equal(request.servings,7);
  assert.equal(request.budgetCents,20000);
  assert.deepEqual(request.slots,['Dinner','School lunch']);
  const pantry = [{ name:'Chicken breast', qty:5, unit:'lb' }, { name:'Rice', qty:10, unit:'cup' }];
  const rows = suggestMenu(recipes,pantry,request,'2026-12-06');
  assert.equal(rows.filter(row=>row.slot==='School lunch').length,7);
  assert.ok(rows.some(row=>row.servings===14));
  assert.equal(rows.filter(row=>row.leftFromDay!=null).length,2);
  const list=groceryList(rows.map(row=>({
    ingredients:row.recipe?.ingredients ?? [], servings:row.servings, baseServings:row.recipe?.baseServings ?? 4, leftover:!row.recipe,
  })),pantry);
  assert.ok(list.some(row=>row.category==='Bakery'));
});

test('pasted and permitted-link recipe imports preserve quantities and require review for ambiguous lines', () => {
  const data=importRecipeText('Rice skillet\nServes 7\nTotal time 20\nIngredients\n1½ cups rice\n2–3 cups water\nInstructions\nSimmer until tender.');
  assert.equal(data.baseServings,7);
  assert.equal(data.ingredients[0].qty,1.5);
  assert.deepEqual(data.unresolved,['2–3 cups water']);
  const linked=recipeMetadata('<script type="application/ld+json">{"@graph":[{"@type":"Recipe","name":"Rice","recipeIngredient":["2 cups water"],"recipeYield":"7 servings","totalTime":"PT1H10M","recipeInstructions":[{"text":"Cook."}]}]}</script>');
  assert.equal(linked.minutes,70);
  assert.equal(linked.baseServings,7);
});

test('restocking derives only from recorded consumption and flags date labels', () => {
  const rows=pantryWarnings([{name:'Rice',qty:1,unit:'lb',lowStock:2,expiration:'2026-12-08'},
    {name:'Eggs',qty:1,unit:'each',expiration:'2026-12-01'}],[
    {name:'Rice',qty:16,unit:'oz',date:'2026-11-12'}, {name:'Rice',qty:1,unit:'lb',date:'2026-11-27'},
  ],'2026-12-06');
  assert.equal(rows[0].restock,28);
  assert.equal(rows[0].low,true);
  assert.equal(rows[0].expiring,true);
  assert.equal(rows[1].expired,true);
  assert.equal(rows[1].restock,null);
});

test('member portions scale default meals and pantry actions use only recorded label data', () => {
  const members=[
    {profile:{displayName:'Adult',portion:1.25}},
    {profile:{displayName:'Child',portion:.5}},
    {profile:{displayName:'',portion:3}},
  ];
  assert.equal(planningServings(7,members),6.75);
  const week={meals:[{id:'meal',name:'Rice bowls',day:0,slot:'Dinner',baseServings:4,servings:null,
    ingredients:[{name:'Rice',qty:4,unit:'cup',category:'Pantry'}]}],manual:[],checked:{},overrides:{}};
  assert.equal(listFor(week,6.75)[0].qty,6.75);
  const pantry=[
    {name:'Spinach',qty:1,unit:'bag',category:'Produce',expiration:'2026-12-08',lowStock:1,reorderQty:2},
    {name:'Milk',qty:1,unit:'gal',category:'Dairy & eggs',expiration:'2026-12-10',lowStock:0,reorderQty:1},
    {name:'Old bread',qty:1,unit:'loaf',category:'Bakery',expiration:'2026-12-01',lowStock:2,reorderQty:null},
  ];
  assert.deepEqual(useFirstIngredients(pantry,'2026-12-06').map(item=>item.name),['Spinach','Milk']);
  assert.deepEqual(replenishmentSuggestions(pantry,[],'2026-12-06').map(row=>[row.item.name,row.qty]),[['Spinach',2]]);
});

test('menu suggestions prioritize ingredients whose package label date is approaching', () => {
  const library=[
    {id:'later',name:'Bean bowls',slot:'Dinner',baseServings:1,minutes:10,ingredients:[{name:'Beans',qty:1,unit:'can'}]},
    {id:'first',name:'Spinach bowls',slot:'Dinner',baseServings:1,minutes:30,ingredients:[{name:'Spinach',qty:1,unit:'bag'}]},
  ];
  const constraints={servings:1,slots:['Dinner'],leftovers:false,pantryFirst:false,budgetCents:null,occasion:''};
  const rows=suggestMenu(library,[],constraints,'2026-12-06',{priorityNames:new Set(['spinach'])});
  assert.equal(rows[0].recipe.id,'first');
});

test('named household profiles apply individual dietary and allergy warnings without false guarantees', () => {
  const pizza={dietary:['vegetarian'],allergens:['wheat','milk'],ingredients:[{name:'Pizza dough'},{name:'Mozzarella'}]};
  const members=[
    {profile:{displayName:'Alex',portion:.75,diet:'vegan',allergies:'gluten'}},
    {profile:{displayName:'Sam',portion:1,diet:'',allergies:'peanuts'}},
    {profile:{displayName:'',portion:1,diet:'vegan',allergies:'milk'}},
  ];
  assert.deepEqual(recipeConflicts(pizza,{diet:'vegetarian',allergies:'dairy'},members),
    ['dairy','Alex: gluten','Alex: vegan preference']);
  assert.deepEqual(recipeConflicts({dietary:['vegan','vegetarian'],allergens:[],ingredients:[]},{},members),[]);
});

test('recall notices preserve authoritative links and classify incomplete evidence as possible', () => {
  const fda=fdaRecall({ recall_number:'F-42-2026', product_description:'Acme apple juice UPC 036000291452',
    code_info:'LOT: L42', reporting_date:'20261206', reason_for_recall:'Test notice' });
  assert.match(fda.sourceUrl,/^https:\/\/api\.fda\.gov\//);
  assert.equal(compareRecall(fda,{name:'Apple juice',brand:'Acme',lot:'L42',upc:'036000291452'}),'Possible match');
  assert.equal(compareRecall({...fda,scopeVerified:true,purchaseFrom:'2026-12-01'},
    {name:'Apple juice',lot:'L42',upc:'036000291452',purchaseDate:'2026-12-05'}),'Confirmed identifier match');
  assert.equal(compareRecall({...fda,purchaseThrough:'2026-12-01'},
    {name:'Apple juice',lot:'L42',upc:'036000291452',purchaseDate:'2026-12-05'}),null);
  assert.equal(fsisRecall({recall_title:'Sample turkey notice',recall_url:'http://www.fsis.usda.gov/recalls-alerts/sample'}).sourceUrl,
    'https://www.fsis.usda.gov/recalls-alerts/sample');
});

const now=Date.parse('2026-12-06T12:00:00Z');
const window={ startsAt:new Date(now-60_000).toISOString(),endsAt:new Date(now+60_000).toISOString() };
const coupon=(id,extra={})=>({ id,group:id,minPacks:1,maxUses:1,discountCents:100,methods:['Pickup'],requiresClip:false,
  membersOnly:false,withPromotion:true,...window,...extra });
test('eligible coupons stack only with reciprocal permission and respect fulfilled method, limits and clipping', () => {
  const offer={method:'Pickup',coupons:[coupon('a',{stackableWith:['b']}),coupon('b',{stackableWith:['a'],requiresClip:true}),
    coupon('c',{discountCents:350,methods:['Delivery']}),coupon('d',{endsAt:new Date(now-1).toISOString()})]};
  assert.equal(applyCoupons(offer,1000,2,false,{now,membership:false,clipped:[]}).discount,100);
  assert.equal(applyCoupons(offer,1000,2,false,{now,membership:false,clipped:['b']}).discount,200);
});

const item=(id,qty=1)=>({id,name:id,qty,unit:'each'});
const quote=(id,store,cents,more={})=>({lineId:id,offerId:id,priceCents:cents,available:true,retailerId:store,storeKey:store,method:'Pickup',
  store:{distance:3,name:store,address:store+' address'},package:{qty:1,unit:'each'},maxPacks:10,
  fulfillmentFeeCents:0,taxPerPackCents:0,depositPerPackCents:0,retrievedAt:new Date(now).toISOString(),...more});
test('routes reject trivial savings and preserve unknown checkout charges and package constraints', () => {
  const list=[item('A'),item('B')];
  const offers=[quote('A','first',200),quote('B','first',400),quote('A','second',600),quote('B','second',390)];
  const plan=compareBaskets(list,offers,{now,maxStops:2,minimumSavings:50});
  assert.equal(plan.single.checkoutTotal,600);
  assert.equal(plan.multi,null);
  assert.equal(plan.options.find(row=>row.stops===2).netSavings,10);
  assert.match(directions('One & Two'),/One\+%26\+Two/);
  const packList=[quote('A','smaller',180),quote('A','club',1000,{package:{qty:6,unit:'each'},depositPerPackCents:null})];
  const need=item('A',5);
  const opts=packList.map(row=>buyLine(need,row,{now,bulk:true,memberships:[],clipped:[]}));
  assert.equal(bulkCheck(need,opts,{maxPacks:8,weekly:2,weeks:4})[0].total,900);
  assert.equal(breakEven(700,900,2000,12).purchases,10);
  assert.equal(compareBaskets([need],[packList[1]],{now}).single.checkoutTotal,null);
});

test('offline snapshots encrypt menus and reject an incorrect passphrase', async () => {
  const copy={week:'First week',meals:[{name:'Tacos'}],list:[{name:'Eggs'}]};
  const sealed=await sealOffline(copy,'right passphrase for this test');
  assert.doesNotMatch(JSON.stringify(sealed),/Tacos|Eggs/);
  assert.deepEqual(await unsealOffline(sealed,'right passphrase for this test'),copy);
  await assert.rejects(unsealOffline(sealed,'wrong passphrase for this test'),/could not unlock/);
});
