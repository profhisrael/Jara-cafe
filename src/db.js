// Storage layer: a single SQLite file using Node's built-in driver (Node >= 22.5).
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'foodgo.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS staff (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE,
  role       TEXT NOT NULL CHECK (role IN ('admin','sales','gate')),
  pin_hash   TEXT NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  name   TEXT NOT NULL,
  price  INTEGER NOT NULL UNIQUE,
  prefix TEXT NOT NULL UNIQUE,
  color  TEXT NOT NULL,
  perks  TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS tickets (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  serial          TEXT NOT NULL UNIQUE,
  token           TEXT NOT NULL UNIQUE,
  category_id     INTEGER NOT NULL REFERENCES categories(id),
  seq             INTEGER NOT NULL,
  status          TEXT NOT NULL DEFAULT 'unsold'
                  CHECK (status IN ('unsold','paid','checked_in','void')),
  buyer_name      TEXT,
  buyer_phone     TEXT,
  buyer_email     TEXT,
  payment_method  TEXT,
  payment_ref     TEXT,
  amount_paid     INTEGER,
  paid_at         TEXT,
  paid_by         INTEGER REFERENCES staff(id),
  received_at     TEXT,
  checked_in_at   TEXT,
  checked_in_by   INTEGER REFERENCES staff(id),
  note            TEXT,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (category_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status);

CREATE TABLE IF NOT EXISTS ticket_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id  INTEGER NOT NULL REFERENCES tickets(id),
  action     TEXT NOT NULL,
  staff_id   INTEGER REFERENCES staff(id),
  detail     TEXT,
  at         TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_log_ticket ON ticket_log(ticket_id);
`);

// ---------- helpers ----------
function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return `${salt}:${hash}`;
}
function checkPin(pin, stored) {
  const [salt, hash] = stored.split(':');
  const test = crypto.scryptSync(String(pin), salt, 32);
  return crypto.timingSafeEqual(test, Buffer.from(hash, 'hex'));
}

function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, String(value));
}

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// ---------- seed ----------
const DEFAULT_CATEGORIES = [
  { name: 'Access Pass', price: 2000, prefix: 'FG02', color: '#FDB913', perks: 'Entry to the festival grounds' },
  { name: 'Classic', price: 5000, prefix: 'FG05', color: '#F7931E', perks: 'Entry + 1 drink' },
  { name: 'Premium', price: 13000, prefix: 'FG13', color: '#E4572E', perks: 'Entry + food voucher + drink' },
  { name: 'Gold', price: 15000, prefix: 'FG15', color: '#D4AF37', perks: 'Entry + food voucher + 2 drinks' },
  { name: 'VIP', price: 40000, prefix: 'FG40', color: '#B388FF', perks: 'VIP lounge, priority entry, food & drinks' },
];

function seed() {
  if (!getSetting('session_secret')) setSetting('session_secret', crypto.randomBytes(32).toString('hex'));
  if (!getSetting('event_name')) setSetting('event_name', 'FoodGo Food Festival');
  if (!getSetting('event_date')) setSetting('event_date', '');
  if (!getSetting('event_venue')) setSetting('event_venue', '');

  const count = db.prepare('SELECT COUNT(*) AS n FROM categories').get().n;
  if (count === 0) {
    const ins = db.prepare('INSERT INTO categories(name,price,prefix,color,perks) VALUES(?,?,?,?,?)');
    for (const c of DEFAULT_CATEGORIES) ins.run(c.name, c.price, c.prefix, c.color, c.perks);
  }

  const staffCount = db.prepare('SELECT COUNT(*) AS n FROM staff').get().n;
  if (staffCount === 0) {
    const pin = process.env.ADMIN_PIN || '1234';
    db.prepare("INSERT INTO staff(name,role,pin_hash) VALUES('Admin','admin',?)").run(hashPin(pin));
    if (!process.env.ADMIN_PIN) {
      console.warn('\n  ⚠  Created default admin "Admin" with PIN 1234 — change it in Staff settings.\n');
    }
  }
}
seed();

module.exports = { db, tx, hashPin, checkPin, getSetting, setSetting };
