CREATE TABLE IF NOT EXISTS bing_access (
  id INTEGER PRIMARY KEY CHECK(id=1), sealed TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS bing_daily (
  site TEXT NOT NULL CHECK(site IN ('orbit','meadow','beacon')), date TEXT NOT NULL,
  clicks INTEGER NOT NULL CHECK(clicks>=0), impressions INTEGER NOT NULL CHECK(impressions>=0),
  PRIMARY KEY(site,date)
);
CREATE TABLE IF NOT EXISTS bing_watch (
  site TEXT PRIMARY KEY CHECK(site IN ('orbit','meadow','beacon')),
  url TEXT NOT NULL DEFAULT '', config TEXT NOT NULL DEFAULT '{}',
  updated TEXT NOT NULL DEFAULT '', attempted TEXT NOT NULL DEFAULT '', issue TEXT NOT NULL DEFAULT '',
  crawl TEXT NOT NULL DEFAULT '[]', pages TEXT NOT NULL DEFAULT '[]', queries TEXT NOT NULL DEFAULT '[]',
  windows TEXT NOT NULL DEFAULT '{}', next_at INTEGER NOT NULL DEFAULT 0,
  lease TEXT NOT NULL DEFAULT '', held_until INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO bing_watch(site) VALUES('orbit'),('meadow'),('beacon');
