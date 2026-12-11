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
    role TEXT NOT NULL CHECK (role IN ('editor','shopper','viewer'))
  );
  CREATE INDEX IF NOT EXISTS family_owner ON family_links(owner);
  CREATE TABLE IF NOT EXISTS family_invites (
    hash TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES members(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('editor','shopper','viewer')), expires INTEGER NOT NULL
  );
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
