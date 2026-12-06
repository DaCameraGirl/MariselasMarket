import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { db } from './database.mjs';

const scryptAsync = promisify(scrypt);
const derive = (password, salt, keyLength) => scryptAsync(password, salt, keyLength, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
const hash = value => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const secure = process.env.MARKET_SECURE_COOKIES === 'true';
export const privateMode = process.env.MARKET_REQUIRE_ACCOUNT === 'true';
const defaults = process.env.MARKET_EDITION === 'standard' ? { name: '', size: 4, diet: '', allergies: '' }
  : { name: 'Marisela’s household', size: 7, diet: '', allergies: '' };
const cookie = secure ? '__Host-market_session' : 'market_session';
const lifetime = 7 * 24 * 60 * 60;
const err = (status, message) => Object.assign(new Error(message), { status });
const member = db.prepare('SELECT id, email, password FROM members WHERE email=?');
const sessionRecord = db.prepare(`SELECT members.id, members.email, members.household, members.version
  FROM sessions JOIN members ON members.id=sessions.member WHERE sessions.hash=? AND sessions.expires>?`);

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
  res.setHeader('Set-Cookie', cookie + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age + (secure ? '; Secure' : ''));
}
function login(res, memberId, previous) {
  db.prepare('DELETE FROM sessions WHERE expires<=? OR hash=?').run(Date.now(), previous?.hash ?? '');
  const token = secret();
  db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(hash(token), memberId, Date.now() + lifetime * 1000);
  setCookie(res, token, lifetime);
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
  if (register) {
    const invite = typeof body.invite === 'string' && /^[\w-]{43}$/.test(body.invite) ? hash(body.invite) : '';
    const usable = db.prepare('SELECT hash FROM invites WHERE hash=? AND expires>?').get(invite, Date.now());
    if (!usable || existing) throw err(400, 'This invitation cannot be used to create an account.');
    const salt = randomBytes(16).toString('hex');
    const digest = (await derive(password, salt, 64)).toString('hex');
    const id = randomUUID();
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!db.prepare('DELETE FROM invites WHERE hash=? AND expires>?').run(invite, Date.now()).changes || member.get(email)) {
        throw err(400, 'This invitation cannot be used to create an account.');
      }
      db.prepare('INSERT INTO members(id,email,password) VALUES (?,?,?)').run(id, email, salt + ':' + digest);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    login(res, id, session(req));
    return { email, version: 0, household: null, defaults, privateMode };
  }
  const [salt, valid] = existing?.password.split(':') ?? ['00000000000000000000000000000000', '0'.repeat(128)];
  if (!timingSafeEqual(await derive(password, salt, 64), Buffer.from(valid, 'hex')) || !existing) {
    throw err(401, 'Email or password is incorrect.');
  }
  login(res, existing.id, session(req));
  const row = db.prepare('SELECT household, version FROM members WHERE id=?').get(existing.id);
  return { email, version: row.version, household: row.household ? JSON.parse(row.household) : null, defaults, privateMode };
}

export function accountInfo(current) {
  return current ? { email: current.email, version: current.version,
    household: current.household ? JSON.parse(current.household) : null, privateMode, defaults } : { email: null, privateMode, defaults };
}

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string';
const cents = value => Number.isSafeInteger(value) && value >= 0 && value <= 100_000_000;
const dateKey = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
const list = (value, check) => Array.isArray(value) && value.length <= 2000 && value.every(check);
const stock = x => object(x) && text(x.name) && text(x.unit) && text(x.category) && Number.isFinite(x.qty) && x.qty >= 0;
const recipe = x => object(x) && text(x.id) && text(x.name) && text(x.slot) && Number.isFinite(x.baseServings)
  && x.baseServings > 0 && list(x.ingredients, stock)
  && (x.allergens === undefined || list(x.allergens, text)) && (x.dietary === undefined || list(x.dietary, text));
const meal = x => recipe(x) && Number.isInteger(x.day) && x.day >= 0 && x.day < 7;
const optionalList = (x, check) => x === undefined || list(x, check);
function safeDocument(data) {
  const profile = data?.household;
  return object(data) && object(profile) && Number.isInteger(profile.size) && profile.size >= 1 && profile.size <= 100
    && text(profile.diet) && text(profile.allergies) && (profile.name === undefined || text(profile.name))
    && (data.location == null || object(data.location) && text(data.location.city) && text(data.location.state)
      && typeof data.location.zip === 'string' && /^\d{5}$/.test(data.location.zip))
    && Number.isInteger(data.radius) && data.radius >= 1 && data.radius <= 100
    && Number.isInteger(data.maxStops) && data.maxStops >= 1 && data.maxStops <= 3
    && cents(data.stopCost) && ['mileCents','pickupFeeCents','deliveryFeeCents'].every(key => data[key] == null || cents(data[key]))
    && optionalList(data.memberships, text)
    && object(data.weeks) && Object.entries(data.weeks).every(([key, week]) => dateKey(key) && object(week) && list(week.meals, meal)
      && list(week.manual, stock) && object(week.checked) && object(week.overrides)
      && Object.values(week.overrides).every(value => object(value) && Number.isFinite(value.qty)))
    && list(data.pantry, stock) && list(data.recurring, stock) && list(data.favorites, text) && list(data.preferred, text)
    && list(data.saved, x => object(x) && text(x.name) && list(x.items, stock) && object(x.checked))
    && list(data.custom, recipe)
    && optionalList(data.receipts, x => object(x) && text(x.id) && dateKey(x.date) && text(x.store)
      && cents(x.total) && list(x.items, stock))
    && (data.budgets === undefined || object(data.budgets) && ['week', 'month'].every(key =>
      object(data.budgets[key]) && Object.values(data.budgets[key]).every(cents)));
}
export function updateAccount(current, { household, version }) {
  if (!Number.isSafeInteger(version) || version < 0 || !safeDocument(household)) {
    throw err(400, 'The household document is invalid.');
  }
  const update = db.prepare('UPDATE members SET household=?, version=version+1 WHERE id=? AND version=?')
    .run(JSON.stringify(household), current.id, version);
  if (!update.changes) throw err(409, 'This household was updated in another session. Reload before saving again.');
  return { version: version + 1 };
}
