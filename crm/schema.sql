CREATE TABLE IF NOT EXISTS crm_customers (
    id INTEGER PRIMARY KEY, site TEXT NOT NULL CHECK(site IN ('orbit','meadow')), created TEXT NOT NULL,
    name TEXT NOT NULL, company TEXT NOT NULL, email TEXT NOT NULL,
    phone TEXT NOT NULL, country TEXT NOT NULL, note TEXT NOT NULL,
    grade TEXT NOT NULL DEFAULT '' CHECK(grade IN ('','A','B','C')),
    UNIQUE(site,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_email ON crm_customers(site,email) WHERE email<>'';
CREATE TABLE IF NOT EXISTS crm_deals (
    id INTEGER PRIMARY KEY, site TEXT NOT NULL CHECK(site IN ('orbit','meadow')), created TEXT NOT NULL,
    customer_id INTEGER NOT NULL, title TEXT NOT NULL, stage TEXT NOT NULL,
    stage_since TEXT NOT NULL, source TEXT NOT NULL, next_step TEXT NOT NULL,
    due TEXT NOT NULL, note TEXT NOT NULL, specs TEXT NOT NULL,
    UNIQUE(site,id), FOREIGN KEY(site,customer_id) REFERENCES crm_customers(site,id)
);
CREATE TABLE IF NOT EXISTS crm_logs (
    id INTEGER PRIMARY KEY, site TEXT NOT NULL CHECK(site IN ('orbit','meadow')), created TEXT NOT NULL,
    deal_id INTEGER NOT NULL, text TEXT NOT NULL, channel TEXT NOT NULL,
    next_step TEXT NOT NULL, due TEXT NOT NULL,
    FOREIGN KEY(site,deal_id) REFERENCES crm_deals(site,id)
);
CREATE TABLE IF NOT EXISTS crm_quotes (
    id INTEGER PRIMARY KEY, site TEXT NOT NULL CHECK(site IN ('orbit','meadow')), created TEXT NOT NULL,
    deal_id INTEGER NOT NULL, number TEXT NOT NULL, revision INTEGER NOT NULL,
    currency TEXT NOT NULL, valid_until TEXT NOT NULL, terms TEXT NOT NULL,
    note TEXT NOT NULL, status TEXT NOT NULL, items TEXT NOT NULL,
    total TEXT NOT NULL, net TEXT NOT NULL, tax_amount TEXT NOT NULL,
    issued_on TEXT NOT NULL DEFAULT '', sent_on TEXT NOT NULL DEFAULT '', follow_on TEXT NOT NULL DEFAULT '', reply_on TEXT NOT NULL DEFAULT '',
    UNIQUE(site,number,revision), FOREIGN KEY(site,deal_id) REFERENCES crm_deals(site,id)
);
CREATE INDEX IF NOT EXISTS crm_deals_brand ON crm_deals(site,customer_id);
CREATE INDEX IF NOT EXISTS crm_logs_brand ON crm_logs(site,deal_id);
CREATE INDEX IF NOT EXISTS crm_quotes_deal ON crm_quotes(site,deal_id);
CREATE TABLE IF NOT EXISTS crm_versions (
    site TEXT PRIMARY KEY CHECK(site IN ('orbit','meadow')),
    revision INTEGER NOT NULL CONSTRAINT crm_revision_match CHECK(revision>=0)
);
INSERT OR IGNORE INTO crm_versions(site,revision) VALUES('orbit',0),('meadow',0);
CREATE UNIQUE INDEX IF NOT EXISTS crm_quotes_brand_id ON crm_quotes(site,id);
CREATE TABLE IF NOT EXISTS crm_costs (
    id INTEGER PRIMARY KEY, site TEXT NOT NULL, quote_id INTEGER NOT NULL, line_index INTEGER NOT NULL CHECK(line_index>=0),
    unit_cost TEXT NOT NULL, extra_cost TEXT NOT NULL, target_margin TEXT NOT NULL,
    UNIQUE(site,quote_id,line_index), FOREIGN KEY(site,quote_id) REFERENCES crm_quotes(site,id)
);
CREATE TABLE IF NOT EXISTS crm_deal_contacts (
    site TEXT NOT NULL, deal_id INTEGER NOT NULL, customer_id INTEGER NOT NULL,
    role TEXT NOT NULL DEFAULT 'other' CHECK(role IN ('procurement','technical','finance','decision','logistics','other')),
    PRIMARY KEY(site,deal_id,customer_id),
    FOREIGN KEY(site,deal_id) REFERENCES crm_deals(site,id),
    FOREIGN KEY(site,customer_id) REFERENCES crm_customers(site,id)
);
CREATE INDEX IF NOT EXISTS crm_contacts_customer ON crm_deal_contacts(site,customer_id,deal_id);
CREATE TABLE IF NOT EXISTS crm_deal_threads (
    site TEXT NOT NULL, deal_id INTEGER NOT NULL,
    thread_id TEXT NOT NULL CHECK(length(thread_id)=64 AND thread_id NOT GLOB '*[^0-9a-f]*'),
    PRIMARY KEY(site,deal_id), UNIQUE(site,thread_id),
    FOREIGN KEY(site,deal_id) REFERENCES crm_deals(site,id)
);
CREATE TABLE IF NOT EXISTS crm_customer_reminders (
    site TEXT NOT NULL, customer_id INTEGER NOT NULL,
    due TEXT NOT NULL, next_step TEXT NOT NULL, last_followed TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(site,customer_id),
    FOREIGN KEY(site,customer_id) REFERENCES crm_customers(site,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS crm_deal_mail_refs (
    site TEXT NOT NULL, deal_id INTEGER NOT NULL, email TEXT NOT NULL COLLATE NOCASE,
    mid TEXT NOT NULL, order_ref TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(site,email,mid),
    FOREIGN KEY(site,deal_id) REFERENCES crm_deals(site,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS crm_suppliers (
    id INTEGER PRIMARY KEY, site TEXT NOT NULL CHECK(site IN ('orbit','meadow')), created TEXT NOT NULL,
    name TEXT NOT NULL, name_key TEXT NOT NULL, contact TEXT NOT NULL, email TEXT NOT NULL,
    phone TEXT NOT NULL, currency TEXT NOT NULL, note TEXT NOT NULL, active INTEGER NOT NULL CHECK(active IN (0,1)),
    UNIQUE(site,id), UNIQUE(site,name_key)
);
CREATE TABLE IF NOT EXISTS crm_cost_terms (
    site TEXT NOT NULL, quote_id INTEGER NOT NULL, line_index INTEGER NOT NULL,
    cost_currency TEXT NOT NULL, fx_rate TEXT NOT NULL, supplier_id INTEGER,
    PRIMARY KEY(site,quote_id,line_index),
    FOREIGN KEY(site,quote_id,line_index) REFERENCES crm_costs(site,quote_id,line_index) ON DELETE CASCADE,
    FOREIGN KEY(site,supplier_id) REFERENCES crm_suppliers(site,id)
);
CREATE TABLE IF NOT EXISTS crm_deal_trash (
    site TEXT NOT NULL, deal_id INTEGER NOT NULL, removed TEXT NOT NULL, messages TEXT NOT NULL DEFAULT '[]',
    PRIMARY KEY(site,deal_id),
    FOREIGN KEY(site,deal_id) REFERENCES crm_deals(site,id) ON DELETE CASCADE
);
CREATE VIEW IF NOT EXISTS crm_active_deals AS
    SELECT d.* FROM crm_deals d WHERE NOT EXISTS
    (SELECT 1 FROM crm_deal_trash t WHERE t.site=d.site AND t.deal_id=d.id);
CREATE VIEW IF NOT EXISTS crm_active_quotes AS
    SELECT q.* FROM crm_quotes q JOIN crm_active_deals d ON d.site=q.site AND d.id=q.deal_id;
CREATE TABLE IF NOT EXISTS crm_record_trash (
    site TEXT NOT NULL CHECK(site IN ('orbit','meadow')),
    kind TEXT NOT NULL CHECK(kind IN ('customer','quote','log')),
    record_id INTEGER NOT NULL, removed TEXT NOT NULL,
    PRIMARY KEY(site,kind,record_id)
);
CREATE VIEW IF NOT EXISTS crm_active_customers AS
    SELECT c.* FROM crm_customers c WHERE NOT EXISTS
    (SELECT 1 FROM crm_record_trash r WHERE r.site=c.site AND r.kind='customer' AND r.record_id=c.id);
CREATE VIEW IF NOT EXISTS crm_visible_quotes AS
    SELECT q.* FROM crm_active_quotes q WHERE NOT EXISTS
    (SELECT 1 FROM crm_record_trash r WHERE r.site=q.site AND r.kind='quote' AND r.record_id=q.id);
CREATE VIEW IF NOT EXISTS crm_active_logs AS
    SELECT l.* FROM crm_logs l JOIN crm_active_deals d ON d.site=l.site AND d.id=l.deal_id WHERE NOT EXISTS
    (SELECT 1 FROM crm_record_trash r WHERE r.site=l.site AND r.kind='log' AND r.record_id=l.id);
CREATE TABLE IF NOT EXISTS crm_orders (
    site TEXT NOT NULL, deal_id INTEGER NOT NULL, number TEXT NOT NULL COLLATE NOCASE,
    date TEXT NOT NULL, amount TEXT NOT NULL, currency TEXT NOT NULL CHECK(currency IN ('CNY','USD','EUR')),
    rate TEXT NOT NULL, channel TEXT NOT NULL, complete INTEGER NOT NULL CHECK(complete IN (0,1)), note TEXT NOT NULL,
    PRIMARY KEY(site,deal_id),
    FOREIGN KEY(site,deal_id) REFERENCES crm_deals(site,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS crm_order_number ON crm_orders(site,number) WHERE number<>'';
CREATE TABLE IF NOT EXISTS crm_entries (
    id INTEGER PRIMARY KEY, site TEXT NOT NULL, deal_id INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('receipt','purchase','freight','other')),
    date TEXT NOT NULL, amount TEXT NOT NULL, currency TEXT NOT NULL CHECK(currency IN ('CNY','USD','EUR')),
    rate TEXT NOT NULL, note TEXT NOT NULL, removed TEXT NOT NULL DEFAULT '',
    FOREIGN KEY(site,deal_id) REFERENCES crm_orders(site,deal_id)
);
CREATE INDEX IF NOT EXISTS crm_order_entries ON crm_entries(site,deal_id,date);
CREATE TABLE IF NOT EXISTS crm_order_scans (
    site TEXT NOT NULL, deal_id INTEGER NOT NULL, mid TEXT NOT NULL,
    token TEXT NOT NULL UNIQUE, due INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
    result TEXT, updated INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(site,deal_id,mid),
    FOREIGN KEY(site,deal_id) REFERENCES crm_deals(site,id)
);
CREATE INDEX IF NOT EXISTS crm_order_scans_pending ON crm_order_scans(due) WHERE result IS NULL;
