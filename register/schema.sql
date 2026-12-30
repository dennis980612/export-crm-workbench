CREATE TABLE IF NOT EXISTS mail_facts (
  box TEXT NOT NULL, folder TEXT NOT NULL, uid INTEGER NOT NULL,
  site TEXT NOT NULL CHECK(site IN ('orbit','meadow')),
  contact TEXT NOT NULL, facts TEXT NOT NULL, warning TEXT NOT NULL,
  processed INTEGER NOT NULL, PRIMARY KEY(box,folder,uid),
  FOREIGN KEY(box,folder,uid) REFERENCES mail_headers(box,folder,uid) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS mail_contact ON mail_facts(site,contact);
CREATE TABLE IF NOT EXISTS mail_edits (
  site TEXT NOT NULL CHECK(site IN ('orbit','meadow')), contact TEXT NOT NULL,
  fields TEXT NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY(site,contact)
);
CREATE TRIGGER IF NOT EXISTS clear_obsolete_mail_edit AFTER DELETE ON mail_facts
WHEN NOT EXISTS (SELECT 1 FROM mail_facts WHERE site=OLD.site AND contact=OLD.contact)
BEGIN
  DELETE FROM mail_edits WHERE site=OLD.site AND contact=OLD.contact;
END;
CREATE TABLE IF NOT EXISTS mail_jobs (
  site TEXT PRIMARY KEY CHECK(site IN ('orbit','meadow')),
  token TEXT NOT NULL DEFAULT '', expires INTEGER NOT NULL DEFAULT 0,
  issue TEXT NOT NULL DEFAULT '', retry_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS mail_trash (
  site TEXT NOT NULL CHECK(site IN ('orbit','meadow')),
  box TEXT NOT NULL, folder TEXT NOT NULL, uid INTEGER NOT NULL,
  batch TEXT NOT NULL, scope TEXT NOT NULL CHECK(scope IN ('lead','thread')),
  removed TEXT NOT NULL, PRIMARY KEY(box,folder,uid),
  FOREIGN KEY(box,folder,uid) REFERENCES mail_facts(box,folder,uid) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS mail_trash_batch ON mail_trash(site,batch);
CREATE TABLE IF NOT EXISTS mail_ocr (
  site TEXT NOT NULL, box TEXT NOT NULL, folder TEXT NOT NULL, uid INTEGER NOT NULL,
  result TEXT NOT NULL, ready INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(box,folder,uid),
  FOREIGN KEY(box,folder,uid) REFERENCES mail_facts(box,folder,uid) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS mail_ocr_due ON mail_ocr(site,ready);
CREATE TABLE IF NOT EXISTS mail_ocr_meter (
  id INTEGER PRIMARY KEY CHECK(id=1), day INTEGER NOT NULL DEFAULT 0,
  tokens INTEGER NOT NULL DEFAULT 0, lease TEXT NOT NULL DEFAULT '', expires INTEGER NOT NULL DEFAULT 0,
  resume INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO mail_ocr_meter(id) VALUES(1);
CREATE TABLE IF NOT EXISTS ai_settings (
  id INTEGER PRIMARY KEY CHECK(id=1), active TEXT NOT NULL CHECK(active IN ('clairic-flash','clairic')),
  paused INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 1,
  since_day INTEGER NOT NULL, analytics_at INTEGER NOT NULL DEFAULT 0,
  analytics TEXT NOT NULL DEFAULT '[]', checked_at INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO ai_settings(id,active,since_day) VALUES(1,'clairic-flash',unixepoch()/86400);
CREATE TABLE IF NOT EXISTS ai_models (
  model TEXT PRIMARY KEY, tested INTEGER NOT NULL DEFAULT 0, valid_until INTEGER NOT NULL DEFAULT 0,
  checking INTEGER NOT NULL DEFAULT 0, issue TEXT NOT NULL DEFAULT '', blocked TEXT NOT NULL DEFAULT '',
  pricing TEXT NOT NULL DEFAULT ''
);
INSERT OR IGNORE INTO ai_models(model) VALUES('clairic-flash'),('clairic');
CREATE TABLE IF NOT EXISTS ai_usage (
  id TEXT PRIMARY KEY, day INTEGER NOT NULL, model TEXT NOT NULL,
  rate INTEGER NOT NULL, tokens INTEGER NOT NULL, held INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('ocr','test','legacy')), created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_usage_day ON ai_usage(day,model);
CREATE TABLE IF NOT EXISTS ai_policy (
  id INTEGER PRIMARY KEY CHECK(id=1),
  chat TEXT NOT NULL CHECK(chat IN ('gemma-4-26b-a4b-it','gemma-sea-lion-v4-27b-it')),
  chat_paused INTEGER NOT NULL DEFAULT 0, halt_day INTEGER NOT NULL DEFAULT -1
);
INSERT OR IGNORE INTO ai_policy(id,chat) VALUES(1,'gemma-4-26b-a4b-it');
INSERT OR IGNORE INTO ai_models(model) VALUES('gemma-4-26b-a4b-it'),('gemma-sea-lion-v4-27b-it');
CREATE TABLE IF NOT EXISTS ai_calls (
  id TEXT PRIMARY KEY, day INTEGER NOT NULL, model TEXT NOT NULL,
  tokens INTEGER NOT NULL DEFAULT 0, output INTEGER NOT NULL DEFAULT 0,
  cost INTEGER NOT NULL DEFAULT 0, held INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('ocr','chat','upload','test')), created INTEGER NOT NULL,
  settled INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ai_calls_day ON ai_calls(day,model);
INSERT OR IGNORE INTO ai_usage(id,day,model,rate,tokens,held,kind,created)
  SELECT 'legacy-'||day,day,'clairic-flash',9091,tokens,0,'legacy',0 FROM mail_ocr_meter
  WHERE id=1 AND day>0 AND tokens>0;
CREATE TABLE IF NOT EXISTS mail_register_trash (
  site TEXT NOT NULL CHECK(site IN ('orbit','meadow')),
  box TEXT NOT NULL, folder TEXT NOT NULL, uid INTEGER NOT NULL,
  batch TEXT NOT NULL, scope TEXT NOT NULL CHECK(scope IN ('lead','thread')),
  removed TEXT NOT NULL, PRIMARY KEY(box,folder,uid),
  FOREIGN KEY(box,folder,uid) REFERENCES mail_facts(box,folder,uid) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS mail_register_batch ON mail_register_trash(site,batch);
