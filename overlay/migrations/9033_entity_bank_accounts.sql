-- Entity-owned receiving accounts; no copying of invoice/customer bank data.
CREATE TABLE IF NOT EXISTS oa_entity_bank_account (
 id TEXT PRIMARY KEY,
 entity_id TEXT NOT NULL REFERENCES oa_entity(id) ON DELETE RESTRICT,
 bank_name TEXT NOT NULL CHECK(length(trim(bank_name))>0),
 bank_account TEXT NOT NULL CHECK(length(trim(bank_account))>0),
 bank_swift TEXT NOT NULL DEFAULT '',
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
 created_by TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 disabled_by TEXT,
 disabled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_entity_bank_active ON oa_entity_bank_account(entity_id,active,id);
