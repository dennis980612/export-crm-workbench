CREATE TABLE IF NOT EXISTS crm_deal_threads (
    site TEXT NOT NULL, deal_id INTEGER NOT NULL,
    thread_id TEXT NOT NULL CHECK(length(thread_id)=64 AND thread_id NOT GLOB '*[^0-9a-f]*'),
    PRIMARY KEY(site,deal_id), UNIQUE(site,thread_id),
    FOREIGN KEY(site,deal_id) REFERENCES crm_deals(site,id)
);
