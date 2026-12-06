import { days, slots, units, categories, tidy, round } from './domain.mjs';
import { interpretMenu } from './recipes.mjs';
import { state, persist, hasStorageIssue, addDays, dateKey, monday, library, emptyWeek, getWeek, listFor, replaceState, guestState, hasGuestData } from './state.mjs';
import { gtinKey } from './pricing.mjs';
import { ledger, validDate, centsFromField } from './household.mjs';
import * as view from './views.mjs';

const { html, btn, attr, options } = view;
const $ = selector => document.querySelector(selector);
const main = $('#main');
const modal = $('#modal');
const announcement = $('#notice');
const routes = new Set(['home', 'planner', 'recipes', 'grocery', 'pantry', 'basket', 'budget', 'integrations']);
let account = { email: null, privateMode: true, version: 0 };
let accountReady = false;
let pendingSave = null;
let syncing = null;
let syncError = '';
let integrationData = null;
let integrationsError = '';
let receiptDay = dateKey(new Date());
let installEvent = null;
let weekKey = monday();
let recipeFilter = '';
let favoritesOnly = false;
let timer;
let marketEpoch = 0;
let market = {
  prices: null, approved: new Set(), status: { Walmart: 'Checking configuration', "Sam’s Club": 'Club-specific pricing connection unavailable', Instacart: 'Checking configuration' },
  discovery: null, pricing: false, discovering: false, instacart: null, instacartPayload: null,
};
const route = () => routes.has(location.hash.slice(1)) ? location.hash.slice(1) : 'home';
const id = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
const currentWeek = () => getWeek(weekKey);
const currentList = () => listFor(currentWeek());
const unchecked = () => currentList().filter(item => !currentWeek().checked[item.id]);
const asNumber = (data, field) => Number(data.get(field));
const checked = (condition) => condition ? ' checked' : '';

function report(message) {
  clearTimeout(timer);
  announcement.textContent = message;
  timer = setTimeout(() => { announcement.textContent = ''; }, 5000);
}
function render() {
  const destination = route();
  const week = currentWeek();
  const list = listFor(week);
  const content = {
    home: () => view.home(weekKey, week, list),
    planner: () => view.planner(weekKey, week),
    recipes: () => view.recipePage(recipeFilter, favoritesOnly),
    grocery: () => view.grocery(weekKey, week, list),
    pantry: view.pantry,
    basket: () => view.basket(list, { ...market, checked: week.checked }),
    budget: () => view.budget(state.receipts, ledger(state.receipts, state.budgets, receiptDay), receiptDay),
    integrations: () => view.integrations(integrationData, integrationsError),
  };
  $('#account-button').textContent = account.email ? 'My account' : 'Account';
  if (!accountReady || account.privateMode && !account.email) {
    main.innerHTML = '<section class="panel"><h1>Marisela’s Market</h1><p class="muted">'
      + (accountReady ? 'Sign in with an invited household account to open the private market.' : 'Opening your market…') + '</p>'
      + (accountReady ? '<div class="actions results">' + btn('Sign in', 'signin', 'primary') + btn('Create account', 'register') + '</div>' : '') + '</section>';
    return;
  }
  main.innerHTML = (syncError ? '<div class="info warn" role="status">' + html(syncError)
    + ' ' + btn('Retry save', 'sync', 'small quiet') + '</div>' : '') + (hasStorageIssue() ? '<p class="info warn">Browser storage is unavailable. Changes may be lost when this page closes.</p>' : '')
    + content[destination]();
  $('#header-location').textContent = state.location?.zip ?? 'Set location';
  $('#header-location').setAttribute('aria-label', state.location ? 'Change shopping location ' + state.location.zip : 'Set shopping location');
  for (const nav of document.querySelectorAll('[data-nav]')) {
    if (nav.dataset.nav === destination) nav.setAttribute('aria-current', 'page');
    else nav.removeAttribute('aria-current');
  }
  document.title = (destination === 'home' ? '' : {
    planner: 'Meal planner', recipes: 'Recipes', grocery: 'Grocery list', pantry: 'Pantry', basket: 'BasketScout', budget: 'Budget', integrations: 'Retailer integrations',
  }[destination] + ' | ') + 'Marisela’s Market';
}
function invalidatePrices() {
  marketEpoch++;
  Object.assign(market, { prices: null, approved: new Set(), pricing: false, instacart: null, instacartPayload: null });
}
function save({ priced = true } = {}) {
  if (priced) invalidatePrices();
  if (account.email) {
    pendingSave = structuredClone(state);
    if (!syncError) void flushAccount();
  } else if (accountReady && !account.privateMode) persist();
  render();
}
async function flushAccount() {
  if (syncing) return syncing;
  if (!account.email || !pendingSave) return;
  syncing = (async () => {
    try {
      while (pendingSave) {
        const snapshot = pendingSave;
        pendingSave = null;
        try {
          const result = await api('account/save', { version: account.version, household: snapshot });
          account.version = result.version;
        } catch (error) {
          pendingSave ??= snapshot;
          throw error;
        }
      }
      if (syncError) { syncError = ''; render(); }
    } catch (error) {
      syncError = 'Household changes are unsaved. ' + error.message;
      render();
    }
  })().finally(() => { syncing = null; });
  return syncing;
}
function activateAccount(info) {
  account = info;
  accountReady = true;
  try { localStorage.setItem('mariselas-market.private', String(info.privateMode)); } catch {}
  const hasDraft = !account.email && hasGuestData();
  if (account.email) replaceState(info.household, info.defaults);
  else if (!hasDraft) replaceState(null, info.defaults);
  else replaceState(guestState(), info.defaults);
  pendingSave = null;
  syncError = '';
  market.discovery = null;
  integrationData = null;
  invalidatePrices();
  render();
}
function credentials(register = false) {
  const title = register ? 'Create household account' : 'Sign in';
  editor(title, field('Email', 'email', '', 'type="email" required maxlength="254" autocomplete="email"')
    + field('Password', 'password', '', 'type="password" required minlength="12" maxlength="128" autocomplete="'
      + (register ? 'new-password' : 'current-password') + '"')
    + (register ? field('One-time invitation', 'invite', '', 'required maxlength="43" autocomplete="off"') : ''),
  title, async data => {
    const info = await api('account/' + (register ? 'register' : 'login'), Object.fromEntries(data));
    modal.close();
    activateAccount(info);
    updateStatus();
    if (['integrations', 'basket'].includes(route())) loadIntegrations();
    if (!info.household && hasGuestData()) report('You can import your previous local household from My account.');
  });
}
function openAccount() {
  if (!account.email) {
    dialog('Your household account', '<p class="muted">Sign in to keep your lists, budgets and meal plans across devices.</p><div class="actions results">'
      + btn('Sign in', 'signin', 'primary') + btn('Create account', 'register') + '</div>');
    return;
  }
  dialog('My account', '<p>' + html(account.email) + '</p><div class="actions results">'
    + btn('Household profile', 'household', 'small') + btn('Sign out', 'signout', 'small')
    + (!account.household && hasGuestData() && account.version === 0 && !pendingSave
      ? btn('Import local household', 'import-guest', 'small') : '') + '</div>');
}
async function signout() {
  await flushAccount();
  if (pendingSave) throw new Error('Resolve the unsaved household changes before signing out.');
  await api('account/logout', {});
  modal.close();
  activateAccount(await api('account'));
  updateStatus();
}
function field(label, name, value = '', attributes = '') {
  return '<label>' + html(label) + '<input name="' + name + '" value="' + html(value) + '" ' + attributes + '></label>';
}
function textBox(label, name, value = '', attributes = '') {
  return '<label>' + html(label) + '<textarea name="' + name + '" ' + attributes + '>' + html(value) + '</textarea></label>';
}
function select(label, name, values, selected, first = '') {
  return '<label>' + html(label) + '<select name="' + name + '" aria-label="' + html(label) + '">' + first + options(values, selected) + '</select></label>';
}
function check(label, name, value) {
  return '<label class="check"><input type="checkbox" name="' + name + '"' + checked(value) + '>' + html(label) + '</label>';
}
function dialog(title, content) {
  modal.innerHTML = '<div class="panel"><div class="section-head dialog-head"><h2 id="dialog-title" tabindex="-1">' + html(title)
    + '</h2>' + btn('Close', 'close', 'small quiet') + '</div>' + content + '</div>';
  if (!modal.open) modal.showModal();
  modal.querySelector('h2').focus();
}
function editor(title, fields, submitLabel, onSubmit, extra = '') {
  dialog(title, '<form class="dialog-editor">' + fields + '<p class="message" role="alert"></p><div class="actions"><button class="btn primary">'
    + html(submitLabel) + '</button>' + extra + '</div></form>');
  const form = modal.querySelector('form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = event.submitter;
    if (button) button.disabled = true;
    form.querySelector('.message').textContent = '';
    try { await onSubmit(new FormData(form)); }
    catch (error) { form.querySelector('.message').textContent = error.message; }
    finally { if (button) button.disabled = false; }
  });
}
function confirmAction(title, description, label, execute) {
  editor(title, '<p>' + html(description) + '</p>', label, () => { execute(); modal.close(); });
}
const stockFields = item => '<div class="form-grid">' + field('Item name', 'name', item.name, 'required maxlength="100"')
  + select('Category', 'category', categories, item.category ?? 'Other')
  + field('Quantity', 'qty', item.qty ?? 1, 'type="number" min=".001" max="100000" step="any" required')
  + select('Unit', 'unit', units, item.unit ?? 'each')
  + field('Preferred brand', 'brand', item.brand, 'maxlength="80"')
  + field('Preferred package size', 'size', item.size, 'maxlength="50" placeholder="e.g. 16 oz"')
  + field('Exact UPC or GTIN', 'upc', item.upc, 'maxlength="20" inputmode="numeric"')
  + check('Allow other brands', 'generic', item.generic !== false) + '</div>';
function readStock(data) {
  if (!tidy(data.get('name'))) throw new Error('Enter an item name.');
  const upc = tidy(data.get('upc'));
  if (upc && !gtinKey(upc)) throw new Error('Enter a valid UPC or GTIN including its check digit.');
  return { name: tidy(data.get('name')), qty: asNumber(data, 'qty'), unit: data.get('unit'),
    category: data.get('category'), brand: tidy(data.get('brand')), size: tidy(data.get('size')), generic: data.has('generic'), upc };
}
function editStock(type, itemId) {
  const week = currentWeek();
  const list = type === 'pantry' ? state.pantry : type === 'recurring' ? state.recurring : week.manual;
  const item = itemId ? (type === 'grocery' ? currentList() : list).find(item => item.id === itemId) : null;
  if (itemId && !item) return;
  const label = type === 'pantry' ? 'pantry item' : type === 'recurring' ? 'recurring item' : 'grocery item';
  editor((item ? 'Edit ' : 'Add ') + label, stockFields(item ?? { unit: type === 'pantry' ? 'each' : 'pack' }), item ? 'Save item' : 'Add item', data => {
    const updated = readStock(data);
    if (item && type === 'grocery') week.overrides[item.id] = updated;
    else if (item) Object.assign(item, updated);
    else list.push({ ...updated, id: id() });
    modal.close();
    save();
    report(item ? 'Item updated.' : 'Item added.');
  }, item ? btn('Remove item', 'stock-remove', 'quiet danger', attr('id', item.id) + ' ' + attr('type', type)) : '');
}

function ingredientText(items) {
  return items.map(item => [item.qty, item.unit, item.name, item.category].join(' | ')).join('\n');
}
function parseIngredients(value) {
  return value.split(/\r?\n/).map(tidy).filter(Boolean).map((line, index) => {
    const [quantity, unit, name, category = 'Other', ...extra] = line.split('|').map(tidy);
    const qty = Number(quantity);
    if (!(qty > 0) || qty > 100000 || !units.includes(unit) || !name || name.length > 100 || !categories.includes(category) || extra.length) {
      throw new Error('Check ingredient line ' + (index + 1) + '. Use quantity | unit | name | category.');
    }
    return { qty, unit, name, category };
  });
}
function ingredientsInput(items) {
  return textBox('Ingredients per base recipe', 'ingredients', ingredientText(items), 'rows="5" maxlength="6000" aria-describedby="ingredient-help"')
    + '<p id="ingredient-help" class="muted micro">One per line, for example “2 | lb | Chicken breast | Meat &amp; seafood”. Units: '
    + html(units.join(', ')) + '. Categories: ' + html(categories.join(', ')) + '.</p>';
}
function recipeData(data) {
  const name = tidy(data.get('name'));
  if (!name) throw new Error('Enter a name.');
  return { name, slot: data.get('slot'), baseServings: asNumber(data, 'base'), instructions: data.get('instructions').trim(),
    ingredients: parseIngredients(data.get('ingredients')), allergens: data.get('allergens').split(',').map(tidy).filter(Boolean),
    dietary: [...(data.has('vegetarian') || data.has('vegan') ? ['vegetarian'] : []), ...(data.has('vegan') ? ['vegan'] : [])] };
}
function recipeFields(recipe, showSlot = true) {
  return '<div class="form-grid">' + field('Name', 'name', recipe.name, 'required maxlength="100"')
    + (showSlot ? select('Meal type', 'slot', slots, recipe.slot) : '')
    + field('Base recipe servings', 'base', recipe.baseServings || 4, 'required type="number" min="1" max="100"')
    + field('Allergens, separated by commas', 'allergens', recipe.allergens?.join(', '), 'maxlength="200"')
    + check('Vegetarian', 'vegetarian', recipe.dietary?.includes('vegetarian')) + check('Vegan', 'vegan', recipe.dietary?.includes('vegan')) + '</div>'
    + ingredientsInput(recipe.ingredients ?? []) + textBox('Preparation instructions', 'instructions', recipe.instructions, 'rows="3" maxlength="3500"');
}
function mealFrom(recipe, day, slot, name, leftover = false) {
  return { id: id(), day, slot, name: recipe?.name ?? name, recipeId: recipe?.id ?? null,
    servings: null, baseServings: recipe?.baseServings ?? state.household.size,
    ingredients: structuredClone(recipe?.ingredients ?? []), instructions: recipe?.instructions ?? '',
    allergens: recipe?.allergens ?? [], dietary: recipe?.dietary ?? [],
    leftover, review: !leftover && !recipe };
}
function editMeal(meal) {
  const remains = currentWeek().meals.filter(candidate => candidate.id !== meal.id
    && !candidate.leftover && candidate.day <= meal.day);
  const sources = remains.map(candidate => '<option value="' + html(candidate.id) + '"' + (candidate.id === meal.leftoverFrom ? ' selected' : '')
    + '>' + html(days[candidate.day] + ' · ' + candidate.name) + '</option>').join('');
  const existing = currentWeek().meals.some(candidate => candidate.id === meal.id);
  const warnings = view.conflicts(meal);
  editor(existing ? 'Edit meal' : 'Add meal',
    (warnings.length ? '<p class="info warn">Check ' + html(warnings.join(', ')) + ' and review ingredient labels.</p>' : '')
    + '<div class="form-grid">' + select('Day', 'day', days, days[meal.day])
    + field('Servings for this meal', 'servings', meal.servings ?? '', 'type="number" min="1" max="100" placeholder="Household settings"') + '</div>'
    + recipeFields(meal) + check('Use leftovers without adding ingredients to the list', 'leftover', meal.leftover)
    + '<label>Leftover source<select name="source"><option value="">Unspecified</option>' + sources + '</select></label>',
    'Save meal', data => {
      const updated = recipeData(data);
      const leftover = data.has('leftover');
      if (!leftover && !updated.ingredients.length) throw new Error('Add at least one ingredient or mark this meal as leftovers.');
      const day = days.indexOf(data.get('day'));
      const source = leftover ? remains.find(item => item.id === data.get('source')) : null;
      if (source?.day > day) throw new Error('Choose a leftover source on or before this meal day.');
      Object.assign(meal, updated, { day, servings: data.get('servings') ? asNumber(data, 'servings') : null,
        leftover, leftoverFrom: source?.id ?? null, review: false });
      if (!existing) currentWeek().meals.push(meal);
      modal.close();
      save();
    }, existing ? btn('Remove meal', 'meal-remove', 'quiet danger', attr('id', meal.id)) : '');
}
function chooseMeal(day, slot) {
  const suggested = [...library()].sort((a, b) => Number(b.slot === slot) - Number(a.slot === slot)
    || Number(state.favorites.includes(b.id)) - Number(state.favorites.includes(a.id)));
  editor('Add ' + slot.toLowerCase() + ' for ' + days[day],
    '<label>Recipe template<select name="template"><option value="">Create a meal</option>'
    + suggested.map(recipe => '<option value="' + html(recipe.id) + '">' + html(recipe.name) + '</option>').join('') + '</select></label>',
    'Continue', data => {
      const recipe = suggested.find(item => item.id === data.get('template'));
      editMeal(mealFrom(recipe, day, slot, ''));
    });
}
function editRecipe(recipe = null) {
  editor(recipe ? 'Edit custom recipe' : 'Create recipe', recipeFields(recipe ?? { slot: 'Dinner' }), 'Save recipe', data => {
    const updated = recipeData(data);
    if (!updated.ingredients.length) throw new Error('Enter at least one ingredient.');
    if (recipe) Object.assign(recipe, updated);
    else state.custom.push({ ...updated, id: id(), minutes: null });
    modal.close();
    save({ priced: false });
    report('Recipe saved.');
  }, recipe ? btn('Remove recipe', 'recipe-remove', 'quiet danger', attr('id', recipe.id)) : '');
}
function showRecipe(recipe) {
  const risk = view.conflicts(recipe);
  editor(recipe.name, (risk.length ? '<p class="info warn">Review ' + html(risk.join(', ')) + ' and check ingredient labels.</p>' : '')
    + '<ul class="row-list">' + recipe.ingredients.map(item => '<li class="list-row"><span class="detail">' + html(item.name)
      + '</span><span>' + html(round(item.qty * state.household.size / recipe.baseServings)) + ' ' + html(item.unit) + '</span></li>').join('')
    + '</ul><h3>Preparation</h3><p>' + html(recipe.instructions || 'No preparation instructions saved.') + '</p>'
    + select('Add to day', 'day', days, days[0]), 'Add to meal plan', data => {
      editMeal(mealFrom(recipe, days.indexOf(data.get('day')), recipe.slot, recipe.name));
    }, state.custom.includes(recipe) ? btn('Edit recipe', 'recipe-edit', 'quiet', attr('id', recipe.id)) : '');
}
function menuEntry() {
  const example = 'Monday: Spaghetti and garlic bread\nTuesday: Chicken tacos\nWednesday: Hamburgers and fries\nThursday: Baked chicken, rice and vegetables\nFriday: Homemade pizza';
  editor('Enter your menu', '<p>Enter one meal per line. Add a day and meal type when needed, such as “Tuesday school lunch: Turkey sandwich”.</p>'
    + textBox('Weekly menu', 'menu', '', 'rows="7" required maxlength="5000" placeholder="' + example.replaceAll('\n', '&#10;') + '"')
    + btn('Use example menu', 'example-menu', 'small soft', attr('menu', example)), 'Review menu', data => {
    const parsed = interpretMenu(data.get('menu'), library());
    if (!parsed.length) throw new Error('Enter at least one meal.');
    if (parsed.length > 50) throw new Error('Enter up to 50 meals at a time.');
    if (parsed.some(item => item.name.length > 100)) throw new Error('Keep each meal name to 100 characters or fewer.');
    editor('Review menu', '<ul class="row-list">' + parsed.map(item => '<li class="list-row"><span class="detail"><strong>'
      + html(days[item.day] + ' · ' + item.slot) + '</strong><br>' + html(item.recipe?.name ?? item.name)
      + '</span>' + (item.leftover ? '<span class="pill">Leftovers</span>' : item.recipe
        ? '<span class="pill">Template matched</span>' : '<span class="pill warn">Needs ingredients</span>') + '</li>').join('') + '</ul>',
    'Add meals to week', () => {
      currentWeek().meals.push(...parsed.map(item => mealFrom(item.recipe, item.day, item.slot, item.name, item.leftover)));
      modal.close();
      save();
      report('Menu added to your week.');
    });
  });
}
function household() {
  editor('Household settings', field('Household name', 'name', state.household.name, 'maxlength="80"')
    + field('Household size', 'size', state.household.size, 'required type="number" min="1" max="100"')
    + select('Dietary preference', 'diet', ['vegetarian', 'vegan'], state.household.diet, '<option value="">No preference</option>')
    + field('Food allergies, separated by commas', 'allergies', state.household.allergies, 'maxlength="200" placeholder="e.g. milk, peanuts"')
    + '<p class="muted micro">Recipe flags use listed ingredients and recipe tags. Check retailer labels and cross-contact information before shopping.</p>',
  'Save household', data => {
    state.household = { name: tidy(data.get('name')), size: asNumber(data, 'size'), diet: data.get('diet'), allergies: tidy(data.get('allergies')) };
    modal.close();
    save();
  });
}
function duplicate() {
  const week = currentWeek();
  editor('Duplicate week', field('Any date in the destination week', 'date', addDays(weekKey, 7), 'type="date" required')
    + '<p class="muted micro">Copies meals and manual purchases. The destination must be empty.</p>', 'Duplicate week', data => {
    const key = monday(new Date(data.get('date') + 'T12:00:00'));
    const dest = state.weeks[key];
    if (key === weekKey || dest?.meals.length || dest?.manual.length || Object.keys(dest?.overrides ?? {}).length) {
      throw new Error('Choose a different week with no existing meals or manual items.');
    }
    const mealIds = new Map(week.meals.map(meal => [meal.id, id()]));
    state.weeks[key] = { ...emptyWeek(), manual: structuredClone(week.manual),
      meals: structuredClone(week.meals).map(meal => ({ ...meal, id: mealIds.get(meal.id), leftoverFrom: mealIds.get(meal.leftoverFrom) ?? null })) };
    weekKey = key;
    modal.close();
    save();
  });
}

async function api(path, data) {
  const response = await fetch('/api/' + path, data === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error ?? 'Request failed.'), { status: response.status });
  return body;
}
function setPlace(place, radius) {
  state.location = { city: place.city, state: place.state, zip: place.zip };
  state.radius = radius;
  market.discovery = null;
  market.discovering = false;
  modal.close();
  save();
  report('Shopping location saved.');
}
function choosePlace(places, radius, gps = false) {
  if (!places.length) throw new Error('No U.S. ZIP codes matched. Check the city, state, or ZIP.');
  if (places.length === 1 && !gps) return setPlace(places[0], radius);
  editor('Choose your ZIP code', (gps ? '<p>These are nearby postal-code centers. Confirm your ZIP before looking up stores.</p>' : '')
    + '<label>ZIP code<select name="place">' + places.map(place => '<option value="' + html(place.zip) + '">'
      + html(place.zip + ' · ' + place.city + ', ' + place.state) + '</option>').join('') + '</select></label>',
  'Use this ZIP', data => setPlace(places.find(place => place.zip === data.get('place')), radius));
}
function editLocation() {
  editor('Shopping location', '<p>Enter a U.S. ZIP code or a city and state.</p><div class="form-grid">'
    + field('ZIP code', 'zip', state.location?.zip ?? '', 'inputmode="numeric" pattern="[0-9]{5}" autocomplete="postal-code"')
    + field('Shopping radius in miles', 'radius', state.radius, 'required type="number" min="1" max="100"')
    + field('City', 'city', '', 'maxlength="100" autocomplete="address-level2"')
    + field('State', 'state', '', 'maxlength="45" autocomplete="address-level1"') + '</div>'
    + '<p class="micro muted">Use your device location to suggest nearby ZIP codes. Precise coordinates are used for this lookup and discarded.</p>',
  'Find my ZIP', async data => {
    const params = new URLSearchParams();
    const zip = tidy(data.get('zip'));
    if (zip && !tidy(data.get('city')) && !tidy(data.get('state'))) params.set('zip', zip);
    else {
      const city = tidy(data.get('city')), state = tidy(data.get('state'));
      if (!city || !state) throw new Error('Enter a ZIP or both a city and state.');
      params.set('city', city);
      params.set('state', state);
    }
    const result = await api('location?' + params);
    choosePlace(result.places, asNumber(data, 'radius'));
  }, btn('Use device location', 'gps'));
}
async function gps(button) {
  if (!navigator.geolocation) throw new Error('Device location is unavailable in this browser.');
  const form = button.closest('form');
  if (!form.elements.radius.reportValidity()) return;
  button.disabled = true;
  try {
    const position = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve,
      () => reject(new Error('Device location was unavailable. Enter your ZIP or city and state.')),
      { timeout: 10000, maximumAge: 0 }));
    const { latitude, longitude } = position.coords;
    const result = await api('location?' + new URLSearchParams({ lat: latitude, lon: longitude }));
    if (modal.open && modal.contains(form)) choosePlace(result.places, Number(form.elements.radius.value), true);
  } finally { button.disabled = false; }
}
function optimizer() {
  const fee = value => value === null ? '' : (value / 100).toFixed(2);
  const money = 'type="number" min="0" max="1000" step=".01"';
  const memberships = (integrationData ?? []).filter(row => row.id !== 'instacart');
  editor('Basket trip settings', '<div class="form-grid">' + select('Maximum orders or stops', 'stops', [1, 2, 3], state.maxStops)
    + field('Cost per extra stop, USD', 'cost', fee(state.stopCost), money)
    + field('Driving cost per mile, USD', 'mile', fee(state.mileCents), money)
    + field('Pickup fee when unknown, USD', 'pickup', fee(state.pickupFeeCents), money)
    + field('Delivery fee when unknown, USD', 'delivery', fee(state.deliveryFeeCents), money) + '</div>'
    + '<p class="muted micro">Leave unknown fees blank to keep the full total unavailable. Driving uses separate round trips.</p>'
    + check('Consider extra packages for verified promotions', 'bulk', state.bulk)
    + check('Consider buying a membership when the fee is known', 'join', state.joinMemberships)
    + (memberships.length ? '<details><summary>My active memberships</summary>'
      + memberships.map(retailer => check(retailer.name, 'member:' + retailer.id, state.memberships.includes(retailer.id))).join('') + '</details>' : ''),
  'Save trip settings', data => {
    state.maxStops = asNumber(data, 'stops');
    state.stopCost = centsFromField(data.get('cost')) ?? 0;
    state.mileCents = centsFromField(data.get('mile')) ?? 0;
    state.pickupFeeCents = centsFromField(data.get('pickup'));
    state.deliveryFeeCents = centsFromField(data.get('delivery'));
    state.bulk = data.has('bulk');
    state.joinMemberships = data.has('join');
    if (memberships.length) state.memberships = memberships.filter(retailer => data.has('member:' + retailer.id)).map(retailer => retailer.id);
    modal.close();
    save({ priced: false });
  });
}
async function discover() {
  if (!state.location) return editLocation();
  const scope = state.location;
  market.discovering = true;
  render();
  try {
    const result = await api('stores?' + new URLSearchParams({ zip: scope.zip, radius: state.radius }));
    if (state.location === scope) market.discovery = result;
  } finally {
    if (state.location === scope) market.discovering = false;
    render();
  }
}
async function price() {
  if (!state.location) return editLocation();
  const items = unchecked();
  if (!items.length || market.pricing) return;
  invalidatePrices();
  const epoch = marketEpoch;
  market.pricing = true;
  render();
  try {
    const result = await api('prices', { zip: state.location.zip, radius: state.radius, items, preferredStores: state.preferred.slice(0, 100) });
    if (marketEpoch === epoch) {
      const accepted = result.offers.filter(offer => {
        const item = items.find(row => row.id === offer.lineId);
        return item?.upc && gtinKey(item.upc) === (gtinKey(offer.gtin) ?? gtinKey(offer.upc));
      });
      for (const offer of accepted) market.approved.add(view.offerKey(offer));
      market.prices = { ...result, time: Date.now() };
    }
  } finally {
    if (marketEpoch === epoch) market.pricing = false;
    render();
  }
}
async function handoff() {
  const items = unchecked();
  if (!items.length) return;
  const payload = JSON.stringify(items);
  if (payload === market.instacartPayload && market.instacart) return report('Your shopping link is ready.');
  editor('Send shopping list to Instacart', '<p>Send the ' + items.length
    + ' unchecked items to Instacart. You can choose a retailer and view prices there.</p>', 'Create Instacart link', async () => {
    const result = await api('instacart', { items });
    if (JSON.stringify(unchecked()) !== payload) throw new Error('The grocery list changed. Try again.');
    market.instacart = result.link;
    market.instacartPayload = payload;
    modal.close();
    render();
    report('Your Instacart link is ready.');
  });
}

function savedLists() {
  dialog('Saved grocery lists', state.saved.length ? '<ul class="row-list">' + state.saved.map(copy => '<li class="list-row"><div class="detail"><strong>'
    + html(copy.name) + '</strong><br><span class="micro muted">' + copy.items.length + ' items</span></div>'
    + btn('Open', 'saved-open', 'small soft', attr('id', copy.id)) + '</li>').join('') + '</ul>'
    : '<p class="muted">Save a copy of a grocery list to find it here.</p>');
}
function openSaved(copy) {
  dialog(copy.name, '<ul class="row-list">' + copy.items.map(item => '<li class="list-row"><span class="detail">'
    + html(item.name) + '</span><span>' + view.itemDescription(item) + '</span></li>').join('') + '</ul><div class="actions results">'
    + btn('Share', 'saved-share', 'small', attr('id', copy.id))
    + btn('Add as manual items', 'saved-add', 'small soft', attr('id', copy.id))
    + btn('Delete saved list', 'saved-delete', 'small quiet danger', attr('id', copy.id)) + '</div>');
}
function saveList() {
  editor('Save grocery list', field('List name', 'name', view.weekLabel(weekKey), 'required maxlength="100"'), 'Save copy', data => {
    const name = tidy(data.get('name'));
    if (!name) throw new Error('Enter a name for the saved list.');
    state.saved.unshift({ id: id(), name, items: structuredClone(currentList()), checked: { ...currentWeek().checked } });
    modal.close();
    save({ priced: false });
    report('Grocery list saved.');
  });
}
async function shareList(copy) {
  const text = [copy.name, ...copy.items.map(item => (copy.checked[item.id] ? '☑ ' : '☐ ')
    + item.name + ' · ' + item.qty + ' ' + item.unit + (item.brand ? ' · ' + item.brand : '') + (item.size ? ' · ' + item.size : ''))].join('\n');
  if (navigator.share) {
    try { await navigator.share({ title: copy.name, text }); return; }
    catch (error) { if (error.name === 'AbortError') return; }
  }
  if (navigator.clipboard) {
    try { await navigator.clipboard.writeText(text); report('Grocery list copied.'); return; }
    catch { /* Allow manual copy. */ }
  }
  dialog('Copy grocery list', textBox('Grocery list', 'share', text, 'readonly rows="10"'));
}

function toggle(array, value) {
  const index = array.indexOf(value);
  if (index >= 0) array.splice(index, 1);
  else array.push(value);
}
function weekChange(value) {
  weekKey = value;
  invalidatePrices();
  render();
}
function popSaved(id) {
  return state.saved.find(copy => copy.id === id);
}
async function loadIntegrations() {
  integrationsError = '';
  try { integrationData = (await api('integrations')).retailers; }
  catch (error) { integrationsError = error.message; }
  if (route() === 'integrations') render();
}
function editBudget(data) {
  const period = data.period;
  if (!['week', 'month'].includes(period)) return;
  const entry = ledger(state.receipts, state.budgets, receiptDay)[period];
  editor(period === 'week' ? 'Weekly budget' : 'Monthly budget',
    field('Budget in USD', 'limit', entry.limit === null ? '' : (entry.limit / 100).toFixed(2), 'inputmode="decimal"')
    + '<p class="muted micro">Leave the amount blank to remove this period’s budget.</p>', 'Save budget', fields => {
    const amount = centsFromField(fields.get('limit'));
    if (amount === null) delete state.budgets[period][entry.periodKey];
    else state.budgets[period][entry.periodKey] = amount;
    modal.close();
    save({ priced: false });
  });
}
function editReceipt(receipt) {
  editor(receipt ? 'Edit receipt' : 'Enter receipt', '<div class="form-grid">'
    + field('Purchase date', 'date', receipt?.date ?? (receiptDay <= dateKey(new Date()) ? receiptDay : dateKey(new Date())),
      'type="date" required max="' + dateKey(new Date()) + '"')
    + field('Retailer or store', 'store', receipt?.store ?? '', 'required maxlength="100"')
    + field('Actual amount paid, USD', 'total', receipt ? (receipt.total / 100).toFixed(2) : '', 'required inputmode="decimal"') + '</div>'
    + textBox('Purchased items', 'items', ingredientText(receipt?.items ?? []), 'rows="6" maxlength="24000"')
    + '<p class="muted micro">Optional. Enter one line per item in quantity | unit | name | category format. Categories include '
    + html(categories.join(', ')) + '.</p>' + (!receipt ? check('Add these purchased quantities to the pantry', 'pantry', false) : ''),
  'Save receipt', fields => {
    const date = fields.get('date'), store = tidy(fields.get('store')), total = centsFromField(fields.get('total'));
    if (!validDate(date) || date > dateKey(new Date()) || !store || total === null) throw new Error('Enter a valid date, retailer, and amount paid.');
    const items = parseIngredients(fields.get('items'));
    const record = { id: receipt?.id ?? id(), date, store, total, items };
    if (receipt) state.receipts[state.receipts.indexOf(receipt)] = record;
    else state.receipts.push(record);
    const stockPantry = !receipt && fields.has('pantry') && items.length > 0;
    if (stockPantry) {
      state.pantry.push(...items.map(item => ({ ...item, id: id(), receiptId: record.id })));
    }
    receiptDay = date;
    modal.close();
    save({ priced: stockPantry });
  }, receipt ? btn('Delete receipt', 'receipt-remove', 'quiet danger', attr('id', receipt.id)) : '');
}
const handlers = {
  close: () => modal.close(), account: openAccount, signin: () => credentials(), register: () => credentials(true), signout,
  sync: flushAccount, 'refresh-integrations': loadIntegrations, 'edit-budget': editBudget,
  'receipt-add': () => editReceipt(), 'receipt-edit': data => editReceipt(state.receipts.find(row => row.id === data.id)),
  'receipt-remove': data => confirmAction('Delete receipt', 'Delete this receipt from spending and purchase history? Pantry stock remains recorded separately.',
    'Delete receipt', () => { state.receipts = state.receipts.filter(row => row.id !== data.id); save({ priced: false }); }),
  'import-guest': () => confirmAction('Import your local household', 'Copy the browser’s existing household into this new account?', 'Import household', () => {
    if (account.version !== 0) throw new Error('The account already has saved household data.');
    replaceState(guestState(), account.defaults);
    save();
  }),
  'install-market': async () => {
    if (!installEvent) return dialog('Install Marisela’s Market', '<p>Open your browser’s menu and look for Install app or Add to Home Screen. On an iPhone, use Safari’s Share menu.</p>');
    const event = installEvent;
    installEvent = null;
    await event.prompt();
  },
  location: editLocation, gps: (_, button) => gps(button), household, optimizer, menu: menuEntry,
  previous: () => weekChange(addDays(weekKey, -7)), current: () => weekChange(monday()),
  next: () => weekChange(addDays(weekKey, 7)), duplicate,
  'example-menu': data => { modal.querySelector('textarea[name=menu]').value = data.menu; },
  'meal-add': data => chooseMeal(Number(data.day), data.slot),
  'meal-edit': data => editMeal(currentWeek().meals.find(meal => meal.id === data.id)),
  'meal-remove': data => confirmAction('Remove meal', 'Remove this meal from the weekly plan?', 'Remove meal', () => {
    const week = currentWeek();
    week.meals = week.meals.filter(meal => meal.id !== data.id);
    for (const meal of week.meals.filter(meal => meal.leftoverFrom === data.id)) meal.leftoverFrom = null;
    save();
  }),
  'recipe-add': () => editRecipe(),
  'recipe-view': data => showRecipe(library().find(recipe => recipe.id === data.id)),
  'recipe-edit': data => editRecipe(state.custom.find(recipe => recipe.id === data.id)),
  'recipe-remove': data => confirmAction('Remove recipe', 'Remove this custom recipe from your recipe collection?', 'Remove recipe', () => {
    state.custom = state.custom.filter(recipe => recipe.id !== data.id);
    state.favorites = state.favorites.filter(favorite => favorite !== data.id);
    save({ priced: false });
  }),
  favorite: data => { toggle(state.favorites, data.id); save({ priced: false }); },
  'stock-remove': data => confirmAction('Remove item', 'Remove this item from your list?', 'Remove item', () => {
    if (data.type === 'grocery') currentWeek().overrides[data.id] = { qty: 0 };
    if (data.type === 'recurring') state.recurring = state.recurring.filter(item => item.id !== data.id);
    if (data.type === 'pantry') state.pantry = state.pantry.filter(item => item.id !== data.id);
    save();
  }),
  'restore-items': () => {
    for (const [key, item] of Object.entries(currentWeek().overrides)) if (!item.qty) delete currentWeek().overrides[key];
    save();
  },
  'save-list': saveList, 'saved-lists': savedLists, 'saved-open': data => openSaved(popSaved(data.id)),
  'saved-share': data => shareList(popSaved(data.id)),
  'saved-add': data => confirmAction('Add saved groceries', 'Add these saved quantities to the current week’s manual purchases?', 'Add items', () => {
    currentWeek().manual.push(...popSaved(data.id).items.map(item => ({ ...item, id: id() })));
    save();
  }),
  'saved-delete': data => confirmAction('Delete saved list', 'Permanently delete this saved grocery list?', 'Delete saved list', () => {
    state.saved = state.saved.filter(copy => copy.id !== data.id);
    save({ priced: false });
  }),
  'share-list': () => shareList({ name: 'Marisela’s Market grocery list', items: currentList(), checked: currentWeek().checked }),
  print: () => window.print(), discover, prices: price, instacart: handoff,
  'store-favorite': data => { toggle(state.preferred, data.id); save(); },
};
for (const type of ['grocery', 'recurring', 'pantry']) {
  handlers[type + '-add'] = () => editStock(type);
  handlers[type + '-edit'] = data => editStock(type, data.id);
}
document.addEventListener('click', async event => {
  const button = event.target.closest('[data-action]');
  if (!button || button.disabled) return;
  try {
    const dataset = button.dataset;
    await handlers[dataset.action]?.(dataset, button);
    if (!modal.open && !button.isConnected) {
      const replacement = [...document.querySelectorAll('[data-action]')].find(item => item.dataset.action === dataset.action
        && (dataset.id === undefined || item.dataset.id === dataset.id));
      replacement?.focus({ preventScroll: true });
    }
  } catch (error) { report(error.message); }
});
document.addEventListener('change', event => {
  const target = event.target;
  if (target.id === 'budget-date') {
    if (validDate(target.value)) { receiptDay = target.value; render(); }
    $('#budget-date')?.focus({ preventScroll: true });
    return;
  }
  if (target.id === 'recipe-filter') recipeFilter = target.value;
  else if (target.id === 'favorite-filter') favoritesOnly = target.checked;
  else if (target.dataset.check === 'grocery') {
    currentWeek().checked[target.dataset.id] = target.checked;
    save();
    [...main.querySelectorAll('[data-check=grocery]')].find(input => input.dataset.id === target.dataset.id)?.focus({ preventScroll: true });
    return;
  } else if (target.dataset.check === 'offer') {
    if (target.checked) {
      const [store, sku, line] = JSON.parse(target.dataset.id);
      for (const key of market.approved) {
        const [otherStore, otherSku, otherLine] = JSON.parse(key);
        if (store === otherStore && sku === otherSku && line !== otherLine) {
          market.approved.delete(key);
          report('That product was moved to this grocery line.');
        }
      }
      market.approved.add(target.dataset.id);
    } else market.approved.delete(target.dataset.id);
  } else return;
  render();
  if (target.id) document.getElementById(target.id)?.focus({ preventScroll: true });
  else [...main.querySelectorAll('[data-check=offer]')].find(input => input.dataset.id === target.dataset.id)?.focus({ preventScroll: true });
});
window.addEventListener('hashchange', () => {
  if (location.hash === '#main') return main.focus();
  render();
  if (['integrations', 'basket'].includes(route()) && accountReady && (!account.privateMode || account.email)) loadIntegrations();
  main.focus();
  window.scrollTo(0, 0);
});
function updateStatus() {
  if (account.privateMode && !account.email) return;
  api('status').then(status => {
    market.status = status;
    if (route() === 'basket') render();
  }).catch(() => {
    market.status = { Retailers: 'Connection status unavailable' };
    if (route() === 'basket') render();
  });
}
render();
api('account').then(info => {
  activateAccount(info);
  updateStatus();
  if (route() === 'integrations' || route() === 'basket') loadIntegrations();
}).catch(() => {
  let locked = true;
  try { locked = localStorage.getItem('mariselas-market.private') !== 'false'; } catch {}
  accountReady = true;
  account.privateMode = locked;
  render();
  report('The market server is offline.');
});
window.addEventListener('online', () => { if (pendingSave) flushAccount(); });
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); installEvent = event; });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/worker.js').catch(() => {});
setInterval(() => {
  const quotes = market.prices;
  if (route() !== 'basket' || !quotes?.offers.length) return;
  const now = Date.now();
  const live = quotes.offers.filter(row => now - Date.parse(row.retrievedAt) <= 15 * 60_000);
  if (live.length === quotes.offers.length) return;
  for (const row of quotes.offers) if (!live.some(offer => offer.lineId === row.lineId)) quotes.coverage[row.lineId] = 'Quote expired';
  quotes.offers = live;
  if (!live.length) quotes.summary = 'The quotes have expired. Refresh live prices to compare baskets.';
  render();
}, 5_000);
