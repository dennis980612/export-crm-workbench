CREATE TABLE IF NOT EXISTS dev_prospect_book (
  id INTEGER PRIMARY KEY, site TEXT NOT NULL CHECK(site IN ('orbit','meadow')),
  email TEXT NOT NULL COLLATE NOCASE, name TEXT NOT NULL, company TEXT NOT NULL, created TEXT NOT NULL,
  segment TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', revision INTEGER NOT NULL DEFAULT 0,
  UNIQUE(site,email)
);
CREATE TABLE IF NOT EXISTS dev_mail_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT, site TEXT NOT NULL CHECK(site IN ('orbit','meadow')),
  name TEXT NOT NULL COLLATE NOCASE, subject TEXT NOT NULL, body TEXT NOT NULL,
  follow_days INTEGER NOT NULL, follow_subject TEXT NOT NULL, follow_body TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0, UNIQUE(site,name)
);
CREATE TABLE IF NOT EXISTS dev_campaign_drafts (
  site TEXT PRIMARY KEY CHECK(site IN ('orbit','meadow')), content TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS dev_do_not_contact (
  email TEXT PRIMARY KEY COLLATE NOCASE, created TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS dev_campaigns (
  id TEXT PRIMARY KEY, site TEXT NOT NULL CHECK(site IN ('orbit','meadow')),
  account TEXT NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, start TEXT NOT NULL, end_time TEXT NOT NULL,
  spacing INTEGER NOT NULL, daily_cap INTEGER NOT NULL, state TEXT NOT NULL, created TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', follow_days INTEGER NOT NULL DEFAULT 0, follow_subject TEXT NOT NULL DEFAULT '',
  follow_body TEXT NOT NULL DEFAULT '', spacing_max INTEGER NOT NULL DEFAULT 0,
  box TEXT NOT NULL DEFAULT '', box_updated TEXT NOT NULL DEFAULT '', approved INTEGER NOT NULL DEFAULT 0,
  follow_approved INTEGER NOT NULL DEFAULT 0, lease TEXT NOT NULL DEFAULT '', held_until INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS dev_active_account ON dev_campaigns(account)
  WHERE state IN ('active','paused') AND approved=1;
CREATE TABLE IF NOT EXISTS dev_deliveries (
  id INTEGER PRIMARY KEY, campaign TEXT NOT NULL REFERENCES dev_campaigns(id),
  email TEXT NOT NULL COLLATE NOCASE, name TEXT NOT NULL, company TEXT NOT NULL, due TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued', mid TEXT NOT NULL UNIQUE, attempted TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '', parent_mid TEXT NOT NULL DEFAULT '', delay_seconds INTEGER NOT NULL DEFAULT 0,
  UNIQUE(campaign,email,parent_mid)
);
CREATE INDEX IF NOT EXISTS dev_due ON dev_deliveries(campaign,state,due);
CREATE INDEX IF NOT EXISTS dev_address ON dev_deliveries(email);
CREATE TABLE IF NOT EXISTS dev_previews (
  site TEXT NOT NULL CHECK(site IN ('orbit','meadow')), kind TEXT NOT NULL CHECK(kind IN ('csv','plan')),
  token TEXT NOT NULL, digest TEXT NOT NULL, delays TEXT NOT NULL, expires INTEGER NOT NULL, PRIMARY KEY(site,kind)
);
