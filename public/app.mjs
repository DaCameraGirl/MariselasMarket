import { days, slots, units, categories, tidy, round, keyText, groceryList, itemKey, planningServings } from './domain.mjs';
import * as restaurantView from './restaurant-view.mjs';
import { interpretMenu } from './recipes.mjs';
import { state, persist, hasStorageIssue, addDays, dateKey, parseDate, monday, library, emptyWeek, getWeek, listFor, replaceState, guestState, hasGuestData } from './state.mjs';
import { gtinKey, buyLine } from './pricing.mjs';
import { extractReceipt } from './receipt.mjs';
import { extractPhoto, scanBarcode } from './media.mjs';
import { importRecipeText, parseIngredientText, menuRequest, suggestMenu } from './meal-tools.mjs';
import { storageAreas, useFirstIngredients, replenishmentSuggestions } from './pantry-tools.mjs';
import { hasOffline, saveOffline, loadOffline, removeOffline } from './offline.mjs';
import * as extraView from './expansion-view.mjs';
import { ledger, validDate, centsFromField } from './household.mjs';
import * as view from './views.mjs';

const { html, btn, attr, options } = view;
const $ = selector => document.querySelector(selector);
const main = $('#main');
const modal = $('#modal');
const announcement = $('#notice');
const routes = new Set(['home', 'planner', 'recipes', 'grocery', 'pantry', 'basket', 'budget', 'integrations', 'savings', 'safety', 'warehouse', 'cook-order']);
const dining = { status:null, offers:null, result:null, cook:null, busy:false, error:'' };
const kroger = { status:null, stores:[], storeId:'', products:[], term:'', error:'', pricing:false };
let promotionData = null, promotionsError = '', watched = null, recallData = null, recallError = '', recallQuery = '', labels = [];
let menuDraftQuote = null;
let family = [], syncingChecklist = false, refreshingAccount = false;
let theme = 'system';
try { theme = localStorage.getItem('mariselas-market.theme') || 'system'; } catch {}
document.documentElement.dataset.theme = theme;
const guestAccessKey = 'mariselas-market.guest-access';
let account = { email: null, guestAccess: false, privateMode: true, version: 0 };
let guestDefaults;
let accountReady = false;
let pendingSave = null;
let syncing = null;
let syncError = '';
let integrationData = null;
let integrationsError = '';
let receiptDay = dateKey(new Date());
let weekKey = monday();
let monthKey = dateKey(new Date()).slice(0,7)+'-01';
let recipeFilter = '';
let favoritesOnly = false;
const recommendationCache = new Map();
let timer;
let marketEpoch = 0;
let market = {
  prices: null, approved: new Set(), status: { Walmart: 'Checking configuration', "Sam’s Club": 'Club-specific pricing connection unavailable', Instacart: 'Checking configuration' },
  discovery: null, pricing: false, discovering: false, instacart: null, instacartPayload: null,
};
const route = () => routes.has(location.hash.slice(1)) ? location.hash.slice(1) : 'home';
const id = () => globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
const currentWeek = () => getWeek(weekKey);
const mealServings = () => planningServings(state.household.size,family);
const currentList = () => listFor(currentWeek(),mealServings());
const unchecked = () => currentList().filter(item => !currentWeek().checked[item.id]);
const asNumber = (data, field) => Number(data.get(field));
const checked = (condition) => condition ? ' checked' : '';
const canExplore = () => accountReady && (account.guestAccess || Boolean(account.email));
const householdEditors = ['owner','admin','adult','editor'];
const restrictedMembers = ['restricted','shopper','viewer'];
const roleName = role => ({owner:'Household owner',admin:'Administrator',adult:'Adult member',restricted:'Restricted member',
  editor:'Administrator',shopper:'Restricted member',viewer:'Read-only member'})[role] ?? role;

function report(message) {
  clearTimeout(timer);
  announcement.textContent = message;
  timer = setTimeout(() => { announcement.textContent = ''; }, 5000);
}
function render() {
  const destination = route();
  const week = currentWeek();
  const list = listFor(week,mealServings());
  const content = {
    home: () => view.home(weekKey, week, list,mealServings()),
    planner: () => view.planner(weekKey, week, account,mealServings(),family),
    recipes: () => view.recipePage(recipeFilter, favoritesOnly,mealServings(),family),
    grocery: () => view.grocery(weekKey, week, list, account),
    pantry: () => view.pantry(extraView.pantryDetails()),
    basket: () => view.basket(list, { ...market, checked: week.checked, targetBudget: week.targetBudget }) + krogerPanel(),
    budget: () => view.budget(state.receipts, ledger(state.receipts, state.budgets, receiptDay), receiptDay),
    savings: () => extraView.savings(promotionData, promotionsError, watched, market.availability),
    safety: () => extraView.safety(recallData, recallError, recallQuery, labels),
    warehouse: () => extraView.warehouse(warehouseOffers(), state.bulkSettings, market.availability), 'cook-order':cookView,
    integrations: () => view.integrations(integrationData, integrationsError),
  };
  $('#account-button').textContent = account.email ? 'My account' : 'Account';
  if (!canExplore()) {
    main.innerHTML = '<section class="panel"><h1>Marisela’s Market</h1><p class="muted">'
      + (accountReady ? 'Sign in with an invited household account to open the private market.' : 'Opening your market…') + '</p>'
      + (accountReady ? '<div class="actions results">' + btn('Sign in', 'signin', 'primary') + btn('Create account', 'register')
        + (hasOffline() ? btn('Open offline copy', 'offline-open') : '') + '</div>' : '') + '</section>';
    return;
  }
  main.innerHTML = (syncError ? '<div class="info warn" role="status">' + html(syncError)
    + ' ' + btn('Retry save', 'sync', 'small quiet') + '</div>' : '') + (hasStorageIssue() ? '<p class="info warn">Browser storage is unavailable. Changes may be lost when this page closes.</p>' : '')
    + (account.email && restrictedMembers.includes(account.role) ? '<p class="info micro">Household access: ' + html(roleName(account.role)) + '</p>' : '')
    + content[destination]() + (['recipes','grocery','pantry'].includes(destination) ? '<div id="contextual-market"></div>' : '');
  if (['recipes','grocery','pantry'].includes(destination)) void showContextualProducts(destination);
  $('#header-location').textContent = state.location?.zip ?? 'Set location';
  $('#header-location').setAttribute('aria-label', state.location ? 'Change shopping location ' + state.location.zip : 'Set shopping location');
  for (const nav of document.querySelectorAll('[data-nav]')) {
    if (nav.dataset.nav === destination) nav.setAttribute('aria-current', 'page');
    else nav.removeAttribute('aria-current');
  }
  document.title = (destination === 'home' ? '' : {
    planner: 'Meal planner', recipes: 'Recipes', grocery: 'Grocery list', pantry: 'Pantry', basket: 'BasketScout', budget: 'Budget', integrations: 'Retailer integrations',
    savings: 'Savings', safety: 'Food safety', warehouse: 'Warehouse clubs', 'cook-order':'Cook or Order',
  }[destination] + ' | ') + 'Marisela’s Market';
}
async function showContextualProducts(destination) {
  const category = {recipes:'Kitchen',grocery:'Groceries',pantry:'Cleaning'}[destination];
  const target = $('#contextual-market');
  if (!category || !target) return;
  let cached = recommendationCache.get(category);
  if (!cached || Date.now() - cached.time > 60 * 60_000) {
    try {
      const response = await fetch('/api/marketplace/recommendations?category=' + encodeURIComponent(category));
      if (!response.ok) return;
      cached = {time:Date.now(), products:(await response.json()).products};
      recommendationCache.set(category, cached);
    } catch { return; }
  }
  if (route() !== destination || !target.isConnected || !Array.isArray(cached.products) || !cached.products.length) return;
  target.innerHTML = '<section class="contextual-market" aria-label="Relevant marketplace products">'
    + '<div class="section-head"><div><h2>From the Marketplace</h2><p>Relevant ' + html(category.toLowerCase())
    + ' products from authorized partners.</p></div><a href="/marketplace?department=' + encodeURIComponent(category) + '">Browse ' + html(category) + '</a></div>'
    + '<div class="recipe-grid results">' + cached.products.map(row => '<article class="recipe-card"><span class="eyebrow">Affiliate product</span>'
      + '<h3>' + html(row.name) + '</h3><p>' + html(row.merchant) + '</p>'
      + '<p class="micro">We may earn a commission if you buy through this link.</p><a class="btn" href="/product/'
      + encodeURIComponent(row.slug) + '">View product</a></article>').join('') + '</div></section>';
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
  } else if (canExplore()) persist();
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
  account = { ...info, guestAccess: info.guestAccess ?? !info.privateMode };
  accountReady = true;
  try { localStorage.setItem(guestAccessKey, String(account.guestAccess)); } catch {}
  if (!account.email) guestDefaults = info.defaults;
  if (account.email) replaceState(info.household, info.defaults);
  else replaceState(guestState(guestDefaults), guestDefaults);
  pendingSave = null;
  syncError = '';
  market.discovery = null;
  integrationData = null;
  promotionData = null;
  labels = [];
  watched = null;
  Object.assign(dining,{status:null,offers:null,result:null,cook:null,error:''});
  Object.assign(kroger,{status:null,stores:[],storeId:'',products:[],term:'',error:'',pricing:false});
  restoreKrogerStore();
  family = [];
  if(account.email){
    const email=account.email;
    void api('family/members').then(result=>{if(account.email===email){family=result.members;render();}}).catch(()=>{});
  }
  invalidatePrices();
  render();
}
function activateGuest() {
  activateAccount({ email: null, guestAccess: account.guestAccess, privateMode: account.privateMode, defaults: guestDefaults });
  updateStatus();
  loadDestination();
}
function credentials(register = false) {
  if (!accountReady || account.email) return;
  const title = register ? 'Create household account' : 'Sign in';
  const canCopy = register && hasGuestData();
  editor(title, field('Email', 'email', '', 'type="email" required maxlength="254" autocomplete="email"')
    + field('Password', 'password', '', 'type="password" required minlength="12" maxlength="128" autocomplete="'
      + (register ? 'new-password' : 'current-password') + '"')
    + (register ? field('One-time invitation', 'invite', '', 'required maxlength="43" autocomplete="off"') : '')
    + (canCopy ? check('Copy my guest plans and preferences to my new household', 'copy-guest', true)
      + '<p class="muted micro">A family invitation joins an existing household. Your guest plans stay on this device.</p>' : '')
    + check('Keep me signed in', 'remember', false)
    + '<p class="muted micro">Choose this on a trusted device to stay signed in for up to 30 days.</p>',
  title, async data => {
    const credentials = { email: data.get('email'), password: data.get('password'), remember: data.has('remember') };
    if (register) credentials.invite = data.get('invite');
    const draft = canCopy && data.has('copy-guest') ? guestState(guestDefaults) : null;
    const info = await api('account/' + (register ? 'register' : 'login'), credentials);
    modal.close();
    activateAccount(info);
    updateStatus();
    loadDestination();
    if (draft && info.role === 'owner' && info.version === 0) {
      replaceState(draft, info.defaults);
      save();
      await flushAccount();
    } else if (draft && info.role !== 'owner') report('Your guest plans are still on this device. Sign out to use them.');
    else if (!info.household && info.role === 'owner' && hasGuestData()) report('You can import your guest plans from My account.');
  });
}
function openAccount() {
  if (!accountReady) return;
  if (!account.email) {
    dialog(account.guestAccess ? 'Guest mode' : 'Your household account',
      (account.guestAccess ? '<p>Your guest plans and preferences are saved on this device.</p>' : '')
      + '<p class="muted">Use an invited household account to sync across devices and share with your family.</p><div class="actions results">'
      + btn('Sign in', 'signin', 'primary') + btn('Create account', 'register')
      + (account.guestAccess ? btn('Export local household','export-account','small') : '') + '</div>');
    return;
  }
  dialog('My account', '<p>' + html(account.email) + '</p><div class="actions results">'
    + btn('Household profile', 'household', 'small') + btn('Sign out', 'signout', 'small')
    + btn('Family sharing', 'family', 'small') + btn('Export my data', 'export-account', 'small')
    + (account.publisher ? '<a class="btn small" href="/owner/revenue">Publisher revenue</a>' : '')
    + btn('Save offline copy', 'offline-save', 'small') + btn('Delete my account', 'delete-account', 'small danger')
    + (account.role === 'owner' && !account.household && hasGuestData() && account.version === 0 && !pendingSave && !syncing
      ? btn('Import local household', 'import-guest', 'small') : '') + '</div>');
}
async function signout() {
  await flushAccount();
  if (pendingSave) throw new Error('Resolve the unsaved household changes before signing out.');
  await api('account/logout', {});
  modal.close();
  activateGuest();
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
const photoInputs = kind => {
  const subject = { receipt:'receipt', barcode:'product barcode', recipe:'recipe' }[kind] ?? 'image';
  return '<fieldset class="capture-tray"><legend>Add a ' + html(subject) + ' image</legend><div class="photo-actions">'
    + '<label class="capture-choice"><input type="file" accept="image/*" capture="environment" data-image="' + kind + '">'
    + '<span class="capture-mark camera" aria-hidden="true"></span><span><strong>Take a photo</strong><small>Use the rear camera</small></span></label>'
    + '<label class="capture-choice"><input type="file" accept="image/*" data-image="' + kind + '">'
    + '<span class="capture-mark library" aria-hidden="true"></span><span><strong>Choose a photo</strong><small>Use one already on this device</small></span></label></div>'
    + '<p class="capture-note">The image is read on this device and is not added to your household account. You can type the details instead.</p></fieldset>';
};
const stockFields = item => '<div class="form-grid">' + field('Item name', 'name', item.name, 'required maxlength="100"')
  + select('Category', 'category', categories, item.category ?? 'Other')
  + field('Quantity', 'qty', item.qty ?? 1, 'type="number" min=".001" max="100000" step="any" required')
  + select('Unit', 'unit', units, item.unit ?? 'each')
  + field('Preferred brand', 'brand', item.brand, 'maxlength="80"')
  + field('Preferred package size', 'size', item.size, 'maxlength="50" placeholder="e.g. 16 oz"')
  + field('Exact UPC or GTIN', 'upc', item.upc, 'maxlength="20" inputmode="numeric"')
  + check('Allow other brands', 'generic', item.generic !== false) + '</div>'
  + '<label>Product matching<select name="matchMode" aria-label="Product matching"><option value="review-equivalents">Review equivalent products</option>'
  + '<option value="exact-name"' + (item.matchMode==='exact-name'?' selected':'') + '>Exact product name</option></select></label>';
function readStock(data) {
  if (!tidy(data.get('name'))) throw new Error('Enter an item name.');
  const upc = tidy(data.get('upc'));
  if (upc && !gtinKey(upc)) throw new Error('Enter a valid UPC or GTIN including its check digit.');
  return { name: tidy(data.get('name')), qty: asNumber(data, 'qty'), unit: data.get('unit'),
    category: data.get('category'), brand: tidy(data.get('brand')), size: tidy(data.get('size')), generic: data.has('generic'), upc,
    matchMode: data.get('matchMode') === 'exact-name' ? 'exact-name' : 'review-equivalents' };
}
function editStock(type, itemId, draft = null) {
  const week = currentWeek();
  const list = type === 'pantry' ? state.pantry : type === 'recurring' ? state.recurring : week.manual;
  const item = itemId ? (type === 'grocery' ? currentList() : list).find(item => item.id === itemId) : null;
  if (itemId && !item) return;
  const label = type === 'pantry' ? 'pantry item' : type === 'recurring' ? 'recurring item' : 'grocery item';
  const details = type === 'pantry' ? '<div class="form-grid">' + select('Storage area', 'storage', storageAreas, item?.storage ?? 'Pantry')
    + field('Package label date', 'expiration', item?.expiration ?? '', 'type="date"')
    + field('Low stock threshold', 'lowStock', item?.lowStock ?? '', 'type="number" min="0" step="any"')
    + field('Quantity to add when low', 'reorderQty', item?.reorderQty ?? '', 'type="number" min=".001" max="100000" step="any"')
    + field('Lot or batch number', 'lot', item?.lot ?? '', 'maxlength="60"') + '</div>' : '';
  editor((item ? 'Edit ' : 'Add ') + label, stockFields(item ?? draft ?? { unit: type === 'pantry' ? 'each' : 'pack' }) + details
    + '<details><summary>Scan a product barcode</summary>' + photoInputs('barcode') + '</details>', item ? 'Save item' : 'Add item', data => {
    const updated = readStock(data);
    if (!item && draft?.source) updated.source = structuredClone(draft.source);
    if (type === 'pantry') Object.assign(updated, { storage: data.get('storage'), expiration: data.get('expiration') || null,
      lowStock: data.get('lowStock') === '' ? null : Number(data.get('lowStock')),
      reorderQty: data.get('reorderQty') === '' ? null : Number(data.get('reorderQty')), lot: tidy(data.get('lot')) });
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
    minutes: data.get('minutes') ? asNumber(data,'minutes') : null, complexity: data.get('complexity') || 'Simple',
    ingredients: parseIngredients(data.get('ingredients')), allergens: data.get('allergens').split(',').map(tidy).filter(Boolean),
    dietary: [...(data.has('vegetarian') || data.has('vegan') ? ['vegetarian'] : []), ...(data.has('vegan') ? ['vegan'] : [])] };
}
function recipeFields(recipe, showSlot = true) {
  return '<div class="form-grid">' + field('Name', 'name', recipe.name, 'required maxlength="100"')
    + (showSlot ? select('Meal type', 'slot', slots, recipe.slot) : '')
    + field('Base recipe servings', 'base', recipe.baseServings || 4, 'required type="number" min="1" max="100"')
    + field('Total time in minutes', 'minutes', recipe.minutes ?? '', 'type="number" min="1" max="1440"')
    + select('Prep complexity', 'complexity', ['Simple','Intermediate','Project'], recipe.complexity ?? 'Simple')
    + field('Allergens, separated by commas', 'allergens', recipe.allergens?.join(', '), 'maxlength="200"')
    + check('Vegetarian', 'vegetarian', recipe.dietary?.includes('vegetarian')) + check('Vegan', 'vegan', recipe.dietary?.includes('vegan')) + '</div>'
    + ingredientsInput(recipe.ingredients ?? []) + textBox('Preparation instructions', 'instructions', recipe.instructions, 'rows="3" maxlength="3500"');
}
function mealFrom(recipe, day, slot, name, leftover = false) {
  return { id: id(), day, slot, name: recipe?.name ?? name, recipeId: recipe?.id ?? null,
    servings: null, baseServings: recipe?.baseServings ?? mealServings(),
    ingredients: structuredClone(recipe?.ingredients ?? []), instructions: recipe?.instructions ?? '',
    minutes: recipe?.minutes ?? null, complexity: recipe?.complexity ?? 'Simple',
    allergens: recipe?.allergens ?? [], dietary: recipe?.dietary ?? [],
    leftover, review: !leftover && !recipe };
}
function editMeal(meal) {
  const remains = currentWeek().meals.filter(candidate => candidate.id !== meal.id
    && !candidate.leftover && candidate.day <= meal.day);
  const sources = remains.map(candidate => '<option value="' + html(candidate.id) + '"' + (candidate.id === meal.leftoverFrom ? ' selected' : '')
    + '>' + html(days[candidate.day] + ' · ' + candidate.name) + '</option>').join('');
  const existing = currentWeek().meals.some(candidate => candidate.id === meal.id);
  const warnings = view.conflicts(meal,family);
  editor(existing ? 'Edit meal' : 'Add meal',
    (warnings.length ? '<p class="info warn">Check ' + html(warnings.join(', ')) + ' and review ingredient labels.</p>' : '')
    + '<div class="form-grid">' + select('Day', 'day', days, days[meal.day])
    + field('Servings for this meal', 'servings', meal.servings ?? '', 'type="number" min=".25" max="100" step=".25" placeholder="Household portion plan"') + '</div>'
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
function editRecipe(recipe = null, draft = null) {
  editor(recipe ? 'Edit custom recipe' : 'Create recipe', (draft?.unresolved?.length ? '<p class="info warn">Review these entries and add them manually: '
      + html(draft.unresolved.join('; ')) + '</p>' : '') + recipeFields(recipe ?? draft ?? { slot: 'Dinner' }), 'Save recipe', data => {
    const updated = recipeData(data);
    if (!updated.ingredients.length) throw new Error('Enter at least one ingredient.');
    if (recipe) Object.assign(recipe, updated);
    else state.custom.push({ ...updated, id: id(), ...(draft?.sourceUrl ? { sourceUrl: draft.sourceUrl } : {}) });
    modal.close();
    save({ priced: false });
    report('Recipe saved.');
  }, recipe ? btn('Remove recipe', 'recipe-remove', 'quiet danger', attr('id', recipe.id)) : '');
}
function showRecipe(recipe) {
  const risk = view.conflicts(recipe,family);
  editor(recipe.name, (risk.length ? '<p class="info warn">Review ' + html(risk.join(', ')) + ' and check ingredient labels.</p>' : '')
    + '<ul class="row-list">' + recipe.ingredients.map(item => '<li class="list-row"><span class="detail">' + html(item.name)
      + '</span><span>' + html(round(item.qty * mealServings() / recipe.baseServings)) + ' ' + html(item.unit) + '</span></li>').join('')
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
  Object.assign(dining,{offers:null,result:null,cook:null,error:''});
  Object.assign(kroger,{stores:[],storeId:'',products:[],term:'',error:''});
  promotionData = null;
  watched = null;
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
  editor('Basket trip settings', '<div class="form-grid">' + select('Maximum orders or stops', 'stops', [1, 2, 3, 4, 5], state.maxStops)
    + field('Cost per extra stop, USD', 'cost', fee(state.stopCost), money)
    + field('Minimum savings per extra stop, USD', 'minimum', fee(state.minimumSavings), money)
    + field('Average driving speed, mph', 'speed', state.averageMph, 'required type="number" min="5" max="85"')
    + field('Minutes per pickup stop', 'minutes', state.stopMinutes, 'required type="number" min="0" max="120"')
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
    state.minimumSavings = centsFromField(data.get('minimum')) ?? 0;
    state.averageMph = asNumber(data, 'speed');
    state.stopMinutes = asNumber(data, 'minutes');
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
function addPriceNote() {
  const items = currentList();
  if (!items.length) return report('Add a grocery item before recording a store price.');
  editor('Record a store price', '<p class="muted micro">Enter a price you observed. This will not become a verified live retailer quote.</p>'
    + '<label>Grocery item<select name="line" required><option value="" selected disabled>Choose an item</option>'
    + items.map(item => '<option value="' + html(item.id) + '">' + html(item.name + ' · ' + item.qty + ' ' + item.unit)
      + '</option>').join('') + '</select></label>'
    + '<div class="form-grid"><label>Retailer<select name="retailer" required>'
    + [['walmart','Walmart'],['winn-dixie','Winn-Dixie'],['publix','Publix'],['kroger','Kroger']]
      .map(([value,label]) => '<option value="' + value + '">' + label + '</option>').join('') + '</select></label>'
    + field('Store name or number', 'store', '', 'required maxlength="100"')
    + field('Exact product name', 'product', '', 'required maxlength="120"')
    + field('Package size (for example, 1 gal)', 'size', '', 'required maxlength="60"')
    + field('Price in USD', 'price', '', 'required type="number" min="0.01" max="10000" step="0.01" inputmode="decimal"')
    + field('Service ZIP', 'zip', state.location?.zip ?? '', 'required pattern="[0-9]{5}" inputmode="numeric" maxlength="5"')
    + '<label>Price type<select name="method"><option>Shelf</option><option>Online</option><option>Pickup</option><option>Delivery</option></select></label></div>',
  'Save observed price', data => {
    const item = items.find(row => row.id === data.get('line'));
    const retailer = data.get('retailer');
    const store = tidy(data.get('store'));
    const productName = tidy(data.get('product'));
    const size = tidy(data.get('size'));
    const zip = String(data.get('zip') ?? '').trim();
    const method = data.get('method');
    const priceCents = centsFromField(data.get('price'));
    if (!item || !['walmart','winn-dixie','publix','kroger'].includes(retailer) || !store || !productName || !size
      || !/^\d{5}$/.test(zip) || !['Shelf','Online','Pickup','Delivery'].includes(method)
      || !priceCents || priceCents > 1_000_000) throw new Error('Complete the product, store, ZIP and positive price.');
    if ((state.priceNotes ?? []).length >= 2000) throw new Error('Price history is full. Remove older entries first.');
    state.priceNotes ??= [];
    state.priceNotes.unshift({ id: id(), lineId: item.id, itemName: item.name, productName, size,
      retailer, store, zip, method, priceCents, observedAt: new Date().toISOString(), sourceUrl: '' });
    modal.close();
    save({ priced: false });
    report('Store price recorded.');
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
async function price(override, context) {
  if (!state.location) return editLocation();
  const items = override ?? unchecked();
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
      market.prices = { ...result, time: Date.now(), search: override ?? null, context };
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

function shareApp() {
  dialog('Share Marisela’s Market', '<p>This link opens the app without sharing your plans or household data.</p>'
    + field('App link', 'app-link', new URL('/', location.href).href, 'readonly')
    + '<div class="actions results">' + btn('Copy app link', 'copy-app-link', 'primary') + '</div>');
}

async function copyAppLink() {
  const link = modal.querySelector('[name=app-link]');
  try {
    await navigator.clipboard.writeText(link.value);
    report('App link copied.');
  } catch {
    link.focus();
    link.select();
    report('The app link is selected and ready to copy.');
  }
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
  if (!['week', 'month', 'year'].includes(period)) return;
  const entry = ledger(state.receipts, state.budgets, receiptDay)[period];
  editor(({ week:'Weekly budget', month:'Monthly budget', year:'Annual budget' })[period],
    field('Budget in USD', 'limit', entry.limit === null ? '' : (entry.limit / 100).toFixed(2), 'inputmode="decimal"')
    + '<p class="muted micro">Leave the amount blank to remove this period’s budget.</p>', 'Save budget', fields => {
    const amount = centsFromField(fields.get('limit'));
    if (amount === null) delete state.budgets[period][entry.periodKey];
    else state.budgets[period][entry.periodKey] = amount;
    modal.close();
    save({ priced: false });
  });
}
function editReceipt(receipt, imported) {
  const draft=receipt ?? imported ?? {};
  const restaurant=draft.type==='restaurant';
  const title=restaurant?(receipt?'Edit restaurant receipt':'Record restaurant order'):(receipt?'Edit receipt':'Enter receipt');
  const money=value=>value==null?'':(value/100).toFixed(2);
  editor(title, (imported&&!restaurant?'<p class="info warn">Review the amounts, quantities and any discounts from the image before saving.</p>':'')
    + '<div class="form-grid">' + field('Purchase date', 'date', draft.date ?? (receiptDay <= dateKey(new Date()) ? receiptDay : dateKey(new Date())),
      'type="date" required max="' + dateKey(new Date()) + '"')
    + field('Retailer or store', 'store', draft.store, 'required maxlength="100"')
    + field('Actual amount paid, USD', 'total', money(draft.total), 'required inputmode="decimal"')
    + field('Tax from receipt, USD','tax',money(draft.tax),'inputmode="decimal"')
    + field('Discounts recorded on receipt, USD','discounts',money(draft.discounts),'inputmode="decimal"')
    + field('Expected checkout, USD','expected',money(draft.expected),'inputmode="decimal"')
    + select('Spending type','type',['groceries','restaurant'],draft.type??'groceries')
    + select('Restaurant fulfillment','method',['Pickup','Delivery','Dine in'],draft.method??'Pickup') + '</div>'
    + textBox('Purchased items', 'items', receiptItemsText(draft.items ?? []), 'rows="6" maxlength="24000"')
    + '<p class="muted micro">One item per line: quantity | unit | name | category | paid amount | UPC | lot | brand. Only the first four fields are required. Categories include '
    + html(categories.join(', ')) + '.</p>' + (!receipt ? check('Add these purchased quantities to the pantry', 'pantry', false) : ''),
  'Save receipt', fields => {
    const date = fields.get('date'), store = tidy(fields.get('store')), total = centsFromField(fields.get('total'));
    if (!validDate(date) || date > dateKey(new Date()) || !store || total === null) throw new Error('Enter a valid date, retailer, and amount paid.');
    const items = parseReceiptLines(fields.get('items'));
    const record = { id: receipt?.id ?? id(), date, store, total, items, tax:centsFromField(fields.get('tax')),
      discounts:centsFromField(fields.get('discounts')), expected:centsFromField(fields.get('expected')),
      type:fields.get('type'), method:fields.get('type')==='restaurant'?fields.get('method'):null };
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
function receiptItemsText(items) {
  return items.map(item => [item.qty, item.unit, item.name, item.category, item.paidCents == null ? '' : (item.paidCents / 100).toFixed(2),
    item.upc ?? '', item.lot ?? '', item.brand ?? ''].join(' | ').replace(/(?:\s*\|\s*)+$/, '')).join('\n');
}
function parseReceiptLines(text) {
  return text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).map((line,index)=>{
    const pieces = line.split('|').map(tidy);
    if (pieces.length > 8) throw new Error('Review receipt line ' + (index+1) + '.');
    const [item] = parseIngredients(pieces.slice(0,4).join('|'));
    const [paid,bar,lot,brand] = pieces.slice(4);
    if (bar && !gtinKey(bar)) throw new Error('Review the UPC on receipt line ' + (index+1) + '.');
    return { ...item, paidCents: centsFromField(paid), upc: bar ?? '', lot: lot ?? '', brand: brand ?? '' };
  });
}
function imageEntry(title, kind, help) {
  dialog(title, '<p>' + html(help) + '</p>' + photoInputs(kind) + '<p class="photo-status micro muted" role="status"></p>');
}
async function acceptImage(input) {
  const file = input.files?.[0];
  if (!file) return;
  const form = input.closest('form');
  const frame = input.closest('.panel');
  const tray = input.closest('.capture-tray');
  const status = frame.querySelector('.photo-status') ?? form?.querySelector('.message');
  const pickers = [...(tray?.querySelectorAll('input[type=file]') ?? [input])];
  for (const picker of pickers) picker.disabled = true;
  tray?.setAttribute('aria-busy', 'true');
  if (status) status.textContent = 'Reading the image on this device…';
  try {
    const result = input.dataset.image === 'barcode' ? await scanBarcode(file) : await extractPhoto(file, progress => {
      if (status) status.textContent = 'Reading image · ' + progress + '%';
    });
    if (!modal.open || !modal.contains(input)) return;
    if (input.dataset.image === 'barcode') {
      if (!gtinKey(result)) throw new Error('The scanned barcode is unsupported.');
      form.elements.upc.value = result;
      if (status) status.textContent = '';
      report('Barcode scanned. Check the digits before saving.');
    } else if (input.dataset.image === 'receipt') {
      editReceipt(null, extractReceipt(result));
      report('Review extracted fields before saving.');
    } else editRecipe(null, { ...importRecipeText(result), slot: 'Dinner' });
  } catch (error) {
    if (status) status.textContent = error.message;
    else report(error.message);
  } finally {
    for (const picker of pickers) picker.disabled = false;
    tray?.removeAttribute('aria-busy');
    input.value = '';
  }
}
function recipeImport() {
  dialog('Import a recipe', '<div class="actions">'
    + btn('Paste recipe text','recipe-paste','primary') + btn('Read a photo','recipe-photo')
    + (market.availability?.recipeLinks === false ? '' : btn('Import approved link','recipe-link')) + '</div>'
    + (market.availability?.recipeLinks === false
      ? view.underConstruction('Recipe link import', 'You can paste recipe text or read a photo.') : ''));
}
function useRecipeLink() {
  editor('Import a recipe link', field('Approved recipe URL','url','','type="url" required maxlength="1800"'), 'Review recipe', async data => {
    const imported = await api('recipe-link', { url: data.get('url') });
    editRecipe(null, { ...imported, slot: 'Dinner', ingredients: imported.ingredientText.map(parseIngredientText).filter(Boolean),
      unresolved: imported.ingredientText.filter(line=>!parseIngredientText(line)) });
  });
}
function generateMenu(prefill='') {
  if(typeof prefill!=='string')prefill='';
  editor('Suggest my week', textBox('Household request','request',prefill||'Plan dinners and school lunches for '+mealServings()+' portions using what is already in my pantry.',
    'rows="4" required maxlength="600"') + '<p class="muted micro">Mention a budget, meal types, prep time, pantry ingredients, leftovers or an occasion. Only a complete verified checkout can validate affordability.</p>',
  'Review suggestions', data => {
    const constraints = menuRequest(data.get('request'), { ...state.household,size:mealServings() });
    const deals = new Set((promotionData?.promotions ?? []).filter(row=>Date.parse(row.expires)>Date.now()).map(row=>keyText(row.product)));
    const today=dateKey(new Date());
    const priorityNames=new Set(useFirstIngredients(state.pantry,today).map(item=>keyText(item.name)));
    const rows = suggestMenu(library(), state.pantry, constraints, today, {
      acceptable: recipe => view.conflicts(recipe,family).length === 0,
      deals,
      priorityNames,
    });
    if (!rows.length) throw new Error('No recipe matched the constraints. Adjust the time or household preferences.');
    const draft = [];
    for (const row of rows) {
      const source = draft.find(meal => meal.day === row.leftFromDay && meal.slot === row.slot);
      draft.push({ ...mealFrom(row.recipe,row.day,row.slot,source ? 'Leftover ' + source.name : 'Leftovers', !row.recipe),
        servings: row.servings, leftoverFrom: source?.id ?? null, occasion: constraints.occasion });
    }
    const missing = constraints.slots.filter(slot=>rows.filter(row=>row.slot===slot).length<7);
    menuDraftQuote = { draft, budget:constraints.budgetCents };
    editor('Review suggested menu',
      (constraints.occasion ? '<p class="pill">' + html(constraints.occasion) + '</p>' : '')
      + (constraints.budgetCents !== null ? '<p class="info warn">Requested budget ' + view.usd(constraints.budgetCents)
        + '. Affordability is unverified. Add the menu and run BasketScout to see available prices.</p>' : '')
      + (missing.length ? '<p class="info warn">Some ' + html(missing.join(', ')) + ' slots have no eligible recipe.</p>' : '')
      + '<ul class="row-list">' + draft.map(meal=>'<li class="list-row">'+html(days[meal.day]+' · '+meal.slot+' · '+meal.name+' · '+meal.servings+' servings')+'</li>').join('')+'</ul>',
    'Add suggested meals', ()=>{
      currentWeek().meals.push(...draft);
      if (constraints.budgetCents !== null) currentWeek().targetBudget = constraints.budgetCents;
      modal.close(); save();
    }, btn('Price suggested menu', 'price-menu-draft','small'));
  });
}
function planUseFirst() {
  const items=useFirstIngredients(state.pantry,dateKey(new Date()));
  location.hash='#planner';
  generateMenu('Plan dinners for '+mealServings()+' portions using pantry ingredients first, especially '+items.map(item=>item.name).join(', ')+'. Include leftovers.');
}
function replenishPantry() {
  const suggestions=replenishmentSuggestions(state.pantry,state.consumption,dateKey(new Date()));
  let added=0;
  for(const {item,qty} of suggestions){
    const row={name:item.name,qty,unit:item.unit,category:item.category,brand:item.brand??'',size:item.size??'',generic:item.generic!==false,
      upc:item.upc??'',matchMode:item.matchMode??'review-equivalents'};
    const key=itemKey(row), existing=currentWeek().manual.find(entry=>itemKey(entry)===key);
    if(existing)existing.qty=round(existing.qty+qty); else currentWeek().manual.push({...row,id:id()});
    added++;
  }
  if(!added)throw new Error('Set a low-stock threshold and replenishment quantity on a pantry item first.');
  save(); report(added+' low-stock item'+(added===1?'':'s')+' added to this week’s grocery list.');
}
function showMonth(reset=true) {
  if(reset)monthKey=weekKey.slice(0,7)+'-01';
  dialog('Monthly meal calendar',view.monthPlanner(monthKey));
}
function changeMonth(offset) {
  const date=parseDate(monthKey); date.setMonth(date.getMonth()+offset,1); monthKey=dateKey(date);
  showMonth(false);
}
function openMonthDay(key){weekChange(monday(parseDate(key)));modal.close();}
async function priceMenuDraft() {
  if(!menuDraftQuote)return;
  if(!state.location){ report('Set your shopping ZIP before pricing this menu.'); return; }
  const {draft,budget}=menuDraftQuote;
  const items=groceryList(draft,state.pantry.filter(item=>!item.expiration||item.expiration>=dateKey(new Date())));
  if(!items.length){
    dialog('Menu ingredient checkout','<p>Your recorded pantry covers the menu ingredients. No additional grocery purchase is expected.</p>');
    return;
  }
  modal.close();
  location.hash='#basket';
  await price(items,{label:'Suggested menu ingredients',budget});
}
function copyWeekMeals(meals) {
  const keys = new Map(meals.map(meal=>[meal.id,id()]));
  return meals.map(meal=>({ ...structuredClone(meal), id: keys.get(meal.id), leftoverFrom: keys.get(meal.leftoverFrom) ?? null }));
}
function menuTemplates() {
  dialog('Reusable menus', '<div class="actions">' + btn('Save current week as menu','menu-save','primary',currentWeek().meals.length ? '' : 'disabled') + '</div>'
    + (state.menuTemplates.length ? '<ul class="row-list">' + state.menuTemplates.map(menu=>'<li class="list-row"><strong class="detail">'
      +html(menu.name)+'</strong>'+btn('Add to week','menu-apply','small',attr('id',menu.id))
      +btn('Delete','menu-delete','small quiet',attr('id',menu.id))+'</li>').join('')+'</ul>' : '<p class="muted">Save a menu to reuse meals and leftovers later.</p>'));
}
function pantryUse(row) {
  if (!row) return;
  editor('Record pantry use', '<p>' + html(row.name+' · '+row.qty+' '+row.unit+' on hand') + '</p>'
    + field('Quantity used','qty','','type="number" min=".001" max="'+html(row.qty)+'" step="any" required')
    + '<p class="muted micro">Record actual use to improve restocking estimates.</p>', 'Record quantity', data=>{
    const qty = asNumber(data,'qty');
    if (!(qty>0 && qty<=row.qty)) throw new Error('Enter a quantity within current stock.');
    row.qty = Math.max(0, round(row.qty-qty));
    state.consumption.push({ name:row.name, barcode:row.upc ?? '', qty, unit:row.unit, date:dateKey(new Date()) });
    if(state.consumption.length>1000) state.consumption.splice(0,state.consumption.length-1000);
    modal.close(); save();
  });
}
async function loadRecalls() {
  recallError = '';
  try { recallData = await api('recalls'); }
  catch(error) { recallError=error.message; }
  if (route()==='safety') render();
}
async function loadPromotions() {
  if (!state.location) return editLocation();
  promotionsError='';
  try { promotionData = await api('promotions?'+new URLSearchParams({zip:state.location.zip,radius:state.radius})); }
  catch(error) { promotionsError=error.message; }
  if(route()==='savings') render();
}
function recallLabel() {
  editor('Check a product label','<div class="form-grid">'+field('Product name','name','','required maxlength="100"')
    +field('Brand','brand','','maxlength="80"')+field('UPC or GTIN','upc','','maxlength="20" inputmode="numeric"')
    +field('Lot or batch','lot','','maxlength="60"')+field('Purchase date','purchaseDate','','type="date"')+'</div>'
    +'<details><summary>Scan a barcode</summary>'+photoInputs('barcode')+'</details>', 'Check loaded notices', data=>{
    const values=Object.fromEntries(data);
    if (values.upc&&!gtinKey(values.upc)) throw new Error('Enter a valid UPC or GTIN.');
    if (!tidy(values.name)) throw new Error('Enter a product name.');
    labels.push(values); recallQuery=''; modal.close(); render();
  });
}
function watchEditor(item) {
  editor(item?'Edit price watch':'Follow a product',stockFields(item ?? {unit:'pack',qty:1})+
    field('Target price per package, USD','target',item?.target == null ? '' : (item.target/100).toFixed(2),'inputmode="decimal"')
    +'<p class="muted micro">A verified UPC is required before BasketScout can alert you about a specific product.</p>', 'Save watch', data=>{
    const value=readStock(data);
    if (!gtinKey(value.upc)) throw new Error('Enter the product’s exact UPC or GTIN.');
    const record={...value,id:item?.id ?? id(),target:centsFromField(data.get('target'))};
    if (item) Object.assign(item,record); else state.watch.push(record);
    watched=null; modal.close(); save({priced:false});
  },item?btn('Remove watch','watch-remove','quiet danger',attr('id',item.id)):'');
}
async function checkWatched(monitor=false) {
  if (!state.location) { if(!monitor)editLocation(); return; }
  if (!state.watch.length) { if(!monitor)report('Add a watched product first.'); return; }
  const items=state.watch.slice(0,100);
  const result=await api('prices',{zip:state.location.zip,radius:state.radius,items,preferredStores:state.preferred.slice(0,100),monitor});
  if(monitor&&!result.offers.length)return;
  const checkedNow=Date.now();
  watched=Object.fromEntries(items.map(item=>{
    const offer=result.offers.filter(row=>row.lineId===item.id&&gtinKey(item.upc)===(gtinKey(row.gtin)??gtinKey(row.upc))
      && (!row.membershipRequired || state.memberships.includes(row.retailerId))).sort((a,b)=>a.priceCents-b.priceCents)[0];
    const message = !offer ? 'Verified price unavailable'
      : item.target!==null && offer.priceCents<=item.target ? 'Target reached · '+view.usd(offer.priceCents)
        : offer.previousObservation && offer.previousObservation.cents>offer.priceCents ? 'Price drop · '+view.usd(offer.priceCents)+' from '+view.usd(offer.previousObservation.cents)
          : view.usd(offer.priceCents)+' per package';
    return [item.id,{offer,message,checkedNow}];
  })); render();
}
function arbitrarySearch() {
  if (!state.location) return editLocation();
  editor('Search authorized retailers',stockFields({qty:1,unit:'pack'})
    + '<details><summary>Scan a product barcode</summary>' + photoInputs('barcode') + '</details>','Find product prices',async fields=>{
    const item={...readStock(fields),id:'search:'+id()};
    modal.close(); await price([item]);
  });
}
function krogerPanel() {
  if (!kroger.status?.configured) return '';
  const selected = kroger.stores.find(store => store.id === kroger.storeId);
  return '<section class="panel"><div class="section-head"><div><h2>Shop at Kroger</h2>'
    + '<p class="muted micro">Match your grocery list to current Kroger store products, compare package and unit prices, and check the result against your weekly budget. Kroger results remain a one-retailer comparison.</p></div></div>'
    + '<div class="actions">' + btn(selected ? 'Change Kroger store' : 'Find Kroger store', 'kroger-stores', 'small')
    + (selected ? btn('Search Kroger products', 'kroger-search', 'small soft') : '')
    + (selected ? btn(kroger.pricing ? 'Matching list…' : 'Price my list at Kroger', 'kroger-basket', 'small soft',
      kroger.pricing || !unchecked().length ? 'disabled' : '') : '')
    + (kroger.status.cartReady && account.email ? (kroger.status.linked
      ? btn('Unlink Kroger cart', 'kroger-unlink', 'small quiet')
      : btn('Link my Kroger cart', 'kroger-link', 'small soft')) : '') + '</div>'
    + (selected ? '<p class="micro">Selected store: ' + html(selected.name + ' · ' + selected.address) + '</p>' : '')
    + (kroger.error ? '<p class="info warn">' + html(kroger.error) + '</p>' : '')
    + (kroger.products.length ? '<ul class="row-list">' + kroger.products.map(product => {
      const item = product.items.find(row => Number.isFinite(row.promo) && row.promo > 0)
        ?? product.items.find(row => Number.isFinite(row.regular) && row.regular > 0);
      const amount = item?.promo || item?.regular;
      return '<li class="list-row"><div class="detail"><strong>' + html(product.name) + '</strong>'
        + '<div class="micro muted">' + html([product.brand, item?.size, product.upc].filter(Boolean).join(' · ')) + '</div>'
        + '<div class="micro muted">' + html(amount ? 'Kroger API price · ' + view.usd(Math.round(amount * 100))
          + ' · checked ' + new Date(product.retrievedAt).toLocaleString() : 'No store price returned') + '</div></div>'
        + '<div class="actions">' + btn('Add to grocery list', 'kroger-list', 'small', attr('id', product.productId))
        + (kroger.status.linked && product.upc ? btn('Add to Kroger cart', 'kroger-cart', 'small soft', attr('id', product.productId)) : '')
        + '</div>'
        + '</li>';
    }).join('') + '</ul>' : '') + '</section>';
}
function restoreKrogerStore() {
  const store = state.retailerStores?.kroger;
  if (!store || !/^\d{8}$/.test(store.id ?? '') || !store.name || !store.address) return;
  if (!kroger.stores.some(row => row.id === store.id)) kroger.stores.unshift({ ...store });
  kroger.storeId = store.id;
}
async function loadKroger() {
  restoreKrogerStore();
  try { kroger.status = await api('kroger/status'); }
  catch { kroger.status = null; }
  if (route() === 'basket') render();
}
async function priceKrogerBasket() {
  if (!kroger.storeId) return findKrogerStores();
  const items = unchecked();
  if (!items.length || kroger.pricing) return report('Add an unchecked grocery item before pricing the list.');
  if (items.length > 30) return report('Kroger list pricing can check up to 30 unchecked items at once. Check off or split the list first.');
  invalidatePrices();
  const epoch = marketEpoch;
  kroger.pricing = true;
  kroger.error = '';
  render();
  try {
    const result = await api('kroger/basket', { items, locationId:kroger.storeId });
    if (marketEpoch !== epoch) return;
    for (const offer of result.offers) if (offer.exactUpc && offer.available) market.approved.add(view.offerKey(offer));
    market.prices = { ...result, time:Date.now(), context:{
      label:'Kroger list match · ' + result.store.name, budget:currentWeek().targetBudget ?? null } };
    report(result.offers.length ? 'Kroger list matches are ready to review.' : 'Kroger returned no package-compatible matches.');
  } catch (error) {
    if (marketEpoch === epoch) kroger.error = error.message;
    throw error;
  } finally {
    if (marketEpoch === epoch) kroger.pricing = false;
    render();
  }
}
function findKrogerStores() {
  editor('Find a Kroger store', field('ZIP code', 'zip', state.location?.zip ?? '',
    'required pattern="[0-9]{5}" inputmode="numeric" maxlength="5"'), 'Find stores', async data => {
    const result = await api('kroger/stores?' + new URLSearchParams({ zip: data.get('zip') }));
    const selected = kroger.stores.find(store => store.id === kroger.storeId);
    kroger.stores = selected && !result.stores.some(store => store.id === selected.id)
      ? [selected, ...result.stores] : result.stores;
    kroger.products = [];
    modal.close();
    dialog('Choose a Kroger store', kroger.stores.length ? '<ul class="row-list">' + kroger.stores.map(store =>
      '<li class="list-row"><div class="detail"><strong>' + html(store.name) + '</strong><br>'
      + '<span class="micro muted">' + html(store.address) + '</span></div>'
      + btn(store.id === kroger.storeId ? 'Selected' : 'Use store', 'kroger-store', 'small', attr('id', store.id)
        + (store.id === kroger.storeId ? ' disabled' : '')) + '</li>').join('') + '</ul>'
      : '<section class="retailer-empty"><h3>No Kroger store returned for ZIP ' + html(data.get('zip')) + '</h3>'
        + '<p>Kroger did not return a physical store for this area. Your grocery list still works, and you can record a price you see at another store without calling it a live quote.</p>'
        + '<div class="actions">' + btn('Try another ZIP', 'kroger-empty-location', 'primary')
        + btn('Review grocery list', 'kroger-empty-list', 'soft') + btn('Record a store price', 'price-note-add', 'quiet') + '</div></section>');
  });
}
function searchKroger() {
  if (!kroger.storeId) return findKrogerStores();
  editor('Search this Kroger store', field('Product', 'term', kroger.term, 'required maxlength="100"'),
    'Search Kroger', async data => {
      const term = tidy(data.get('term'));
      const result = await api('kroger/products?' + new URLSearchParams({ term, locationId: kroger.storeId }));
      kroger.term = term;
      kroger.products = result.products;
      modal.close();
      render();
      if (!kroger.products.length) report('No Kroger products were returned for this store.');
    });
}
async function linkKroger() {
  if (!account.email) return openAccount();
  const result = await api('kroger/link', {});
  location.assign(result.url);
}
function addKrogerProduct(productId) {
  const product = kroger.products.find(row => row.productId === productId);
  if (!product?.upc || !kroger.status?.linked) throw new Error('Choose a linked Kroger product first.');
  editor('Add to Kroger cart', '<p>This changes your Kroger cart. Review the exact product and quantity before continuing.</p>'
    + '<p><strong>' + html(product.name) + '</strong><br>UPC ' + html(product.upc) + '</p>'
    + field('Quantity', 'quantity', 1, 'required type="number" min="1" max="99"')
    + select('Fulfillment', 'modality', ['PICKUP', 'DELIVERY'], 'PICKUP'),
  'Add to Kroger cart', async data => {
    await api('kroger/cart', { confirmed: true, items: [{ upc: product.upc,
      quantity: Number(data.get('quantity')), modality: data.get('modality') }] });
    modal.close();
    report('Product added to your Kroger cart. Review your cart at Kroger before checkout.');
  });
}
function addKrogerToList(productId) {
  const product = kroger.products.find(row => row.productId === productId);
  const store = kroger.stores.find(row => row.id === kroger.storeId);
  const item = product?.items.find(row => Number.isFinite(row.promo) && row.promo > 0)
    ?? product?.items.find(row => Number.isFinite(row.regular) && row.regular > 0)
    ?? product?.items[0];
  if (!product) throw new Error('Search Kroger again before adding this product.');
  editStock('grocery', null, { name:product.name, qty:1, unit:'each', category:'Other', brand:product.brand ?? '',
    size:item?.size ?? '', upc:gtinKey(product.upc ?? '') ? product.upc : '', generic:false, matchMode:'exact-name',
    source:{ provider:product.source, store:store?.name ?? 'Selected Kroger store', retrievedAt:product.retrievedAt,
      productId:product.productId } });
}
function websiteTheme() {
  editor('Appearance',select('Theme','theme',['system','light','dark'],theme),'Save appearance',data=>{
    theme=data.get('theme');document.documentElement.dataset.theme=theme;
    try { localStorage.setItem('mariselas-market.theme',theme); } catch {}
    modal.close();
  });
}
function offlinePrompt(saveCopy) {
  if (!saveCopy&&!hasOffline()) return dialog('Offline copy','<p>Use My account to save an encrypted copy of this week’s menu and list for this device.</p>'
    +(account.email?btn('Save offline copy','offline-save','primary'):''));
  editor(saveCopy?'Save offline copy':'Open offline copy',
    '<p>'+(saveCopy?'Save this week’s menu and list on this device. Keep the passphrase available offline.':'Enter the passphrase used to save the copy.')+'</p>'
    +field('Offline passphrase','passphrase','','type="password" required minlength="12" maxlength="128" autocomplete="off"'),
    saveCopy?'Save encrypted copy':'Unlock copy',async data=>{
      if(saveCopy) {
        await saveOffline({savedAt:new Date().toISOString(),week:view.weekLabel(weekKey),
          meals:currentWeek().meals.map(({day,slot,name})=>({day,slot,name})),
          list:currentList().map(({name,qty,unit,category})=>({name,qty,unit,category})),
          menus:state.menuTemplates.map(menu=>({name:menu.name,meals:menu.meals.map(({day,slot,name})=>({day,slot,name}))})),
          savedLists:state.saved.map(copy=>({name:copy.name,list:copy.items.map(({name,qty,unit,category})=>({name,qty,unit,category}))}))
        },data.get('passphrase'));
        modal.close();report('Offline copy saved on this device.');
      } else dialog('Offline menu and shopping list',extraView.offlineView(await loadOffline(data.get('passphrase'))));
    },!saveCopy?btn('Remove offline copy','offline-remove','small danger'):'');
}
function warehouseOffers() {
  const quotes=market.prices;
  if(!quotes) return [];
  const map=new Map((quotes.search??unchecked()).map(row=>[row.id,row]));
  const settings={now:Date.now(),bulk:state.bulk,memberships:state.memberships,joinMemberships:state.joinMemberships,clipped:state.clipped};
  return quotes.offers.filter(offer=>market.approved.has(view.offerKey(offer))&&map.has(offer.lineId))
    .map(offer=>buyLine(map.get(offer.lineId),offer,settings)).filter(Boolean);
}
function bulkSettings() {
  const current=state.bulkSettings;
  editor('Warehouse storage and use',field('Packages you can store','packs',current.maxPacks??'','type="number" min="1" max="1000"')
    +field('Household use each week, in the grocery line’s unit','weekly',current.weekly??'','type="number" min=".001" step="any"')
    +field('Maximum quantity you can store, in the grocery line’s unit','maxUnits',current.maxUnits??'','type="number" min=".001" step="any"')
    +select('Storage type','storage',['Pantry','Refrigerator','Freezer'],current.storage??'Pantry')
    +field('Maximum weeks of stock','weeks',current.weeks??'','type="number" min="1" max="104"')
    +field('Expected comparable purchases per year','annual',current.annual??'','type="number" min="1" max="365"'),
    'Save storage settings',data=>{
      const get=key=>data.get(key)===''?null:Number(data.get(key));
      Object.assign(current,{maxPacks:get('packs'),maxUnits:get('maxUnits'),storage:data.get('storage'),
        weekly:get('weekly'),weeks:get('weeks'),annual:get('annual')});
      modal.close(); save({priced:false});
    });
}
function routeChecklist(data) {
  const option=lastBasketOptions().find(row=>String(row.stops)+':'+String(row.total===null)===data.id);
  if(!option) return report('Refresh prices to view this shopping checklist.');
  const content=extraView.checklistView(option);
  dialog('Store checklists',content+'<div class="actions results">'+btn('Print store checklists','print-route','small')+'</div>');
}
function lastBasketOptions() {
  return view.basketPlan(currentList(),{...market,checked:currentWeek().checked,targetBudget:currentWeek().targetBudget}).comparison?.options ?? [];
}
function printSections() {
  const printed=$('#printout');
  printed.innerHTML=[...modal.querySelectorAll('section.item-group')].map(section=>section.outerHTML).join('');
  document.body.classList.add('printing-route');
  window.print();
}
window.addEventListener('afterprint',()=>{ document.body.classList.remove('printing-route'); $('#printout').replaceChildren(); });

async function familyPanel() {
  const canManage=['owner','admin'].includes(account.role);
  const [memberResult,activityResult,invitationsResult]=await Promise.all([
    api('family/members'),api('family/activity'),canManage?api('family/invitations'):Promise.resolve({invitations:[]}),
  ]);
  family=memberResult.members;
  const invitations=invitationsResult.invitations;
  const activity=activityResult.activity.slice(0,8);
  dialog('Household team','<p>Plan together without sharing passwords. Each person has their own sign-in and household profile.</p>'
    +'<div class="family-board"><section><h3>People</h3><ul class="row-list">'+family.map(member=>'<li class="list-row"><div class="detail"><strong>'
      +html(member.profile.displayName||member.email)+'</strong><div class="muted micro">'+html(roleName(member.role))
      +(member.profile.diet?' · '+html(member.profile.diet):'')+(member.profile.allergies?' · Allergies: '+html(member.profile.allergies):'')+'</div></div>'
      +btn(member.self?'Edit my profile':'Profile','family-profile','small quiet',attr('id',member.email))
      +(canManage&&member.role!=='owner'&&(account.role==='owner'||member.role!=='admin')?btn('Permissions','family-member','small',attr('id',member.email)):'')+'</li>').join('')+'</ul></section>'
    +(canManage?'<section><div class="section-head"><h3>Open invitations</h3>'+btn('Invite member','family-invite','small primary')+'</div>'
      +(invitations.length?'<ul class="row-list">'+invitations.map(invite=>'<li class="list-row"><span class="detail">'+html(roleName(invite.role))
        +'<br><small class="muted">Expires '+html(new Date(invite.expires).toLocaleString())+'</small></span>'+btn('Revoke','family-invite-revoke','small danger',attr('id',invite.id))+'</li>').join('')+'</ul>'
        :'<p class="muted micro">No invitation codes are waiting to be used.</p>')+'</section>':'')
    +'<section><h3>Recent activity</h3>'+(activity.length?'<ol class="activity-list">'+activity.map(row=>'<li><strong>'+html(row.detail)+'</strong><span>'+html(row.actor)+' · '+html(new Date(row.created).toLocaleString())+'</span></li>').join('')+'</ol>'
      :'<p class="muted micro">Shopping checkoffs, assignments and team changes will appear here.</p>')+'</section></div>');
}
function inviteFamily() {
  const choices=account.role==='owner'?['admin','adult','restricted']:['adult','restricted'];
  editor('Invite a household member',select('Role','role',choices,'restricted')
    +'<p class="muted micro">Administrators manage the household team. Adult members edit plans. Restricted members shop only assigned items.</p>',
  'Create family invitation',async data=>{
    await flushAccount();
    if(pendingSave) throw new Error('Save this household before inviting collaborators.');
    if(!account.household && account.version===0) {
      save({priced:false}); await flushAccount();
      if(pendingSave) throw new Error('Save this household before inviting collaborators.');
    }
    const result=await api('family/invite',{role:data.get('role')});
    dialog('One-time family invitation','<p>Share this code privately. It expires in 24 hours. Use Account → Create account to redeem it.</p>'
      +field('Invitation code','invite',result.token,'readonly')+btn('Back to family sharing','family','small'));
  });
}
async function revokeInvitation(id) {
  await api('family/invite/revoke',{id});
  await familyPanel();
}
function familyPermissions(email) {
  const member=family.find(row=>row.email===email);
  const choices=account.role==='owner'?['admin','adult','restricted','remove']:['adult','restricted','remove'];
  editor('Family permissions','<p>'+html(email)+'</p>'+select('Role','role',choices,member?.role),
    'Save permission',async data=>{ await api('family/member',{email,role:data.get('role')}); await familyPanel(); });
}
function familyProfile(email) {
  const member=family.find(row=>row.email===email);
  if(!member)return;
  editor(member.self?'My household profile':'Household member profile',field('Name used in the household','displayName',member.profile.displayName,'required maxlength="60"')
    +field('Portion size','portion',member.profile.portion,'required type="number" min="0.25" max="3" step="0.25"')
    +field('Dietary preferences','diet',member.profile.diet,'maxlength="100" placeholder="e.g. vegetarian"')
    +field('Allergies and ingredient exclusions','allergies',member.profile.allergies,'maxlength="300"')
    +'<p class="muted micro">Saved profiles scale household portions and flag recipes for each named member. Recipe tags cannot replace package-label and cross-contact checks.</p>',
  'Save profile',async data=>{
    const result=await api('family/profile',{email,displayName:data.get('displayName'),portion:Number(data.get('portion')),
      diet:data.get('diet'),allergies:data.get('allergies')});
    family=result.members; await familyPanel();
  });
}
async function assignShopper(itemId) {
  const members=(await api('family/members')).members;
  const week=currentWeek();
  editor('Assign a grocery item',select('Shopper','shopper',members.filter(row=>row.role!=='viewer').map(row=>row.email),
    week.assignments?.[itemId],'<option value="">Unassigned</option>'),'Save assignment',data=>{
      return api('family/assign',{week:weekKey,id:itemId,assignee:data.get('shopper')}).then(info=>{
        receiveShared(info); modal.close(); invalidatePrices(); render(); report('Shopping assignment saved.');
      });
    });
}
async function privateShareList() {
  await flushAccount();
  if(pendingSave)throw new Error('Save pending household changes before creating a private link.');
  const result=await api('family/share',{week:weekKey,hours:24});
  const link=location.origin+result.path;
  dialog('Private grocery list link','<p>Anyone with this read-only link can see this week’s grocery items. It expires in 24 hours and can be revoked.</p>'
    +field('Private link','link',link,'readonly')+'<div class="actions">'+btn('Copy link','copy-private-share','primary',attr('id',link))
    +btn('Manage links','manage-shares','small')+'</div>');
}
async function copyPrivateShare(link) {
  await navigator.clipboard.writeText(link);
  report('Private grocery list link copied.');
}
async function manageShares() {
  const {shares}=await api('family/shares');
  dialog('Shared grocery list links',shares.length?'<ul class="row-list">'+shares.map(share=>'<li class="list-row"><span class="detail">Week of '
    +html(share.week)+'<br><small class="muted">Expires '+html(new Date(share.expires).toLocaleString())+'</small></span>'
    +btn('Revoke','share-revoke','small danger',attr('id',share.id))+'</li>').join('')+'</ul>'
    :'<p class="muted">No active private grocery list links.</p>');
}
async function revokeShare(id){await api('family/share/revoke',{id});await manageShares();}
function receiveShared(info) {
  if(!info.email||info.email!==account.email) return;
  account={...account,...info};
  replaceState(info.household,info.defaults);
}
async function sharedCheck(eventTarget) {
  const checked=eventTarget.checked,id=eventTarget.dataset.id;
  if(syncingChecklist) { eventTarget.checked=!checked; return; }
  if(!account.email) { currentWeek().checked[id]=checked; save(); return; }
  syncingChecklist=true;
  try {
    await flushAccount();
    if(pendingSave) throw new Error('Save pending household changes before checking out an item.');
    const info=await api('family/check',{week:weekKey,id,checked});
    receiveShared(info); invalidatePrices(); render();
  } catch(error) { eventTarget.checked=!checked; report(error.message); }
  finally { syncingChecklist=false; }
}
function familyMeal() {
  if(!account.email) return openAccount();
  const requests=state.mealRequests.filter(row=>row.week===weekKey);
  editor('Meal requests','<ul class="row-list">'+requests.map(row=>'<li class="list-row"><span class="detail">'+html(row.name+' · '+row.requester)
    +'</span>'+(householdEditors.includes(account.role)?btn('Resolve','resolve-request','small',attr('id',row.id)):'')+'</li>').join('')+'</ul>'
    +field('Request a meal','name','','maxlength="100" required'),'Send meal request',async data=>{
    await flushAccount();
    if(pendingSave) throw new Error('Save pending household changes before making a request.');
    receiveShared(await api('family/meal',{week:weekKey,name:data.get('name')}));
    modal.close();render();
  });
}
async function exportHousehold() {
  const content=account.email?await api('family/export'):state;
  const file=URL.createObjectURL(new Blob([JSON.stringify(content,null,2)],{type:'application/json'}));
  const anchor=document.createElement('a');anchor.href=file;anchor.download='mariselas-market-household.json';anchor.click();
  setTimeout(()=>URL.revokeObjectURL(file),3000);
}
function deleteHouseholdAccount() {
  editor('Delete my account','<p>'+(account.role==='owner'?'This permanently deletes this account and the shared household’s saved data.':'This removes your account from family sharing.')+'</p>'
    +field('Confirm with your password','password','','type="password" required maxlength="128" autocomplete="current-password"'),'Delete account',async data=>{
      await api('family/delete-account',{password:data.get('password')});
      modal.close();activateGuest();
    });
}
async function refreshShared() {
  if(!account.email||document.hidden||modal.open||syncingChecklist||syncing||pendingSave||refreshingAccount) return;
  const email=account.email;
  refreshingAccount=true;
  try {
    const info=await api('account?'+new URLSearchParams({ifVersion:account.version,role:account.role}));
    if(info.unchanged||account.email!==email||syncing||pendingSave||syncingChecklist||modal.open) return;
    if(!info.email) { activateAccount(info); return; }
    if(info.version>account.version||info.role!==account.role) {
      receiveShared(info); invalidatePrices(); render();
    }
  } catch {} finally { refreshingAccount=false; }
}
setInterval(refreshShared,2500);
setInterval(()=>{
  if(state.watchAuto && !document.hidden && canExplore()) checkWatched(true).catch(()=>{});
},30*60_000);

async function diningStatus() {
  try { dining.status=await api('restaurants/status'); }
  catch(error){ dining.error=error.message; }
  if(route()==='cook-order')render();
}
function diningSearch() {
  if(!state.location)return editLocation();
  editor('Find restaurants',select('Category','category',['Any','Fast food','Pizza','Restaurant','Takeout','Family meals'],'Any')
    +field('Restaurant or food','query','','maxlength="100" placeholder="e.g. family pizza"')
    +'<p class="muted micro">Search authorized providers that serve your ZIP. Menus and prices depend on fulfillment.</p>',
    'Search nearby',async data=>{
      const location=state.location;
      dining.busy=true;dining.error='';dining.result=null;modal.close();render();
      try {
        const result=await api('restaurants/search',{zip:location.zip,radius:state.radius,category:data.get('category'),query:data.get('query')});
        if(state.location!==location)return;
        dining.offers=result;dining.status={...dining.status,providers:result.providers,linked:dining.status?.linked??[]};
      }catch(error){dining.error=error.message;}finally{dining.busy=false;render();}
    });
}
function diningMerchant(key) {
  return dining.offers?.restaurants.find(row=>row.provider+':'+row.id===key);
}
function diningRequest(key) {
  const merchant=diningMerchant(key);
  if(!merchant||!state.location)return report('Search this area again to verify the restaurant.');
  const linked=dining.status?.linked.includes(merchant.provider);
  editor(merchant.name,'<div class="form-grid">'
    +field('People to feed','servings',state.household.size,'type="number" min="1" max="100" required')
    +field('Extra portions for leftovers','leftovers',0,'type="number" min="0" max="50" required')
    +select('Fulfillment','method',merchant.methods,merchant.methods[0],
      merchant.methods.length>1?'<option value="">Compare pickup and delivery</option>':'')
    +field('Tip in USD','tip','0.00','inputmode="decimal"')
    +field('Coupon code','coupon','','maxlength="60"')
    +field('Delivery address for a complete quote','address','','maxlength="260"')+'</div>'
    +(merchant.methods.includes('Delivery')?check('Send this address to the selected provider for this quote','consent',false):'')
    +(linked?check('Use my linked account for eligible loyalty prices','linked',false):'')
    +'<p class="muted micro">An address is optional. Address-dependent delivery totals stay unavailable without a verified destination.</p>',
    'Verify meal costs',async data=>{
      const tip=centsFromField(data.get('tip'))??0;
      const address=tidy(data.get('address'));
      if(address&&!data.has('consent'))throw new Error('Confirm permission to send your address.');
      const request={provider:merchant.provider,name:merchant.name,restaurantId:merchant.id,zip:state.location.zip,radius:state.radius,
        method:data.get('method'),servings:asNumber(data,'servings'),leftovers:asNumber(data,'leftovers'),tip,
        destinationConsent:data.has('consent'),useLinked:data.has('linked'),address,couponCode:data.get('coupon')};
      const location=state.location;
      dining.busy=true; dining.error=''; modal.close(); render();
      try {
        const result=await api('restaurants/quote',request);
        if(location===state.location)dining.result=result;
      }catch(error){dining.error=error.message;}finally{dining.busy=false; render(); void diningStatus();}
    });
}
function diningPlan(quote=null, meal=null, comparison=null) {
  const current=meal?.restaurant;
  const day=meal?.day ?? 0;
  editor(meal?'Edit restaurant meal':'Plan a restaurant meal','<div class="form-grid">'
    +field('Restaurant or meal','restaurantName',meal?.name??quote?.restaurant??comparison?.name??'','required maxlength="100"')
    +select('Day','day',days,days[day])+select('Meal type','slot',slots,meal?.slot??'Dinner')
    +select('Meal source','method',['Pickup','Delivery','Dine in'],current?.method??quote?.method??'Pickup')
    +field('People to feed','servings',meal?.servings??comparison?.portions??state.household.size,'type="number" min="1" max="100" required')
    +field('Extra portions for leftovers','extra',current?.extra??quote?.extra??0,'type="number" min="0" max="120" required')+'</div>'
    +textBox('Meal or pickup notes','notes',meal?.instructions??quote?.packs?.map(item=>item.qty+' × '+item.name).join('\n')??'','rows="3" maxlength="1200"')
    +'<p class="muted micro">Planning saves the meal without ordering or adding restaurant items to your grocery list.</p>',
    'Save restaurant meal',data=>{
      const name=tidy(data.get('restaurantName'));
      if(!name)throw new Error('Enter a restaurant or meal name.');
      const values={name,day:days.indexOf(data.get('day')),slot:data.get('slot'),servings:asNumber(data,'servings'),
        baseServings:1,ingredients:[],instructions:data.get('notes').trim(),allergens:[],dietary:[],leftover:false,review:false,
        restaurant:{method:data.get('method'),extra:asNumber(data,'extra'),provider:quote?.provider??current?.provider??null}};
      if(meal)Object.assign(meal,values);
      else currentWeek().meals.push({id:id(),...values});
      modal.close();save();report('Restaurant meal saved to the week.');
    },meal?btn('Remove meal','meal-remove','quiet danger',attr('id',meal.id)):'');
}
function editMealCosts() {
  const current = state.mealCostComparison;
  const amount = cents => cents == null ? '' : (cents / 100).toFixed(2);
  editor('Compare your own prices', '<div class="form-grid">'
    + field('Meal or restaurant', 'name', current?.name, 'required maxlength="100"')
    + field('Servings for both options', 'portions', current?.portions ?? state.household.size, 'type="number" required min="1" max="100"')
    + field('Cooking total in USD', 'cook', amount(current?.cook), 'required inputmode="decimal"')
    + field('Order total in USD', 'order', amount(current?.order), 'required inputmode="decimal"')
    + '</div><p class="muted micro">Enter the cost of ingredients you need to buy and the order total including tax, fees and tip. Use 0 if you already have everything to cook.</p>',
  'Save comparison', data => {
    const name = tidy(data.get('name'));
    const portions = asNumber(data, 'portions');
    const cook = centsFromField(data.get('cook'));
    const order = centsFromField(data.get('order'));
    if (!name || !Number.isInteger(portions) || portions < 1 || portions > 100 || cook === null || order === null) {
      throw new Error('Enter a meal, a serving count and both totals.');
    }
    state.mealCostComparison = { name, portions, cook, order };
    modal.close();
    save({ priced: false });
  });
}
function diningLink(provider) {
  editor('Link provider account','<p>Continue to the provider’s sign-in page. Marisela’s Market does not receive your provider password.</p>',
    'Continue to provider',async()=>{
      const linked=await api('restaurants/link',{provider});
      location.assign(linked.url);
    });
}
function checkoutDining(quote) {
  if(!quote?.verifiedCheckout||!quote.handoff)return report('Refresh the restaurant quote before checkout.');
  if(!account.email)return openAccount();
  editor('Review checkout with provider','<p>'+html(quote.restaurant+' · '+quote.method+' · '+quote.servings+' portions')+'</p>'
    +'<p>Current verified checkout quote '+view.usd(quote.total)+'. The provider will confirm the final items, price and payment before purchase.</p>'
    +'<label class="check"><input type="checkbox" name="confirm" required> Continue to the provider for purchase review</label>',
    'Open provider checkout',async data=>{
      await flushAccount();
      if(pendingSave)throw new Error('Save pending household changes before leaving the app.');
      const link=await api('restaurants/checkout',{handoff:quote.handoff,confirmed:data.has('confirm')});
      location.assign(link.url);
    });
}
function homeRecipeQuote() {
  const recipes=library();
  editor('Price a home recipe','<label>Recipe<select name="recipe">'+recipes.map(recipe=>'<option value="'+html(recipe.id)+'">'+html(recipe.name)+'</option>').join('')
    +'</select></label>'+field('People to feed','servings',state.household.size,'type="number" min="1" max="100" required')
    +check('Deduct current pantry quantities','pantry',true)+'<p class="muted micro">The checkout calculation includes whole packages, verified grocery fees and taxes when available.</p>',
    'Review ingredient costs',async data=>{
      const recipe=recipes.find(row=>row.id===data.get('recipe'));
      if(!recipe)throw new Error('Choose a recipe.');
      const servings=asNumber(data,'servings'), pantry=data.has('pantry');
      const inventory=pantry?state.pantry.filter(row=>!row.expiration||row.expiration>=dateKey(new Date())):[];
      const items=groceryList([{...recipe,servings}],inventory);
      if(items.length && !state.location)throw new Error('Set your shopping ZIP before pricing recipe ingredients.');
      dining.cook={name:recipe.name,servings,pantry,items};
      modal.close();
      if(items.length){
        location.hash='#basket';
        await price(items,{label:recipe.name+' ingredients'});
      } else render();
    });
}
function cookView() {
  const draft=dining.cook;
  let cook=null;
  if(draft){
    const live=market.prices?.search===draft.items;
    const result=live?view.basketPlan(currentList(),{...market,checked:currentWeek().checked}).comparison?.options
      .filter(row=>row.checkoutTotal!==null&&!row.missing.length&&row.meetsMinimum).sort((a,b)=>a.checkoutTotal-b.checkoutTotal)[0]:null;
    cook={...draft,open:live,verified:!draft.items.length||Boolean(result),total:draft.items.length?result?.checkoutTotal:null};
    if(!draft.items.length)cook.total=0;
  }
  return restaurantView.cookOrOrder({...dining,cook,comparison:state.mealCostComparison,zip:state.location?.zip,favorites:state.restaurantFavorites,
    orders:state.receipts.filter(row=>row.type==='restaurant').sort((a,b)=>b.date.localeCompare(a.date)),
    canEdit:!account.email||householdEditors.includes(account.role),signedIn:Boolean(account.email)});
}

const handlers = {
  'kroger-stores':findKrogerStores, 'kroger-store':data=>{
    const store = kroger.stores.find(row => row.id === data.id);
    if (!store) throw new Error('Choose a Kroger store again.');
    kroger.storeId = store.id;
    state.retailerStores ??= {};
    state.retailerStores.kroger = { id:store.id, name:store.name, address:store.address, ...(store.zip ? { zip:store.zip } : {}) };
    modal.close(); save({priced:false}); report('Preferred Kroger store saved for this household.');
  },
  'kroger-empty-location':()=>{modal.close();findKrogerStores();},
  'kroger-empty-list':()=>{modal.close();location.hash='#grocery';},
  'kroger-search':searchKroger, 'kroger-basket':priceKrogerBasket, 'kroger-link':linkKroger,
  'kroger-list':data=>addKrogerToList(data.id),
  'kroger-unlink':()=>editor('Unlink Kroger cart','<p>Remove this Kroger cart connection?</p>',
    'Unlink',async()=>{await api('kroger/unlink',{});modal.close();await loadKroger();}),
  'kroger-cart':data=>addKrogerProduct(data.id),
  'share-app': shareApp, 'copy-app-link': copyAppLink,
  theme: websiteTheme, 'offline-save':()=>offlinePrompt(true), 'offline-open':()=>offlinePrompt(false),
  'offline-remove':()=>confirmAction('Remove the offline copy','Remove this encrypted copy from this device?','Remove copy',removeOffline),
  family:familyPanel,'family-invite':inviteFamily,'family-invite-revoke':data=>revokeInvitation(data.id),
  'family-member':data=>familyPermissions(data.id),'family-profile':data=>familyProfile(data.id),
  'assign-shopper':data=>assignShopper(data.id),'meal-request':familyMeal,
  'private-share':privateShareList,'copy-private-share':data=>copyPrivateShare(data.id),'manage-shares':manageShares,
  'share-revoke':data=>revokeShare(data.id),
  'resolve-request':data=>{state.mealRequests=state.mealRequests.filter(row=>row.id!==data.id);modal.close();save({priced:false});},
  'export-account':exportHousehold,'delete-account':deleteHouseholdAccount,
  'dining-search':diningSearch, 'dining-quote':data=>diningRequest(data.id), 'cook-price':homeRecipeQuote,
  'meal-cost-compare': editMealCosts,
  'meal-cost-plan': () => diningPlan(null, null, state.mealCostComparison),
  'meal-cost-clear': () => { state.mealCostComparison = null; save({ priced: false }); },
  'dining-link':data=>diningLink(data.id), 'dining-unlink':async data=>{await api('restaurants/unlink',{provider:data.id});await diningStatus();},
  'restaurant-plan':()=>diningPlan(), 'restaurant-from-quote':data=>{
    const quote=restaurantView.findDiningQuote(dining.result,data.quote);
    if(quote)diningPlan(quote);else report('Refresh the restaurant quote before planning.');
  },
  'dining-checkout':data=>checkoutDining(restaurantView.findDiningQuote(dining.result,data.quote)),
  'dining-favorite':data=>{
    const row=diningMerchant(data.id);
    if(!row)return;
    const existing=state.restaurantFavorites.some(item=>item.provider+':'+item.id===data.id);
    if(existing)state.restaurantFavorites=state.restaurantFavorites.filter(item=>item.provider+':'+item.id!==data.id);
    else state.restaurantFavorites.push({id:row.id,provider:row.provider,name:row.name,address:row.address});
    save({priced:false});
  },
  'dining-unfavorite':data=>{
    state.restaurantFavorites=state.restaurantFavorites.filter(item=>item.provider+':'+item.id!==data.id);
    save({priced:false});
  },
  'dining-record':()=>editReceipt(null,{type:'restaurant'}),
  'refresh-recalls':loadRecalls,'recall-check':recallLabel,'refresh-savings':loadPromotions,
  'watch-add':()=>watchEditor(),'watch-edit':data=>watchEditor(state.watch.find(row=>row.id===data.id)),
  'watch-remove':data=>confirmAction('Remove price watch','Stop monitoring this product?','Remove watch',()=>{
    state.watch=state.watch.filter(row=>row.id!==data.id); save({priced:false});
  }),
  'check-watch':()=>checkWatched(),'watch-auto':()=>{
    state.watchAuto=!state.watchAuto;
    save({priced:false});
  },'clip-coupon':data=>{toggle(state.clipped,data.id);save({priced:false});},
  'product-search':arbitrarySearch,'route-checklist':routeChecklist,'print-route':printSections,
  'price-note-add':addPriceNote,
  'price-note-remove':data=>confirmAction('Remove observed price','Remove this entry from your price history?','Remove price',()=>{
    state.priceNotes=state.priceNotes.filter(note=>note.id!==data.id); save({priced:false});
  }),
  'bulk-settings':bulkSettings,'pantry-use':data=>pantryUse(state.pantry.find(row=>row.id===data.id)),
  'pantry-plan':planUseFirst,'pantry-replenish':replenishPantry,
  'receipt-photo':()=>imageEntry('Scan receipt','receipt','Use a clear photo of the entire receipt. The image is processed locally and is discarded when you close this page.'),
  'recipe-import':recipeImport,
  'recipe-paste':()=>editor('Paste recipe text',textBox('Recipe text','raw','','rows="10" required maxlength="36000"'),
    'Review recipe',data=>editRecipe(null,{...importRecipeText(data.get('raw')),slot:'Dinner'})),
  'recipe-photo':()=>imageEntry('Read a recipe photo','recipe','Only import a recipe you have permission to use. The photo stays on this device.'),
  'recipe-link':useRecipeLink,'suggest-menu':generateMenu,'price-menu-draft':priceMenuDraft,'menu-templates':menuTemplates,
  'menu-save':()=>editor('Save reusable menu',field('Menu name','name',view.weekLabel(weekKey),'required maxlength="100"'),'Save menu',data=>{
    const name=tidy(data.get('name'));
    if(!name) throw new Error('Enter a menu name.');
    state.menuTemplates.push({id:id(),name,meals:copyWeekMeals(currentWeek().meals)});modal.close();save({priced:false});
  }),
  'menu-apply':data=>{
    const menu=state.menuTemplates.find(row=>row.id===data.id);
    if(!menu)return;
    confirmAction('Add a reusable menu','Add this menu’s meals to the current week?','Add menu',()=>{
      currentWeek().meals.push(...copyWeekMeals(menu.meals));save();
    });
  },
  'menu-delete':data=>confirmAction('Delete a reusable menu','Remove this menu from your collection?','Delete menu',()=>{
    state.menuTemplates=state.menuTemplates.filter(row=>row.id!==data.id);save({priced:false});
  }),
  close: () => modal.close(), account: openAccount, signin: () => credentials(), register: () => credentials(true), signout,
  sync: flushAccount, 'refresh-integrations': loadIntegrations, 'edit-budget': editBudget,
  'receipt-add': () => editReceipt(), 'receipt-edit': data => editReceipt(state.receipts.find(row => row.id === data.id)),
  'receipt-remove': data => confirmAction('Delete receipt', 'Delete this receipt from spending and purchase history? Pantry stock remains recorded separately.',
    'Delete receipt', () => { state.receipts = state.receipts.filter(row => row.id !== data.id); save({ priced: false }); }),
  'import-guest': () => confirmAction('Import your local household', 'Copy the browser’s existing household into this new account?', 'Import household', () => {
    if (account.role !== 'owner' || account.version !== 0 || pendingSave || syncing) throw new Error('Guest plans can only be copied into an empty household you own.');
    replaceState(guestState(guestDefaults), account.defaults);
    save();
  }),
  location: editLocation, gps: (_, button) => gps(button), household, optimizer, menu: menuEntry,
  previous: () => weekChange(addDays(weekKey, -7)), current: () => weekChange(monday()),
  next: () => weekChange(addDays(weekKey, 7)), duplicate,
  'month-view':()=>showMonth(),'month-previous':()=>changeMonth(-1),'month-current':()=>{monthKey=dateKey(new Date()).slice(0,7)+'-01';showMonth(false);},
  'month-next':()=>changeMonth(1),'month-day':data=>openMonthDay(data.date),
  'example-menu': data => { modal.querySelector('textarea[name=menu]').value = data.menu; },
  'meal-add': data => chooseMeal(Number(data.day), data.slot),
  'meal-edit': data => {
    const meal=currentWeek().meals.find(meal=>meal.id===data.id);
    if(meal?.restaurant)diningPlan(null,meal);else if(meal)editMeal(meal);
  },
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
  print: () => window.print(), discover, prices: () => price(), instacart: handoff,
  'store-favorite': data => { toggle(state.preferred, data.id); save(); },
};
for (const type of ['grocery', 'recurring', 'pantry']) {
  handlers[type + '-add'] = () => editStock(type);
  handlers[type + '-edit'] = data => editStock(type, data.id);
}
const writeActions=new Set(['location','household','optimizer','menu','duplicate','meal-add','meal-edit','meal-remove','recipe-add',
  'recipe-edit','recipe-remove','recipe-import','recipe-paste','recipe-photo','recipe-link','favorite','stock-remove','restore-items',
  'save-list','saved-add','saved-delete','store-favorite','edit-budget','receipt-add','receipt-edit','receipt-photo',
  'receipt-remove','assign-shopper','resolve-request','suggest-menu','menu-save','menu-delete','menu-apply','pantry-use','pantry-replenish',
  'watch-add','watch-edit','watch-remove','watch-auto','clip-coupon','bulk-settings','restaurant-plan','restaurant-from-quote',
  'price-note-add','price-note-remove','kroger-store',
  'dining-favorite','dining-unfavorite','dining-record','meal-cost-compare','meal-cost-plan','meal-cost-clear']);
const mutatesHousehold=action=>writeActions.has(action)||/^(?:grocery|recurring|pantry)-(?:add|edit)$/.test(action);
document.addEventListener('click', async event => {
  const button = event.target.closest('[data-action]');
  if (!button || button.disabled) return;
  try {
    const dataset = button.dataset;
    if (account.email && restrictedMembers.includes(account.role) && mutatesHousehold(dataset.action)) {
      throw new Error('Your role cannot change household settings or records.');
    }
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
  if (target.dataset.image) { void acceptImage(target); return; }
  if (target.id === 'recall-query') { recallQuery=target.value; render(); $('#recall-query')?.focus(); return; }
  if (target.id === 'bulk-line') { state.bulkSettings.line=target.value; render(); $('#bulk-line')?.focus(); return; }
  if (target.id === 'budget-date') {
    if (validDate(target.value)) { receiptDay = target.value; render(); }
    $('#budget-date')?.focus({ preventScroll: true });
    return;
  }
  if (target.id === 'recipe-filter') recipeFilter = target.value;
  else if (target.id === 'favorite-filter') favoritesOnly = target.checked;
  else if (target.dataset.check === 'grocery') {
    const itemId=target.dataset.id;
    sharedCheck(target).then(()=>{[...main.querySelectorAll('[data-check=grocery]')].find(input=>input.dataset.id===itemId)?.focus({preventScroll:true});});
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
  loadDestination();
  main.focus();
  window.scrollTo(0, 0);
});
function loadDestination() {
  if (!canExplore()) return;
  if (['integrations','basket'].includes(route())) loadIntegrations();
  if (route()==='basket') loadKroger();
  if (route()==='safety') loadRecalls();
  if (route()==='savings'&&state.location) loadPromotions();
  if (route()==='cook-order') diningStatus();
}
function updateStatus() {
  if (!canExplore()) return;
  api('status').then(({ availability, ...status }) => {
    market.status = status;
    market.availability = availability;
    if (['basket', 'savings', 'warehouse'].includes(route())) render();
  }).catch(() => {
    market.status = { Retailers: 'Connection status unavailable' };
    if (route() === 'basket') render();
  });
}
render();
api('account').then(info => {
  activateAccount(info);
  updateStatus();
  loadDestination();
}).catch(() => {
  let storedGuestAccess = false;
  try {
    storedGuestAccess = (localStorage.getItem(guestAccessKey)
      ?? String(localStorage.getItem('mariselas-market.private') === 'false')) === 'true';
  } catch {}
  accountReady = true;
  account.guestAccess = storedGuestAccess;
  render();
  report('The market server is offline.');
});
window.addEventListener('online', () => { if (pendingSave) flushAccount(); });
window.addEventListener('beforeinstallprompt', event => event.preventDefault());
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/worker.js').catch(() => {});
setInterval(() => {
  const quotes = market.prices;
  if (route()==='cook-order' && dining.result) {
    const fresh=restaurantView.freshDiningQuotes(dining.result).length;
    if(dining.visibleQuotes!==fresh){dining.visibleQuotes=fresh;render();}
  }
  if (route() !== 'basket' || !quotes?.offers.length) return;
  const now = Date.now();
  const live = quotes.offers.filter(row => now - Date.parse(row.retrievedAt) <= 15 * 60_000);
  if (live.length === quotes.offers.length) return;
  for (const row of quotes.offers) if (!live.some(offer => offer.lineId === row.lineId)) quotes.coverage[row.lineId] = 'Quote expired';
  quotes.offers = live;
  if (!live.length) quotes.summary = 'The quotes have expired. Refresh live prices to compare baskets.';
  render();
}, 5_000);
