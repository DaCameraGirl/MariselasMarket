import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { db, prepareStatement } from './database.mjs';
import { groceryList } from '../public/domain.mjs';

const scryptAsync = promisify(scrypt);
const derive = (password, salt, keyLength) => scryptAsync(password, salt, keyLength, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
const hash = value => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const secure = process.env.MARKET_SECURE_COOKIES === 'true';
export const privateMode = process.env.MARKET_REQUIRE_ACCOUNT === 'true';
export const guestAccess = !privateMode || process.env.MARKET_ALLOW_GUESTS === 'true';
const defaults = process.env.MARKET_EDITION === 'standard' ? { name: '', size: 4, diet: '', allergies: '' }
  : { name: 'Marisela’s household', size: 7, diet: '', allergies: '' };
const cookie = secure ? '__Host-market_session' : 'market_session';
const sessionLifetime = 24 * 60 * 60;
const rememberedLifetime = 30 * sessionLifetime;
const err = (status, message) => Object.assign(new Error(message), { status });
const member = prepareStatement('SELECT id, email, password FROM members WHERE email=?');
const sessionRecord = prepareStatement(`SELECT actor.id, actor.email, owner.id ownerId, owner.household, owner.version,
  COALESCE(family_links.role,'owner') role
  FROM sessions JOIN members actor ON actor.id=sessions.member
  LEFT JOIN family_links ON family_links.member=actor.id
  JOIN members owner ON owner.id=COALESCE(family_links.owner,actor.id)
  WHERE sessions.hash=? AND sessions.expires>?`);

export function createInvite() {
  const token = secret();
  db.prepare('DELETE FROM invites WHERE expires<=?').run(Date.now());
  db.prepare('INSERT INTO invites VALUES (?,?)').run(hash(token), Date.now() + 24 * 60 * 60_000);
  return token;
}
export function session(req) {
  const token = (req.headers.cookie ?? '').split(/;\s*/).find(part => part.startsWith(cookie + '='))?.slice(cookie.length + 1);
  if (!token || !/^[\w-]{43}$/.test(token)) return null;
  const row = sessionRecord.get(hash(token), Date.now());
  return row ? { ...row, hash: hash(token) } : null;
}
function setCookie(res, token, age) {
  res.setHeader('Set-Cookie', cookie + '=' + token + '; Path=/; HttpOnly; SameSite=Lax'
    + (age === undefined ? '' : '; Max-Age=' + age) + (secure ? '; Secure' : ''));
}
function login(res, memberId, previous, remember) {
  db.prepare('DELETE FROM sessions WHERE expires<=? OR hash=?').run(Date.now(), previous?.hash ?? '');
  const token = secret();
  const lifetime = remember ? rememberedLifetime : sessionLifetime;
  db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(hash(token), memberId, Date.now() + lifetime * 1000);
  setCookie(res, token, remember ? lifetime : undefined);
}
export function logout(req, res) {
  const current = session(req);
  if (current) db.prepare('DELETE FROM sessions WHERE hash=?').run(current.hash);
  setCookie(res, '', 0);
}
export async function authenticate(req, res, body, register = false) {
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || password.length < 12 || password.length > 128) {
    throw err(400, 'Enter a valid email and a password of 12–128 characters.');
  }
  const existing = member.get(email);
  const remember = body.remember === true;
  if (register) {
    const invite = typeof body.invite === 'string' && /^[\w-]{43}$/.test(body.invite) ? hash(body.invite) : '';
    const family = db.prepare('SELECT owner, role FROM family_invites WHERE hash=? AND expires>?').get(invite, Date.now());
    const usable = family ?? db.prepare('SELECT hash FROM invites WHERE hash=? AND expires>?').get(invite, Date.now());
    if (!usable || existing) throw err(400, 'This invitation cannot be used to create an account.');
    const salt = randomBytes(16).toString('hex');
    const digest = (await derive(password, salt, 64)).toString('hex');
    const id = randomUUID();
    db.exec('BEGIN IMMEDIATE');
    try {
      const consume = family ? 'DELETE FROM family_invites WHERE hash=? AND expires>?' : 'DELETE FROM invites WHERE hash=? AND expires>?';
      if (!db.prepare(consume).run(invite, Date.now()).changes || member.get(email)) {
        throw err(400, 'This invitation cannot be used to create an account.');
      }
      if (family && db.prepare('SELECT count(*) total FROM family_links WHERE owner=?').get(family.owner).total >= 29) {
        throw err(409, 'This household has reached its member limit.');
      }
      db.prepare('INSERT INTO members(id,email,password) VALUES (?,?,?)').run(id, email, salt + ':' + digest);
      if (family) db.prepare('INSERT INTO family_links VALUES (?,?,?)').run(id, family.owner, family.role);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    login(res, id, session(req), remember);
    return loadAccount(id);
  }
  const [salt, valid] = existing?.password.split(':') ?? ['00000000000000000000000000000000', '0'.repeat(128)];
  if (!timingSafeEqual(await derive(password, salt, 64), Buffer.from(valid, 'hex')) || !existing) {
    throw err(401, 'Email or password is incorrect.');
  }
  login(res, existing.id, session(req), remember);
  return loadAccount(existing.id);
}

function loadAccount(actor) {
  return accountInfo(db.prepare(`SELECT actor.email, owner.household, owner.version, COALESCE(family_links.role,'owner') role
    FROM members actor LEFT JOIN family_links ON family_links.member=actor.id
    JOIN members owner ON owner.id=COALESCE(family_links.owner,actor.id) WHERE actor.id=?`).get(actor));
}
export function accountInfo(current) {
  return current ? { email: current.email, version: current.version, role: current.role,
    publisher: current.role === 'owner' && Boolean(process.env.MARKET_PUBLISHER_EMAIL)
      && current.email.toLowerCase() === process.env.MARKET_PUBLISHER_EMAIL.toLowerCase(),
    household: current.household ? JSON.parse(current.household) : null, privateMode, guestAccess, defaults }
    : { email: null, privateMode, guestAccess, ...(privateMode ? {} : { defaults }) };
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string';
const cents = value => Number.isSafeInteger(value) && value >= 0 && value <= 100_000_000;
const dateKey = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const list = (value, check) => Array.isArray(value) && value.length <= 2000 && value.every(check);
const stockSource = x => x === undefined || object(x) && text(x.provider) && x.provider.length <= 100
  && text(x.store) && x.store.length <= 150 && text(x.productId) && x.productId.length <= 100
  && text(x.retrievedAt) && Number.isFinite(Date.parse(x.retrievedAt));
const stock = x => object(x) && text(x.name) && text(x.unit) && text(x.category) && Number.isFinite(x.qty) && x.qty >= 0
  && stockSource(x.source);
const recipe = x => object(x) && text(x.id) && text(x.name) && text(x.slot) && Number.isFinite(x.baseServings)
  && x.baseServings > 0 && list(x.ingredients, stock)
  && (x.allergens === undefined || list(x.allergens, text)) && (x.dietary === undefined || list(x.dietary, text));
const meal = x => recipe(x) && Number.isInteger(x.day) && x.day >= 0 && x.day < 7;
const optionalList = (x, check) => x === undefined || list(x, check);
const retailerStores = x => x === undefined || object(x) && Object.keys(x).length <= 20
  && Object.entries(x).every(([provider, store]) => /^[a-z0-9-]{1,40}$/.test(provider)
    && object(store) && typeof store.id === 'string' && /^[\w:-]{1,100}$/.test(store.id)
    && text(store.name) && store.name.length > 0 && store.name.length <= 120
    && text(store.address) && store.address.length <= 240
    && (store.zip === undefined || typeof store.zip === 'string' && /^\d{5}(?:-\d{4})?$/.test(store.zip)));
function safeDocument(data) {
  const profile = data?.household;
  const comparison = data?.mealCostComparison;
  return object(data) && object(profile) && Number.isInteger(profile.size) && profile.size >= 1 && profile.size <= 100
    && text(profile.diet) && text(profile.allergies) && (profile.name === undefined || text(profile.name))
    && (data.location == null || object(data.location) && text(data.location.city) && text(data.location.state)
      && typeof data.location.zip === 'string' && /^\d{5}$/.test(data.location.zip))
    && Number.isInteger(data.radius) && data.radius >= 1 && data.radius <= 100
    && Number.isInteger(data.maxStops) && data.maxStops >= 1 && data.maxStops <= 5
    && cents(data.stopCost) && ['mileCents','pickupFeeCents','deliveryFeeCents'].every(key => data[key] == null || cents(data[key]))
    && optionalList(data.memberships, text)
    && object(data.weeks) && Object.entries(data.weeks).every(([key, week]) => dateKey(key) && object(week) && list(week.meals, meal)
      && list(week.manual, stock) && object(week.checked) && object(week.overrides)
      && Object.values(week.overrides).every(value => object(value) && Number.isFinite(value.qty)))
    && list(data.pantry, stock) && list(data.recurring, stock) && list(data.favorites, text) && list(data.preferred, text)
    && retailerStores(data.retailerStores)
    && list(data.saved, x => object(x) && text(x.name) && list(x.items, stock) && object(x.checked))
    && list(data.custom, recipe)
    && optionalList(data.receipts, x => object(x) && text(x.id) && dateKey(x.date) && text(x.store)
      && cents(x.total) && list(x.items, stock))
    && (data.budgets === undefined || object(data.budgets) && ['week', 'month'].every(key =>
      object(data.budgets[key]) && Object.values(data.budgets[key]).every(cents))
      && (data.budgets.year === undefined || object(data.budgets.year) && Object.values(data.budgets.year).every(cents)))
    && optionalList(data.consumption, row=>stock({...row, category:'Other'}) && dateKey(row.date))
    && optionalList(data.mealRequests, row=>object(row) && text(row.id) && text(row.name) && text(row.requester) && dateKey(row.week))
    && optionalList(data.menuTemplates, row=>object(row) && text(row.id) && text(row.name) && list(row.meals,meal))
    && optionalList(data.watch, row=>stock(row) && text(row.id) && (row.target===null || cents(row.target)))
    && optionalList(data.priceNotes, row=>object(row) && text(row.id) && text(row.lineId)
      && text(row.itemName) && text(row.productName) && text(row.size)
      && ['walmart','winn-dixie','publix','kroger'].includes(row.retailer)
      && text(row.store) && /^\d{5}$/.test(row.zip)
      && ['Shelf','Online','Pickup','Delivery'].includes(row.method)
      && cents(row.priceCents) && row.priceCents > 0
      && text(row.observedAt) && Number.isFinite(Date.parse(row.observedAt))
      && (row.sourceUrl === '' || text(row.sourceUrl) && /^https:\/\//.test(row.sourceUrl)))
    && (comparison == null || object(comparison) && text(comparison.name) && comparison.name.trim().length > 0
      && comparison.name.length <= 100 && Number.isInteger(comparison.portions) && comparison.portions >= 1
      && comparison.portions <= 100 && cents(comparison.cook) && cents(comparison.order))
    && optionalList(data.clipped,text);
}
export function updateAccount(current, { household, version }) {
  if (!['owner', 'editor'].includes(current.role)) throw err(403, 'Your household role cannot edit this document.');
  if (!Number.isSafeInteger(version) || version < 0 || !safeDocument(household)) {
    throw err(400, 'The household document is invalid.');
  }
  const update = db.prepare('UPDATE members SET household=?, version=version+1 WHERE id=? AND version=?')
    .run(JSON.stringify(household), current.ownerId, version);
  if (!update.changes) throw err(409, 'This household was updated in another session. Reload before saving again.');
  return { version: version + 1 };
}
const roles = ['editor','shopper','viewer'];
export function familyMembers(current) {
  const account = db.prepare('SELECT email FROM members WHERE id=?').get(current.ownerId);
  return [{ email: account.email, role: 'owner' },
    ...db.prepare('SELECT members.email, role FROM family_links JOIN members ON members.id=member WHERE owner=? ORDER BY email')
      .all(current.ownerId)];
}
export function familyInvite(current, role) {
  if (current.role !== 'owner' || !roles.includes(role)) throw err(403, 'Only the household owner can invite members.');
  if (familyMembers(current).length >= 30) throw err(409, 'This household has reached its member limit.');
  db.prepare('DELETE FROM family_invites WHERE expires<=?').run(Date.now());
  const token = secret();
  db.prepare('INSERT INTO family_invites VALUES (?,?,?,?)').run(hash(token), current.id, role, Date.now() + 24 * 60 * 60_000);
  return { token, expiresInHours: 24 };
}
export function manageFamily(current, email, role) {
  if (current.role !== 'owner') throw err(403, 'Only the household owner can change permissions.');
  if (!text(email) || !roles.includes(role) && role !== 'remove') throw err(400, 'Choose a member and role.');
  const row = db.prepare('SELECT member FROM family_links JOIN members ON members.id=member WHERE owner=? AND members.email=?')
    .get(current.id, email);
  if (!row) throw err(404, 'Household member was not found.');
  if (role === 'remove') {
    db.prepare('DELETE FROM family_links WHERE member=?').run(row.member);
    db.prepare('DELETE FROM sessions WHERE member=?').run(row.member);
  } else db.prepare('UPDATE family_links SET role=? WHERE member=?').run(role, row.member);
  return familyMembers(current);
}
function patchFamily(current, mutate) {
  const latest = db.prepare('SELECT household,version FROM members WHERE id=?').get(current.ownerId);
  if (!latest?.household) throw err(409, 'Ask the owner to save the household profile before collaborating.');
  const document = JSON.parse(latest.household);
  mutate(document);
  db.prepare('UPDATE members SET household=?,version=version+1 WHERE id=? AND version=?')
    .run(JSON.stringify(document), current.ownerId, latest.version);
  return loadAccount(current.id);
}
export function sharedChecklist(current, body) {
  if (current.role === 'viewer') throw err(403, 'Viewers cannot check shopping items.');
  if (!dateKey(body.week) || !text(body.id) || !body.id || body.id.length > 500 || !body.id.includes('|')
    || typeof body.checked !== 'boolean') throw err(400, 'The checklist change is invalid.');
  return patchFamily(current, document => {
    const week = document.weeks[body.week];
    if (!week) throw err(404, 'The shared shopping week is not saved yet.');
    const meals = week.meals.filter(meal=>!meal.review).map(meal=>({...meal,servings:meal.servings ?? document.household.size}));
    const today = new Date().toISOString().slice(0,10);
    const items = groceryList(meals.filter(meal=>!meal.restaurant), document.pantry.filter(item=>!item.expiration||item.expiration>=today),
      [...week.manual, ...document.recurring]);
    if (!items.some(item=>item.id===body.id && week.overrides[item.id]?.qty!==0) && !Object.hasOwn(week.checked,body.id)) {
      throw err(404, 'This item is no longer on the shared list.');
    }
    const assigned = week.assignments?.[body.id];
    if (current.role === 'shopper' && assigned && assigned !== current.email) throw err(403, 'This item is assigned to another shopper.');
    week.checked[body.id] = body.checked;
  });
}
export function mealRequest(current, body) {
  if (current.role === 'viewer') throw err(403, 'Viewers cannot send meal requests.');
  const name = text(body.name) ? body.name.trim().slice(0,100) : '';
  if (!name || !dateKey(body.week)) throw err(400, 'Enter a meal and a week.');
  return patchFamily(current, document => {
    document.mealRequests ??= [];
    if (document.mealRequests.length >= 100) throw err(409, 'Resolve a meal request before adding another.');
    document.mealRequests.push({ id: randomUUID(), requester: current.email, name, week: body.week });
  });
}
export async function deleteAccount(current, res, body) {
  const actor = db.prepare('SELECT password FROM members WHERE id=?').get(current.id);
  const [salt, digest] = actor.password.split(':');
  if (!text(body.password) || body.password.length > 128
    || !timingSafeEqual(await derive(body.password, salt, 64), Buffer.from(digest, 'hex'))) {
    throw err(401, 'Password is incorrect.');
  }
  db.prepare('DELETE FROM members WHERE id=?').run(current.id);
  setCookie(res, '', 0);
  return { deleted: true };
}
