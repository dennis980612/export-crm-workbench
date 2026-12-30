CREATE TABLE IF NOT EXISTS indexnow_sites (
  site TEXT PRIMARY KEY CHECK(site IN ('orbit','meadow','beacon')),
  token TEXT NOT NULL UNIQUE CHECK(length(token)=32 AND token NOT GLOB '*[^0-9a-f]*'),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
  issue TEXT NOT NULL DEFAULT '', last_status TEXT NOT NULL DEFAULT '', last_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS indexnow_queue (
  site TEXT NOT NULL REFERENCES indexnow_sites(site), path TEXT NOT NULL,
  revision INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  due INTEGER NOT NULL DEFAULT 0, lease TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(site,path)
);
CREATE INDEX IF NOT EXISTS indexnow_due ON indexnow_queue(due,site);
INSERT OR IGNORE INTO indexnow_sites(site,token) VALUES
  ('orbit',lower(hex(randomblob(16)))),
  ('meadow',lower(hex(randomblob(16)))),
  ('beacon',lower(hex(randomblob(16))));
