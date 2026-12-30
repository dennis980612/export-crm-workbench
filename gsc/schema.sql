CREATE TABLE IF NOT EXISTS gsc_access (
  id INTEGER PRIMARY KEY CHECK(id=1), sealed TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS google_reporting (
  provider TEXT PRIMARY KEY CHECK(provider IN ('ads','ga4')), sealed TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS gsc_watch (
  site TEXT PRIMARY KEY CHECK(site IN ('orbit','meadow','beacon')),
  config TEXT NOT NULL DEFAULT '{}', windows TEXT NOT NULL DEFAULT '{}',
  updated TEXT NOT NULL DEFAULT '', issue TEXT NOT NULL DEFAULT '',
  next_at INTEGER NOT NULL DEFAULT 0, lease TEXT NOT NULL DEFAULT '', held_until INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO gsc_watch(site) VALUES('orbit'),('meadow'),('beacon');
