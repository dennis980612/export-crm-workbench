CREATE TABLE IF NOT EXISTS desk_daily(
  site TEXT NOT NULL CHECK(site IN ('orbit','meadow','beacon')), date TEXT NOT NULL,
  clicks INTEGER NOT NULL, impressions INTEGER NOT NULL, source TEXT NOT NULL, PRIMARY KEY(site,date)
);
CREATE TABLE IF NOT EXISTS desk_sync(
  site TEXT PRIMARY KEY, last_success TEXT NOT NULL DEFAULT '', last_attempt TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '', declining INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL DEFAULT 0, lease TEXT NOT NULL DEFAULT '', held_until INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS desk_tasks(
  id INTEGER PRIMARY KEY, site TEXT NOT NULL, title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', due TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'todo', evidence TEXT NOT NULL DEFAULT '', action TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'manual', event TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS desk_reports(
  site TEXT NOT NULL,tool TEXT NOT NULL,payload TEXT,error TEXT NOT NULL DEFAULT '',PRIMARY KEY(site,tool)
);
CREATE TABLE IF NOT EXISTS desk_vault(
  purpose TEXT PRIMARY KEY CHECK(purpose IN ('desktop-recovery','serp','speed','property:orbit','property:meadow','property:beacon')),sealed TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS desk_migration(
  dataset TEXT PRIMARY KEY, digest TEXT NOT NULL, amount INTEGER NOT NULL, completed TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS desk_archives(
  name TEXT PRIMARY KEY, finished TEXT NOT NULL DEFAULT '', due INTEGER NOT NULL DEFAULT 0,
  lease TEXT NOT NULL DEFAULT '', held_until INTEGER NOT NULL DEFAULT 0, issue TEXT NOT NULL DEFAULT ''
);
INSERT OR IGNORE INTO desk_archives(name) VALUES('DB'),('CMS'),('CRM'),('MAIL_DB');
CREATE TABLE IF NOT EXISTS desk_files(
  id TEXT PRIMARY KEY, site TEXT NOT NULL CHECK(site IN ('orbit','meadow','beacon')),
  digest TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, source TEXT NOT NULL,
  created TEXT NOT NULL, expires TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('upload','ready','removing')),
  UNIQUE(site,digest)
);
CREATE UNIQUE INDEX IF NOT EXISTS desk_files_by_site ON desk_files(site,id);
CREATE TABLE IF NOT EXISTS desk_quote_images (
  site TEXT NOT NULL CHECK(site IN ('orbit','meadow')),
  kind TEXT NOT NULL CHECK(kind IN ('deal','quote')),
  target INTEGER NOT NULL CHECK(target>0),
  file_id TEXT NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('image/jpeg','image/png','image/webp')),
  created TEXT NOT NULL,
  PRIMARY KEY(site,kind,target,file_id),
  FOREIGN KEY(site,file_id) REFERENCES desk_files(site,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS desk_quote_images_by_file ON desk_quote_images(site,file_id);
CREATE TABLE IF NOT EXISTS workspace_preferences (
  id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL,
  settings TEXT NOT NULL, images TEXT NOT NULL
);
