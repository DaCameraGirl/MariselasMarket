import test from 'node:test';
import assert from 'node:assert/strict';
import { groceryList, basketOptions, parseSize } from '../public/domain.mjs';
import { interpretMenu } from '../public/recipes.mjs';
import { lookup } from '../src/location.mjs';

test('matches the five example meals and flags unknown dishes for review', () => {
  const meals = interpretMenu(`Monday: Spaghetti and garlic bread
Tuesday: Chicken tacos
Wednesday: Hamburgers and fries
Thursday: Baked chicken, rice and vegetables
Friday: Homemade pizza
Saturday school lunch: A custom sandwich
Sunday: Leftovers`);
  assert.deepEqual(meals.slice(0, 5).map(meal => meal.recipe.id), ['spaghetti', 'tacos', 'burgers', 'chicken', 'pizza']);
  assert.equal(meals[5].slot, 'School lunch');
  assert.equal(meals[5].recipe, null);
  assert.equal(meals[6].leftover, true);
  const [combined] = interpretMenu('Monday dinner: Cook roast chicken with broccoli and garden salad for the family');
  assert.deepEqual(combined.recipe.ingredients.map(item => item.name),
    ['Chicken thighs', 'Olive oil', 'Broccoli', 'Romaine lettuce', 'Tomatoes', 'Cucumber', 'Olive oil']);
  assert.equal(interpretMenu('Monday: roast chicken with a mystery side')[0].recipe, null);
});

test('consolidates compatible units, scales servings and uses pantry stock once', () => {
  const list = groceryList([
    { baseServings: 4, servings: 8, ingredients: [
      { name: 'Ground beef', qty: 1, unit: 'lb', category: 'Meat & seafood' },
      { name: 'Ground beef', qty: 8, unit: 'oz', category: 'Meat & seafood' },
    ] },
  ], [{ name: 'Ground beef', qty: 1, unit: 'lb' }], [
    { name: 'Paper towels', qty: 1, unit: 'pack', category: 'Household' },
  ]);
  assert.equal(list.find(item => item.name === 'Ground beef').qty, 2);
  assert.equal(list.find(item => item.name === 'Ground beef').pantryUsed, 1);
  assert.equal(list.find(item => item.name === 'Paper towels').qty, 1);
});

test('pantry deducts exact required brands first and respects incompatible measures', () => {
  const named = { name: 'Milk', qty: 1, category: 'Dairy & eggs', unit: 'gal' };
  const list = groceryList([], [{ ...named, brand: 'Brand A' }, { ...named, unit: 'lb' }], [
    named, { ...named, brand: 'Brand A', generic: false },
  ]);
  assert.equal(list.length, 1);
  assert.equal(list[0].brand, undefined);
});

test('uses supported sizes and declines ambiguous packaging', () => {
  assert.deepEqual(parseSize('2 × 12 fl. oz.'), { qty: 24, unit: 'fl oz' });
  assert.deepEqual(parseSize('12 ct'), { qty: 12, unit: 'each' });
  assert.equal(parseSize('family size'), null);
  assert.equal(parseSize('1 lb - 3 lb'), null);
});

test('optimizes confirmed whole packages, prices extra stops and surfaces missing items', () => {
  const item = (id, qty) => ({ id, name: id, qty, unit: 'each' });
  const items = [item('milk', 1), item('eggs', 16), item('bread', 1)];
  const now = Date.now();
  const offer = (storeKey, lineId, priceCents, qty, more = {}) => ({
    storeKey, lineId, priceCents, package: { qty, unit: 'each' }, available: true,
    maxPacks: 4, retrievedAt: new Date(now).toISOString(), offerId: lineId,
    ...more,
  });
  const offers = [
    offer('a', 'milk', 250, 1), offer('a', 'eggs', 450, 12),
    offer('b', 'eggs', 200, 12), offer('b', 'milk', 50, 1, { membershipRequired: true }),
    offer('b', 'bread', 50, 1, { retrievedAt: new Date(now - 16 * 60_000).toISOString() }),
    offer('b', 'bread', 90, 1, { available: false }),
  ];
  const result = basketOptions(items, offers, { now, maxStops: 2, stopCostCents: 100 });
  assert.equal(result[0].total, 750);
  assert.equal(result[0].lines.find(line => line.offer.lineId === 'eggs').packs, 2);
  assert.deepEqual(result[0].missing, ['bread']);
  assert.equal(result[1].total, 1150);
  assert.deepEqual(basketOptions([item('eggs', 16)], [offer('a', 'eggs', 100, 12, { maxPacks: 1 })], { now }), []);
});

test('rejects one store SKU approved for two grocery lines', () => {
  const now = Date.now();
  const offer = { storeKey: 'a', priceCents: 200, package: { qty: 1, unit: 'each' },
    available: true, offerId: 'sku', retrievedAt: new Date(now).toISOString() };
  const items = ['a', 'b'].map(id => ({ id, name: id, qty: 1, unit: 'each' }));
  assert.deepEqual(basketOptions(items, items.map(item => ({ ...offer, lineId: item.id })), { now }), []);
});

test('preserves leading zeros and returns city/state and GPS matches', () => {
  assert.equal(lookup(new URLSearchParams({ zip: '02108' }))[0].city, 'Boston');
  assert.ok(lookup(new URLSearchParams({ city: 'Boston', state: 'Massachusetts' })).some(place => place.zip === '02108'));
  assert.ok(lookup(new URLSearchParams({ lat: '42.357', lon: '-71.064' })).some(place => place.city === 'Boston'));
  assert.deepEqual(lookup(new URLSearchParams({ zip: '00000' })), []);
});
