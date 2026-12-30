CREATE TABLE IF NOT EXISTS crm_deal_contacts (
    site TEXT NOT NULL, deal_id INTEGER NOT NULL, customer_id INTEGER NOT NULL,
    role TEXT NOT NULL DEFAULT 'other' CHECK(role IN ('procurement','technical','finance','decision','logistics','other')),
    PRIMARY KEY(site,deal_id,customer_id),
    FOREIGN KEY(site,deal_id) REFERENCES crm_deals(site,id),
    FOREIGN KEY(site,customer_id) REFERENCES crm_customers(site,id)
);
CREATE INDEX IF NOT EXISTS crm_contacts_customer ON crm_deal_contacts(site,customer_id,deal_id);
