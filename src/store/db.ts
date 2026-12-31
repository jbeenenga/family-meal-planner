import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

export type Db = Database.Database;

const MIGRATIONS: string[] = [
  `
  CREATE TABLE plan_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    week_start TEXT NOT NULL,
    version INTEGER NOT NULL,
    content_hash TEXT NOT NULL,
    plan_json TEXT NOT NULL,
    imported_at TEXT NOT NULL,
    UNIQUE (week_start, version)
  );
  CREATE TABLE meal_state (
    week_start TEXT NOT NULL,
    date TEXT NOT NULL,
    meal_type TEXT NOT NULL,
    recipe_key TEXT,
    recipe_hash TEXT NOT NULL,
    rating TEXT,
    note TEXT,
    status TEXT,
    tandoor_recipe_id INTEGER,
    PRIMARY KEY (week_start, date, meal_type)
  );
  `,
  `
  CREATE TABLE tandoor_sync (
    week_start TEXT NOT NULL,
    date TEXT NOT NULL,
    meal_type TEXT NOT NULL,
    recipe_hash TEXT NOT NULL,
    state TEXT NOT NULL,
    tandoor_recipe_id INTEGER,
    mealplan_id INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (week_start, date, meal_type)
  );
  `,
  `
  CREATE TABLE recipe_cache (
    tandoor_id INTEGER PRIMARY KEY,
    recipe_json TEXT NOT NULL,
    fetched_at TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE bring_sent (
    week_start TEXT NOT NULL,
    name_key TEXT NOT NULL,
    name TEXT NOT NULL,
    quantity TEXT,
    sent_at TEXT NOT NULL,
    PRIMARY KEY (week_start, name_key)
  );
  `,
  `
  ALTER TABLE meal_state ADD COLUMN cooklog_id INTEGER;
  ALTER TABLE meal_state ADD COLUMN cooklog_sig TEXT;
  `,
  `
  CREATE TABLE mcp_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    tool TEXT NOT NULL,
    ok INTEGER NOT NULL,
    detail TEXT
  );
  `,
  `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE preferences (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  `,
  // Essensplan-Einträge, die die App selbst in Tandoor angelegt hat; nur diese darf sie wieder entfernen
  `
  CREATE TABLE tandoor_mealplan_own (
    mealplan_id INTEGER PRIMARY KEY,
    week_start TEXT NOT NULL,
    date TEXT NOT NULL,
    recipe_id INTEGER NOT NULL,
    stale INTEGER NOT NULL DEFAULT 0
  );
  `,
];

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]!);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}
