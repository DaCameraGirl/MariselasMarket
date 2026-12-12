import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const requestDatabase = new AsyncLocalStorage();
let localDatabase;

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
  PRAGMA foreign_keys=ON;
  PRAGMA journal_mode=WAL;
  PRAGMA busy_timeout=3000;
  CREATE TABLE IF NOT EXISTS members (
    id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL,
    household TEXT, version INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS sessions (
    hash TEXT PRIMARY KEY, member TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    expires INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);
  CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS family_links (
    member TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
    owner TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('admin','adult','restricted','editor','shopper','viewer'))
  );
  CREATE INDEX IF NOT EXISTS family_owner ON family_links(owner);
  CREATE TABLE IF NOT EXISTS family_invites (
    hash TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('admin','adult','restricted','editor','shopper','viewer')), expires INTEGER NOT NULL,
    created INTEGER NOT NULL DEFAULT 0, revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0,1))
  );
  CREATE TABLE IF NOT EXISTS member_profiles (
    member TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL DEFAULT '', portion REAL NOT NULL DEFAULT 1,
    diet TEXT NOT NULL DEFAULT '', allergies TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS household_activity (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL, created INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS household_activity_owner ON household_activity(owner,created DESC);
  CREATE TABLE IF NOT EXISTS family_list_shares (
    hash TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    week TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0,1))
  );
  CREATE INDEX IF NOT EXISTS family_list_shares_owner ON family_list_shares(owner,created DESC);
  CREATE TABLE IF NOT EXISTS restaurant_oauth (
    hash TEXT PRIMARY KEY, member TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE, provider TEXT NOT NULL,
    verifier TEXT NOT NULL, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS restaurant_links (
    member TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE, provider TEXT NOT NULL,
    token TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(member,provider)
  );
  CREATE TABLE IF NOT EXISTS kroger_oauth (
    hash TEXT PRIMARY KEY, member TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    verifier TEXT NOT NULL, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS kroger_links (
    member TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
    token TEXT NOT NULL, refresh TEXT, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS price_observations (
    retailer TEXT NOT NULL, sku TEXT NOT NULL, store TEXT NOT NULL, zip TEXT NOT NULL, method TEXT NOT NULL,
    cents INTEGER NOT NULL, captured TEXT NOT NULL, PRIMARY KEY(retailer,sku,store,zip,method,captured)
  );
  CREATE INDEX IF NOT EXISTS observation_retention ON price_observations(retailer,captured);
  CREATE TABLE IF NOT EXISTS provider_health (
    id TEXT PRIMARY KEY, health TEXT NOT NULL, checked TEXT NOT NULL, success TEXT
  );
  CREATE TABLE IF NOT EXISTS affiliate_clicks (
    product TEXT NOT NULL, day TEXT NOT NULL, clicks INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(product,day)
  );
  CREATE TABLE IF NOT EXISTS affiliate_partner_controls (
    mid TEXT PRIMARY KEY, disabled INTEGER NOT NULL CHECK (disabled IN (0,1))
  );
  CREATE TABLE IF NOT EXISTS rakuten_postback_events (
    event_hash TEXT PRIMARY KEY, event_state TEXT NOT NULL CHECK (event_state IN ('Y','N')),
    received_at TEXT NOT NULL
  );
  `);
  const linksSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='family_links'").get()?.sql ?? '';
  const invitesSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='family_invites'").get()?.sql ?? '';
  if (!linksSql.includes("'admin'") || !invitesSql.includes('revoked')) {
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE family_links_next (
        member TEXT PRIMARY KEY REFERENCES members(id) ON DELETE CASCADE,
        owner TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('admin','adult','restricted','editor','shopper','viewer'))
      );
      INSERT INTO family_links_next SELECT member,owner,role FROM family_links;
      CREATE TABLE family_invites_next (
        hash TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('admin','adult','restricted','editor','shopper','viewer')),
        expires INTEGER NOT NULL, created INTEGER NOT NULL DEFAULT 0,
        revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0,1))
      );
      INSERT INTO family_invites_next(hash,owner,role,expires)
        SELECT hash,owner,role,expires FROM family_invites;
      DROP TABLE family_invites;
      DROP TABLE family_links;
      ALTER TABLE family_links_next RENAME TO family_links;
      ALTER TABLE family_invites_next RENAME TO family_invites;
      CREATE INDEX family_owner ON family_links(owner);
      COMMIT;
    `);
  }
  return db;
}

export function withDatabase(connection, callback) {
  return requestDatabase.run(connection, callback);
}

function currentDatabase() {
  return requestDatabase.getStore() ?? (localDatabase ??= openDatabase(process.env.MARKET_DB || 'data/market.sqlite'));
}

export const db = {
  exec(sql) { return currentDatabase().exec(sql); },
  prepare(sql) { return currentDatabase().prepare(sql); },
};

export function prepareStatement(sql) {
  const statements = new WeakMap();
  function statement() {
    const connection = currentDatabase();
    if (!statements.has(connection)) statements.set(connection, connection.prepare(sql));
    return statements.get(connection);
  }
  return {
    get(...parameters) { return statement().get(...parameters); },
    run(...parameters) { return statement().run(...parameters); },
  };
}
