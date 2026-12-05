// Base de datos SQLite usando el módulo integrado de Node (node:sqlite, Node >= 22.13).
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'

export const DATA_DIR = process.env.DATA_DIR || path.resolve('data')
const dataDir = DATA_DIR
fs.mkdirSync(dataDir, { recursive: true })

export const db = new DatabaseSync(path.join(dataDir, 'homie.db'))

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS families (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  invite_code TEXT NOT NULL UNIQUE,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  username   TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash  TEXT NOT NULL,
  color      TEXT NOT NULL,
  family_id  INTEGER REFERENCES families(id) ON DELETE SET NULL,
  sharing    INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS locations (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lat     REAL NOT NULL,
  lon     REAL NOT NULL,
  acc     REAL,
  speed   REAL,
  battery INTEGER,
  source  TEXT NOT NULL DEFAULT 'web',
  ts      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_locations_user_ts ON locations(user_id, ts);

CREATE TABLE IF NOT EXISTS places (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  family_id  INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  lat        REAL NOT NULL,
  lon        REAL NOT NULL,
  radius     REAL NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS presence (
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  place_id INTEGER NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  since    INTEGER NOT NULL,
  PRIMARY KEY (user_id, place_id)
);

CREATE TABLE IF NOT EXISTS events (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  family_id INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  user_id   INTEGER REFERENCES users(id) ON DELETE CASCADE,
  type      TEXT NOT NULL,
  place_id  INTEGER REFERENCES places(id) ON DELETE SET NULL,
  message   TEXT NOT NULL,
  ts        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_family_ts ON events(family_id, ts);
`)

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subs (
  endpoint   TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`)

// Avisos con horario, viajes vigilados y enlaces temporales.
db.exec(`
CREATE TABLE IF NOT EXISTS schedules (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  family_id  INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  place_id   INTEGER NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  time       TEXT NOT NULL,     -- 'HH:MM' en hora local
  days       TEXT NOT NULL,     -- '1,2,3,4,5' (0 = domingo)
  tz         TEXT NOT NULL,     -- zona horaria, p. ej. America/Mexico_City
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  last_date  TEXT,              -- último día local en que ya se revisó
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS journeys (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id         INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id       INTEGER NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  place_id        INTEGER REFERENCES places(id) ON DELETE SET NULL,
  dest_name       TEXT NOT NULL,
  dest_lat        REAL NOT NULL,
  dest_lon        REAL NOT NULL,
  dest_radius     REAL NOT NULL,
  tz              TEXT NOT NULL,
  start_ts        INTEGER NOT NULL,
  eta             INTEGER NOT NULL,
  status          TEXT NOT NULL DEFAULT 'active', -- active | arrived | cancelled
  overdue_alerted INTEGER NOT NULL DEFAULT 0,
  ended_at        INTEGER
);
CREATE INDEX IF NOT EXISTS idx_journeys_status ON journeys(status);

CREATE TABLE IF NOT EXISTS share_links (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
`)

// Migraciones simples: agrega columnas nuevas si la base es de una versión anterior.
function addColumn(table, column, definition) {
  const exists = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column)
  if (!exists) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
}
addColumn('families', 'speed_limit', 'INTEGER NOT NULL DEFAULT 120') // km/h; 0 = sin aviso
addColumn('users', 'low_battery_alerted', 'INTEGER NOT NULL DEFAULT 0')
addColumn('users', 'last_speed_alert', 'INTEGER NOT NULL DEFAULT 0')
addColumn('families', 'stop_alert_minutes', 'INTEGER NOT NULL DEFAULT 30') // 0 = sin aviso
addColumn('users', 'stop_alert_for', 'INTEGER NOT NULL DEFAULT 0') // ts de la parada ya avisada

// Base pública: cuentas, seguridad y privacidad.
addColumn('users', 'email', 'TEXT')                       // opcional, para recuperar la contraseña
addColumn('users', 'terms_accepted_at', 'INTEGER')        // cuándo aceptó términos y aviso de privacidad
addColumn('users', 'totp_secret', 'TEXT')                 // verificación en dos pasos (base32)
addColumn('users', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0')
addColumn('users', 'backup_codes', "TEXT NOT NULL DEFAULT '[]'") // códigos de respaldo (hash)
addColumn('users', 'device_key_hash', 'TEXT')             // contraseña de OwnTracks (si usa dos pasos)
addColumn('families', 'owner_id', 'INTEGER')              // quien administra la familia
addColumn('sessions', 'last_used', 'INTEGER NOT NULL DEFAULT 0')
db.exec(`
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email COLLATE NOCASE) WHERE email IS NOT NULL;
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
`)
// Familias de versiones anteriores: el miembro más antiguo queda como administrador.
db.exec(`UPDATE families SET owner_id = (SELECT id FROM users WHERE family_id = families.id ORDER BY created_at, id LIMIT 1) WHERE owner_id IS NULL`)

export function getSetting(key) {
  return db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null
}
export function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}
