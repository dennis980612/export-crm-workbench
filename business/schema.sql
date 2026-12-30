CREATE TABLE IF NOT EXISTS biz_mailboxes (
  site TEXT NOT NULL,account TEXT NOT NULL COLLATE NOCASE,since TEXT NOT NULL DEFAULT '',
  last_attempt TEXT NOT NULL DEFAULT '',last_success TEXT NOT NULL DEFAULT '',error TEXT NOT NULL DEFAULT '',
  purpose TEXT NOT NULL DEFAULT 'mixed',PRIMARY KEY(site,account)
);
CREATE TABLE IF NOT EXISTS biz_letters (
  id INTEGER PRIMARY KEY,site TEXT NOT NULL,account TEXT NOT NULL COLLATE NOCASE,folder TEXT NOT NULL,
  epoch TEXT NOT NULL,uid INTEGER NOT NULL,mid TEXT NOT NULL,thread TEXT NOT NULL,
  date TEXT NOT NULL,subject TEXT NOT NULL,peer TEXT NOT NULL,name TEXT NOT NULL,
  from_addr TEXT NOT NULL,to_addr TEXT NOT NULL,unread INTEGER NOT NULL,size INTEGER NOT NULL,
  category TEXT NOT NULL,deal_id INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS biz_letter_dates ON biz_letters(site,account,date DESC,id DESC);
CREATE TABLE IF NOT EXISTS biz_followup_events (
  id INTEGER PRIMARY KEY,site TEXT NOT NULL,account TEXT NOT NULL COLLATE NOCASE,
  thread TEXT NOT NULL,letter_id INTEGER NOT NULL,anchor INTEGER NOT NULL,
  action TEXT NOT NULL,at TEXT NOT NULL,purpose TEXT NOT NULL,next_date TEXT NOT NULL,note TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS biz_follow_history ON biz_followup_events(site,account,thread,id);
CREATE TABLE IF NOT EXISTS biz_outreach_records (
  site TEXT NOT NULL,account TEXT NOT NULL COLLATE NOCASE,kind TEXT NOT NULL,thread TEXT NOT NULL,
  stage TEXT NOT NULL,draft_date TEXT NOT NULL,submitted_date TEXT NOT NULL,approval TEXT NOT NULL,
  live_date TEXT NOT NULL,url TEXT NOT NULL,note TEXT NOT NULL,changed TEXT NOT NULL,
  PRIMARY KEY(site,account,kind,thread)
);
CREATE TABLE IF NOT EXISTS biz_outreach_stages (
  site TEXT NOT NULL,kind TEXT NOT NULL,code TEXT NOT NULL,label TEXT NOT NULL,PRIMARY KEY(site,kind,code)
);
CREATE TABLE IF NOT EXISTS biz_sales_notes (
  letter_id INTEGER PRIMARY KEY,site TEXT NOT NULL,account TEXT NOT NULL COLLATE NOCASE,
  stage TEXT NOT NULL,snippet TEXT NOT NULL,facts TEXT NOT NULL,reason TEXT NOT NULL,
  partial INTEGER NOT NULL,processed TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS biz_sales_scope (
  site TEXT NOT NULL,account TEXT NOT NULL COLLATE NOCASE,candidates INTEGER NOT NULL,PRIMARY KEY(site,account)
);
CREATE TABLE IF NOT EXISTS biz_sales_stage (
  site TEXT NOT NULL,account TEXT NOT NULL COLLATE NOCASE,contact TEXT NOT NULL,project INTEGER NOT NULL,
  candidate INTEGER NOT NULL,stage TEXT NOT NULL,latest INTEGER NOT NULL,
  PRIMARY KEY(site,account,contact,project,candidate)
);
CREATE TABLE IF NOT EXISTS biz_changes (
  id INTEGER PRIMARY KEY,site TEXT NOT NULL,account TEXT NOT NULL COLLATE NOCASE,thread TEXT NOT NULL,
  previous INTEGER NOT NULL,anchor TEXT NOT NULL,action TEXT NOT NULL,fields TEXT NOT NULL,at TEXT NOT NULL,
  UNIQUE(site,account,thread,previous)
);
CREATE INDEX IF NOT EXISTS biz_change_history ON biz_changes(site,account,thread,id);
