CREATE TABLE IF NOT EXISTS mail_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  site TEXT NOT NULL CHECK(site IN ('orbit','meadow')),
  account TEXT NOT NULL UNIQUE COLLATE NOCASE,
  provider TEXT NOT NULL CHECK(provider IN ('tencent','aliyun','gmail')),
  purpose TEXT NOT NULL CHECK(purpose IN ('customer','editor','prospect','mixed')),
  sealed TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  started INTEGER NOT NULL DEFAULT 0,
  updated TEXT NOT NULL,
  last_sync TEXT NOT NULL DEFAULT '',
  issue TEXT NOT NULL DEFAULT '',
  cursors TEXT NOT NULL DEFAULT '{}',
  more INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL DEFAULT 0,
  lease TEXT NOT NULL DEFAULT '',
  held_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS mail_due ON mail_accounts(enabled,started,next_at);
CREATE TABLE IF NOT EXISTS mail_headers (
  box TEXT NOT NULL REFERENCES mail_accounts(id) ON DELETE CASCADE,
  folder TEXT NOT NULL CHECK(folder IN ('inbox','sent')),
  uid INTEGER NOT NULL,
  date TEXT NOT NULL,
  subject TEXT NOT NULL,
  sender TEXT NOT NULL,
  recipient TEXT NOT NULL,
  mid TEXT NOT NULL,
  unread INTEGER NOT NULL,
  PRIMARY KEY (box,folder,uid)
);
CREATE TABLE IF NOT EXISTS mail_signatures (
  box TEXT PRIMARY KEY REFERENCES mail_accounts(id) ON DELETE CASCADE, signature TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS mail_outbox (
  id TEXT PRIMARY KEY, box TEXT NOT NULL REFERENCES mail_accounts(id) ON DELETE CASCADE,
  site TEXT NOT NULL, version TEXT NOT NULL, mid TEXT NOT NULL UNIQUE, content TEXT NOT NULL,
  created INTEGER NOT NULL, changed INTEGER NOT NULL, due INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK(status IN ('draft','preview','scheduled','sending','transmitting','accepted','unknown','failed','cancelled')),
  note TEXT NOT NULL DEFAULT '', draft TEXT NOT NULL DEFAULT '', draft_time INTEGER NOT NULL DEFAULT 0,
  has_file INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS mail_outbox_due ON mail_outbox(status,due);
CREATE INDEX IF NOT EXISTS mail_outbox_history ON mail_outbox(box,changed DESC);
