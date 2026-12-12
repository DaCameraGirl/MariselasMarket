import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { db, prepareStatement } from './database.mjs';
import { groceryList, planningServings } from '../public/domain.mjs';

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
    const family = db.prepare('SELECT owner, role FROM family_invites WHERE hash=? AND expires>? AND revoked=0').get(invite, Date.now());
    const usable = family ?? db.prepare('SELECT hash FROM invites WHERE hash=? AND expires>?').get(invite, Date.now());
    if (!usable || existing) throw err(400, 'This invitation cannot be used to create an account.');
    const salt = randomBytes(16).toString('hex');
    const digest = (await derive(password, salt, 64)).toString('hex');
    const id = randomUUID();
    db.exec('BEGIN IMMEDIATE');
    try {
      const consume = family ? 'DELETE FROM family_invites WHERE hash=? AND expires>? AND revoked=0' : 'DELETE FROM invites WHERE hash=? AND expires>?';
      if (!db.prepare(consume).run(invite, Date.now()).changes || member.get(email)) {
        throw err(400, 'This invitation cannot be used to create an account.');
      }
      if (family && db.prepare('SELECT count(*) total FROM family_links WHERE owner=?').get(family.owner).total >= 29) {
        throw err(409, 'This household has reached its member limit.');
      }
      db.prepare('INSERT INTO members(id,email,password) VALUES (?,?,?)').run(id, email, salt + ':' + digest);
      if (family) {
        db.prepare('INSERT INTO family_links VALUES (?,?,?)').run(id, family.owner, family.role);
        activity(family.owner, email, 'joined', 'Joined the household');
      }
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
const pantryStock = x => stock(x)
  && (x.storage === undefined || ['Pantry','Refrigerator','Freezer','Other'].includes(x.storage))
  && (x.expiration == null || dateKey(x.expiration))
  && (x.lowStock == null || Number.isFinite(x.lowStock) && x.lowStock >= 0)
  && (x.reorderQty == null || Number.isFinite(x.reorderQty) && x.reorderQty > 0 && x.reorderQty <= 100000)
  && (x.lot === undefined || text(x.lot) && x.lot.length <= 60);
const recipe = x => object(x) && text(x.id) && text(x.name) && text(x.slot) && Number.isFinite(x.baseServings)
  && x.baseServings > 0 && list(x.ingredients, stock)
  && (x.allergens === undefined || list(x.allergens, text)) && (x.dietary === undefined || list(x.dietary, text));
const meal = x => recipe(x) && Number.isInteger(x.day) && x.day >= 0 && x.day < 7
  && (x.servings == null || Number.isFinite(x.servings) && x.servings >= .25 && x.servings <= 100);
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
      && Object.values(week.overrides).every(value => object(value) && Number.isFinite(value.qty))
      && (week.assignments === undefined || object(week.assignments) && Object.entries(week.assignments).length <= 2000
        && Object.entries(week.assignments).every(([id,email]) => text(id) && id.length <= 500
          && text(email) && email.length <= 254)))
    && list(data.pantry, pantryStock) && list(data.recurring, stock) && list(data.favorites, text) && list(data.preferred, text)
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
  if (!roleCapabilities(current.role).editHousehold) throw err(403, 'Your household role cannot edit this document.');
  if (!Number.isSafeInteger(version) || version < 0 || !safeDocument(household)) {
    throw err(400, 'The household document is invalid.');
  }
  const update = db.prepare('UPDATE members SET household=?, version=version+1 WHERE id=? AND version=?')
    .run(JSON.stringify(household), current.ownerId, version);
  if (!update.changes) throw err(409, 'This household was updated in another session. Reload before saving again.');
  return { version: version + 1 };
}
const roles = ['admin','adult','restricted'];
const editableRoles = new Set(['owner','admin','adult','editor']);
const restrictedRoles = new Set(['restricted','shopper']);
export function roleCapabilities(role) {
  return {
    manageMembers: ['owner','admin'].includes(role),
    editHousehold: editableRoles.has(role),
    shopAssigned: role !== 'viewer',
    requestMeals: role !== 'viewer',
  };
}
const cleanText = (value, max) => text(value) ? value.trim().slice(0, max) : '';
function activity(owner, actor, action, detail) {
  db.prepare('INSERT INTO household_activity VALUES (?,?,?,?,?,?)')
    .run(randomUUID(), owner, cleanText(actor,254), cleanText(action,40), cleanText(detail,200), Date.now());
  db.prepare(`DELETE FROM household_activity WHERE owner=? AND id NOT IN
    (SELECT id FROM household_activity WHERE owner=? ORDER BY created DESC LIMIT 500)`).run(owner,owner);
}
function profile(row) {
  return { displayName: row.display_name ?? '', portion: row.portion ?? 1, diet: row.diet ?? '', allergies: row.allergies ?? '' };
}
export function familyMembers(current) {
  const rows = db.prepare(`SELECT members.id,members.email,'owner' role,member_profiles.display_name,member_profiles.portion,
      member_profiles.diet,member_profiles.allergies FROM members LEFT JOIN member_profiles ON member_profiles.member=members.id
      WHERE members.id=? UNION ALL
      SELECT members.id,members.email,family_links.role,member_profiles.display_name,member_profiles.portion,
      member_profiles.diet,member_profiles.allergies FROM family_links JOIN members ON members.id=family_links.member
      LEFT JOIN member_profiles ON member_profiles.member=members.id WHERE owner=? ORDER BY email`).all(current.ownerId,current.ownerId);
  return rows.map(row => ({ email:row.email, role:row.role, profile:profile(row), self:row.id===current.id }));
}
export function familyInvite(current, role) {
  if (!roleCapabilities(current.role).manageMembers || !roles.includes(role) || current.role !== 'owner' && role === 'admin') {
    throw err(403, 'Your household role cannot create this invitation.');
  }
  if (familyMembers(current).length >= 30) throw err(409, 'This household has reached its member limit.');
  db.prepare('DELETE FROM family_invites WHERE expires<=?').run(Date.now());
  const token = secret();
  const created=Date.now(), tokenHash=hash(token);
  db.prepare('INSERT INTO family_invites VALUES (?,?,?,?,?,0)').run(tokenHash, current.ownerId, role, created + 24 * 60 * 60_000, created);
  activity(current.ownerId,current.email,'invited','Created a '+role+' invitation');
  return { token, id:tokenHash, expiresInHours: 24 };
}
export function familyInvitations(current) {
  if (!roleCapabilities(current.role).manageMembers) throw err(403,'Your household role cannot view invitations.');
  return db.prepare(`SELECT hash id,role,created,expires FROM family_invites
    WHERE owner=? AND revoked=0 AND expires>? ORDER BY created DESC`).all(current.ownerId,Date.now());
}
export function revokeFamilyInvite(current,id) {
  if (!roleCapabilities(current.role).manageMembers || !text(id) || !/^[a-f0-9]{64}$/.test(id)) throw err(403,'Your household role cannot revoke this invitation.');
  const changed=db.prepare('UPDATE family_invites SET revoked=1 WHERE hash=? AND owner=? AND revoked=0').run(id,current.ownerId).changes;
  if(!changed) throw err(404,'Invitation was not found.');
  activity(current.ownerId,current.email,'invitation-revoked','Revoked a household invitation');
  return {revoked:true};
}
export function manageFamily(current, email, role) {
  if (!roleCapabilities(current.role).manageMembers) throw err(403, 'Your household role cannot change permissions.');
  if (!text(email) || !roles.includes(role) && role !== 'remove') throw err(400, 'Choose a member and role.');
  const row = db.prepare('SELECT member,role FROM family_links JOIN members ON members.id=member WHERE owner=? AND members.email=?')
    .get(current.ownerId, email);
  if (!row) throw err(404, 'Household member was not found.');
  if(current.role!=='owner'&&(row.role==='admin'||role==='admin')) throw err(403,'Only the household owner can manage administrators.');
  if (role === 'remove') {
    removeMemberData(current.ownerId,email);
    db.prepare('DELETE FROM family_links WHERE member=?').run(row.member);
    db.prepare('DELETE FROM sessions WHERE member=?').run(row.member);
  } else db.prepare('UPDATE family_links SET role=? WHERE member=?').run(role, row.member);
  activity(current.ownerId,current.email,role==='remove'?'member-removed':'role-changed',
    role==='remove'?'Removed a household member':'Changed '+email+' to '+role);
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
  const members=familyMembers(current);
  return patchFamily(current, document => {
    const week = document.weeks[body.week];
    if (!week) throw err(404, 'The shared shopping week is not saved yet.');
    const servings=planningServings(document.household.size,members);
    const meals = week.meals.filter(meal=>!meal.review).map(meal=>({...meal,servings:meal.servings ?? servings}));
    const today = new Date().toISOString().slice(0,10);
    const items = groceryList(meals.filter(meal=>!meal.restaurant), document.pantry.filter(item=>!item.expiration||item.expiration>=today),
      [...week.manual, ...document.recurring]);
    if (!items.some(item=>item.id===body.id && week.overrides[item.id]?.qty!==0) && !Object.hasOwn(week.checked,body.id)) {
      throw err(404, 'This item is no longer on the shared list.');
    }
    const assigned = week.assignments?.[body.id];
    if (restrictedRoles.has(current.role) && assigned !== current.email) throw err(403, 'Restricted members can check only items assigned to them.');
    week.checked[body.id] = body.checked;
    activity(current.ownerId,current.email,body.checked?'item-completed':'item-reopened',cleanText(body.id.split('|')[0],80));
  });
}
export function assignShopping(current,body) {
  if(!editableRoles.has(current.role)) throw err(403,'Your household role cannot assign shopping items.');
  if(!dateKey(body.week)||!text(body.id)||!body.id||body.id.length>500||body.assignee!==''&&!text(body.assignee)) throw err(400,'The shopping assignment is invalid.');
  const assignee=cleanText(body.assignee,254);
  if(assignee&&!familyMembers(current).some(row=>row.email===assignee&&row.role!=='viewer')) throw err(400,'Choose an active household shopper.');
  return patchFamily(current,document=>{
    const week=document.weeks[body.week];
    if(!week) throw err(404,'The shared shopping week is not saved yet.');
    week.assignments??={};
    if(assignee) week.assignments[body.id]=assignee; else delete week.assignments[body.id];
    activity(current.ownerId,current.email,'item-assigned',assignee?'Assigned '+cleanText(body.id.split('|')[0],80)+' to '+assignee:'Cleared an item assignment');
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
    activity(current.ownerId,current.email,'meal-requested','Requested '+name);
  });
}
export function updateMemberProfile(current,body) {
  const email=cleanText(body.email,254)||current.email;
  const target=familyMembers(current).find(row=>row.email===email);
  if(!target||email!==current.email&&!roleCapabilities(current.role).manageMembers) throw err(403,'You can update only your own household profile.');
  const displayName=cleanText(body.displayName,60), diet=cleanText(body.diet,100), allergies=cleanText(body.allergies,300);
  const portion=Number(body.portion);
  if(!displayName||!Number.isFinite(portion)||portion<0.25||portion>3) throw err(400,'Enter a name and a portion between 0.25 and 3.');
  const targetId=db.prepare(`SELECT members.id FROM members LEFT JOIN family_links ON family_links.member=members.id
    WHERE members.email=? AND (members.id=? OR family_links.owner=?)`).get(email,current.ownerId,current.ownerId)?.id;
  if(!targetId) throw err(404,'Household member was not found.');
  db.prepare(`INSERT INTO member_profiles(member,display_name,portion,diet,allergies,updated) VALUES (?,?,?,?,?,?)
    ON CONFLICT(member) DO UPDATE SET display_name=excluded.display_name,portion=excluded.portion,diet=excluded.diet,
    allergies=excluded.allergies,updated=excluded.updated`).run(targetId,displayName,portion,diet,allergies,Date.now());
  activity(current.ownerId,current.email,'profile-updated','Updated '+displayName+' profile');
  return familyMembers(current);
}
export function householdActivity(current) {
  return db.prepare('SELECT actor,action,detail,created FROM household_activity WHERE owner=? ORDER BY created DESC LIMIT 100').all(current.ownerId);
}
export function exportHouseholdData(current) {
  const owner=db.prepare('SELECT household,version FROM members WHERE id=?').get(current.ownerId);
  return { exportedAt:new Date().toISOString(), version:owner.version, household:owner.household?JSON.parse(owner.household):null,
    members:familyMembers(current).map(({self,...member})=>member), activity:householdActivity(current) };
}
function sharedItems(document,weekKey,servings=document.household.size) {
  const week=document.weeks?.[weekKey];
  if(!week) throw err(404,'This shared grocery list is no longer available.');
  const meals=week.meals.filter(meal=>!meal.review).map(meal=>({...meal,servings:meal.servings??servings}));
  const today=new Date().toISOString().slice(0,10);
  return groceryList(meals.filter(meal=>!meal.restaurant),document.pantry.filter(item=>!item.expiration||item.expiration>=today),
    [...week.manual,...document.recurring]).map(item=>({name:item.name,qty:item.qty,unit:item.unit,category:item.category,checked:Boolean(week.checked[item.id])}));
}
export function createListShare(current,body) {
  if(!editableRoles.has(current.role)||!dateKey(body.week)) throw err(403,'Your household role cannot share this grocery list.');
  const latest=db.prepare('SELECT household FROM members WHERE id=?').get(current.ownerId);
  if(!latest?.household) throw err(409,'Save the household before sharing a list.');
  const document=JSON.parse(latest.household);
  sharedItems(document,body.week,planningServings(document.household.size,familyMembers(current)));
  const hours=[1,24,168].includes(Number(body.hours))?Number(body.hours):24;
  db.prepare('DELETE FROM family_list_shares WHERE owner=? AND expires<=?').run(current.ownerId,Date.now());
  if(db.prepare('SELECT count(*) total FROM family_list_shares WHERE owner=? AND revoked=0').get(current.ownerId).total>=50) {
    throw err(409,'Revoke an older grocery list link before creating another.');
  }
  const token=secret(),created=Date.now();
  db.prepare('INSERT INTO family_list_shares VALUES (?,?,?,?,?,0)').run(hash(token),current.ownerId,body.week,created,created+hours*60*60_000);
  activity(current.ownerId,current.email,'list-shared','Created a grocery list link');
  return {id:hash(token),path:'/shared-list/'+token,expires:created+hours*60*60_000};
}
export function listShares(current) {
  return db.prepare('SELECT hash id,week,created,expires FROM family_list_shares WHERE owner=? AND revoked=0 AND expires>? ORDER BY created DESC')
    .all(current.ownerId,Date.now());
}
export function revokeListShare(current,id) {
  if(!editableRoles.has(current.role)||!text(id)||!/^[a-f0-9]{64}$/.test(id)) throw err(403,'Your household role cannot revoke this link.');
  const changed=db.prepare('UPDATE family_list_shares SET revoked=1 WHERE hash=? AND owner=? AND revoked=0').run(id,current.ownerId).changes;
  if(!changed) throw err(404,'Shared list link was not found.');
  activity(current.ownerId,current.email,'list-revoked','Revoked a grocery list link');
  return {revoked:true};
}
export function openListShare(token) {
  if(!text(token)||!/^[-\w]{43}$/.test(token)) return null;
  const row=db.prepare(`SELECT family_list_shares.week,members.id owner,members.household FROM family_list_shares JOIN members ON members.id=owner
    WHERE hash=? AND revoked=0 AND expires>?`).get(hash(token),Date.now());
  if(!row?.household) return null;
  const document=JSON.parse(row.household);
  const profiles=db.prepare(`SELECT members.email,member_profiles.display_name,member_profiles.portion FROM members
    LEFT JOIN member_profiles ON member_profiles.member=members.id WHERE members.id=? UNION ALL
    SELECT members.email,member_profiles.display_name,member_profiles.portion FROM family_links JOIN members ON members.id=family_links.member
    LEFT JOIN member_profiles ON member_profiles.member=members.id WHERE family_links.owner=?`).all(row.owner,row.owner)
    .map(member=>({profile:profile(member)}));
  return {week:row.week,household:cleanText(document.household?.name,80)||'Shared household',
    items:sharedItems(document,row.week,planningServings(document.household.size,profiles))};
}
function removeMemberData(ownerId,email) {
  const latest=db.prepare('SELECT household,version FROM members WHERE id=?').get(ownerId);
  if(latest?.household){
    const document=JSON.parse(latest.household);
    for(const week of Object.values(document.weeks??{})) for(const [id,assigned] of Object.entries(week.assignments??{})) {
      if(assigned===email) delete week.assignments[id];
    }
    document.mealRequests=(document.mealRequests??[]).filter(row=>row.requester!==email);
    db.prepare('UPDATE members SET household=?,version=version+1 WHERE id=? AND version=?')
      .run(JSON.stringify(document),ownerId,latest.version);
  }
  db.prepare("UPDATE household_activity SET actor=CASE WHEN actor=? THEN 'Former household member' ELSE actor END,detail=replace(detail,?,'a former household member') WHERE owner=? AND (actor=? OR instr(detail,?)>0)")
    .run(email,email,ownerId,email,email);
}
export async function deleteAccount(current, res, body) {
  const actor = db.prepare('SELECT password FROM members WHERE id=?').get(current.id);
  const [salt, digest] = actor.password.split(':');
  if (!text(body.password) || body.password.length > 128
    || !timingSafeEqual(await derive(body.password, salt, 64), Buffer.from(digest, 'hex'))) {
    throw err(401, 'Password is incorrect.');
  }
  if(current.id!==current.ownerId) removeMemberData(current.ownerId,current.email);
  db.prepare('DELETE FROM members WHERE id=?').run(current.id);
  setCookie(res, '', 0);
  return { deleted: true };
}
