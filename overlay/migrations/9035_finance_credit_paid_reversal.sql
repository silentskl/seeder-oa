-- Cash and non-cash credit remain independent even after settlement.
ALTER TABLE oa_finance_invoice ADD COLUMN legacy_paid_minor INTEGER NOT NULL DEFAULT 0 CHECK(legacy_paid_minor>=0);
UPDATE oa_finance_invoice AS i SET legacy_paid_minor=MAX(0,
 (SELECT t.paid_minor FROM oa_finance_settlement_totals t WHERE t.entity_id=i.entity_id AND t.invoice_id=i.id)
 -COALESCE((SELECT SUM(s.amount_minor) FROM oa_finance_settlement s WHERE s.entity_id=i.entity_id AND s.invoice_id=i.id AND s.status='approved'),0))
WHERE i.document_kind='invoice' AND i.status='settled';
CREATE TABLE oa_finance_settlement_reversal(
 settlement_id TEXT PRIMARY KEY REFERENCES oa_finance_settlement(id),
 entity_id TEXT NOT NULL REFERENCES oa_entity(id), reversed_by TEXT NOT NULL REFERENCES user(id),
 reason TEXT NOT NULL CHECK(length(trim(reason))>=8), reversed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 invoice_number TEXT NOT NULL, direction TEXT NOT NULL, currency TEXT NOT NULL,
 invoice_amount_minor INTEGER NOT NULL, counterparty_name TEXT NOT NULL
);
CREATE INDEX oa_finance_reversal_entity ON oa_finance_settlement_reversal(entity_id,settlement_id);
CREATE TABLE oa_finance_invoice_withdrawal(
 id TEXT PRIMARY KEY, entity_id TEXT NOT NULL REFERENCES oa_entity(id),
 invoice_id TEXT NOT NULL REFERENCES oa_finance_invoice(id), withdrawn_by TEXT NOT NULL REFERENCES user(id),
 reason TEXT NOT NULL CHECK(length(trim(reason))>=8), snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
 withdrawn_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX oa_finance_withdrawal_invoice ON oa_finance_invoice_withdrawal(entity_id,invoice_id,withdrawn_at);
DROP VIEW oa_finance_settlement_totals;
CREATE VIEW oa_finance_settlement_totals AS
WITH credits AS (SELECT entity_id,credit_invoice_id,SUM(amount_minor) AS credit_minor FROM oa_finance_invoice WHERE document_kind='credit_note' AND status='settled' GROUP BY entity_id,credit_invoice_id),
cash AS (SELECT s.entity_id,s.invoice_id,SUM(CASE WHEN s.status='approved' AND r.settlement_id IS NULL THEN s.amount_minor ELSE 0 END) AS paid_minor,SUM(CASE WHEN s.status='pending' THEN s.amount_minor ELSE 0 END) AS pending_minor FROM oa_finance_settlement s LEFT JOIN oa_finance_settlement_reversal r ON r.entity_id=s.entity_id AND r.settlement_id=s.id GROUP BY s.entity_id,s.invoice_id)
SELECT i.id AS invoice_id,i.entity_id,
 CASE WHEN i.document_kind='credit_note' THEN 0 ELSE i.legacy_paid_minor+COALESCE(s.paid_minor,0) END AS paid_minor,
 COALESCE(s.pending_minor,0) AS pending_minor,COALESCE(c.credit_minor,0) AS credit_minor
FROM oa_finance_invoice i LEFT JOIN cash s ON s.invoice_id=i.id AND s.entity_id=i.entity_id
LEFT JOIN credits c ON c.credit_invoice_id=i.id AND c.entity_id=i.entity_id;
DROP TRIGGER oa_credit_apply_guard;
CREATE TRIGGER oa_credit_apply_guard BEFORE UPDATE ON oa_finance_invoice
WHEN NEW.document_kind='credit_note' AND NEW.status NOT IN ('needs_review','rejected') AND OLD.status='needs_review'
AND (NEW.status<>'settled' OR NEW.credit_invoice_id IS NULL OR NEW.credit_invoice_id=NEW.id OR NEW.amount_minor IS NULL OR typeof(NEW.amount_minor)<>'integer' OR NEW.amount_minor<=0 OR NEW.invoice_number_key='' OR NEW.original_invoice_number='' OR NEW.party_root_id IS NULL OR NEW.direction NOT IN ('ar','ap') OR NEW.currency IS NULL OR NOT EXISTS(
 SELECT 1 FROM oa_finance_invoice i JOIN oa_finance_settlement_totals t ON t.entity_id=i.entity_id AND t.invoice_id=i.id
 WHERE i.id=NEW.credit_invoice_id AND i.entity_id=NEW.entity_id AND i.document_kind='invoice'
 AND i.party_root_id=NEW.party_root_id AND i.direction=NEW.direction AND i.currency=NEW.currency AND i.invoice_number=NEW.original_invoice_number AND i.status IN ('open','settled')
 AND t.pending_minor=0 AND NEW.amount_minor<=i.amount_minor-t.credit_minor
))
BEGIN SELECT RAISE(ABORT,'credit note invalid target or exceeds original net invoice amount'); END;
DROP TRIGGER oa_credit_apply_state;
CREATE TRIGGER oa_credit_apply_state AFTER UPDATE OF status ON oa_finance_invoice
WHEN OLD.status='needs_review' AND NEW.document_kind='credit_note' AND NEW.status='settled'
BEGIN
 UPDATE oa_finance_invoice SET status=CASE WHEN amount_minor<=
 (SELECT t.paid_minor+t.credit_minor FROM oa_finance_settlement_totals t WHERE t.entity_id=NEW.entity_id AND t.invoice_id=NEW.credit_invoice_id)
 THEN 'settled' ELSE 'open' END,updated_at=CURRENT_TIMESTAMP
 WHERE id=NEW.credit_invoice_id AND entity_id=NEW.entity_id;
END;
DROP TRIGGER oa_finance_partial_submit_guard;
CREATE TRIGGER oa_finance_partial_submit_guard BEFORE INSERT ON oa_finance_settlement
WHEN NEW.status<>'pending' OR NEW.amount_minor IS NULL OR NOT EXISTS(
 SELECT 1 FROM oa_finance_invoice i JOIN oa_finance_settlement_totals t ON t.entity_id=i.entity_id AND t.invoice_id=i.id
 WHERE i.id=NEW.invoice_id AND i.entity_id=NEW.entity_id AND i.document_kind='invoice' AND i.status='open' AND i.currency IS NOT NULL AND i.amount_minor>0
 AND NOT EXISTS(SELECT 1 FROM oa_finance_settlement prior LEFT JOIN oa_finance_settlement_reversal r ON r.entity_id=prior.entity_id AND r.settlement_id=prior.id WHERE prior.entity_id=i.entity_id AND prior.invoice_id=i.id AND prior.document_id=NEW.document_id AND prior.status IN ('approved','pending') AND r.settlement_id IS NULL)
 AND NEW.amount_minor<=i.amount_minor-t.paid_minor-t.credit_minor-t.pending_minor
)
BEGIN SELECT RAISE(ABORT,'Invalid settlement amount or invoice state'); END;
DROP TRIGGER oa_finance_partial_decide_guard;
CREATE TRIGGER oa_finance_partial_decide_guard BEFORE UPDATE OF status ON oa_finance_settlement
WHEN NEW.status<>OLD.status AND (OLD.status<>'pending' OR NEW.status NOT IN ('approved','rejected') OR NOT EXISTS(
 SELECT 1 FROM oa_finance_invoice i JOIN oa_finance_settlement_totals t ON t.entity_id=i.entity_id AND t.invoice_id=i.id
 WHERE i.id=OLD.invoice_id AND i.entity_id=OLD.entity_id AND i.status='settlement_pending' AND i.document_kind='invoice'
 AND (NEW.status='rejected' OR (OLD.amount_minor IS NOT NULL AND OLD.amount_minor<=i.amount_minor-t.paid_minor-t.credit_minor))
))
BEGIN SELECT RAISE(ABORT,'Invalid settlement decision or remaining balance'); END;
DROP TRIGGER oa_finance_partial_decide_state;
CREATE TRIGGER oa_finance_partial_decide_state AFTER UPDATE OF status ON oa_finance_settlement
WHEN OLD.status='pending' AND NEW.status IN ('approved','rejected')
BEGIN
 UPDATE oa_finance_invoice SET status=CASE WHEN amount_minor<=
 (SELECT t.paid_minor+t.credit_minor FROM oa_finance_settlement_totals t WHERE t.entity_id=NEW.entity_id AND t.invoice_id=NEW.invoice_id)
 THEN 'settled' ELSE 'open' END,updated_at=CURRENT_TIMESTAMP
 WHERE id=NEW.invoice_id AND entity_id=NEW.entity_id;
END;
CREATE TRIGGER oa_finance_reversal_guard BEFORE INSERT ON oa_finance_settlement_reversal
WHEN NOT EXISTS(SELECT 1 FROM oa_platform_administrator WHERE user_id=NEW.reversed_by)
 OR NOT EXISTS(SELECT 1 FROM oa_finance_settlement s JOIN oa_finance_invoice i ON i.id=s.invoice_id AND i.entity_id=s.entity_id
 JOIN oa_finance_settlement_totals t ON t.invoice_id=i.id AND t.entity_id=i.entity_id
 WHERE s.id=NEW.settlement_id AND s.entity_id=NEW.entity_id AND s.status='approved' AND i.document_kind='invoice' AND i.status IN ('open','settled') AND t.pending_minor=0
 AND NEW.invoice_number=i.invoice_number AND NEW.direction=i.direction AND NEW.currency=i.currency AND NEW.invoice_amount_minor=i.amount_minor AND NEW.counterparty_name=i.counterparty_name)
BEGIN SELECT RAISE(ABORT,'Settlement reversal not permitted'); END;
CREATE TRIGGER oa_finance_reversal_state AFTER INSERT ON oa_finance_settlement_reversal
BEGIN
 UPDATE oa_finance_invoice SET status=CASE WHEN amount_minor<=
 (SELECT t.paid_minor+t.credit_minor FROM oa_finance_settlement_totals t WHERE t.entity_id=NEW.entity_id AND t.invoice_id=oa_finance_invoice.id)
 THEN 'settled' ELSE 'open' END,updated_at=CURRENT_TIMESTAMP
 WHERE entity_id=NEW.entity_id AND id=(SELECT invoice_id FROM oa_finance_settlement WHERE entity_id=NEW.entity_id AND id=NEW.settlement_id);
END;
CREATE TRIGGER oa_finance_reversal_immutable_update BEFORE UPDATE ON oa_finance_settlement_reversal BEGIN SELECT RAISE(ABORT,'Settlement reversal is immutable'); END;
CREATE TRIGGER oa_finance_reversal_immutable_delete BEFORE DELETE ON oa_finance_settlement_reversal BEGIN SELECT RAISE(ABORT,'Settlement reversal is immutable'); END;
CREATE TRIGGER oa_finance_withdrawal_guard BEFORE INSERT ON oa_finance_invoice_withdrawal
WHEN NOT EXISTS(SELECT 1 FROM oa_platform_administrator WHERE user_id=NEW.withdrawn_by)
 OR NOT EXISTS(SELECT 1 FROM oa_finance_invoice i JOIN oa_finance_settlement_totals t ON t.invoice_id=i.id AND t.entity_id=i.entity_id
 WHERE i.id=NEW.invoice_id AND i.entity_id=NEW.entity_id AND i.document_kind='invoice' AND i.status='open' AND t.paid_minor=0 AND t.pending_minor=0 AND t.credit_minor=0)
BEGIN SELECT RAISE(ABORT,'Invoice withdrawal requires no active payment or credit'); END;
CREATE TRIGGER oa_finance_withdrawal_state AFTER INSERT ON oa_finance_invoice_withdrawal
BEGIN UPDATE oa_finance_invoice SET status='needs_review',reviewed_by=NULL,reviewed_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=NEW.invoice_id AND entity_id=NEW.entity_id; END;
CREATE TRIGGER oa_finance_withdrawal_immutable_update BEFORE UPDATE ON oa_finance_invoice_withdrawal BEGIN SELECT RAISE(ABORT,'Invoice withdrawal is immutable'); END;
CREATE TRIGGER oa_finance_withdrawal_immutable_delete BEFORE DELETE ON oa_finance_invoice_withdrawal BEGIN SELECT RAISE(ABORT,'Invoice withdrawal is immutable'); END;
CREATE TRIGGER oa_finance_legacy_paid_immutable BEFORE UPDATE OF legacy_paid_minor ON oa_finance_invoice
WHEN NEW.legacy_paid_minor<>OLD.legacy_paid_minor BEGIN SELECT RAISE(ABORT,'Legacy cash balance is immutable'); END;
CREATE TRIGGER oa_finance_legacy_paid_insert_guard BEFORE INSERT ON oa_finance_invoice WHEN NEW.legacy_paid_minor<>0 BEGIN SELECT RAISE(ABORT,'Legacy cash balance cannot be assigned to new invoices'); END;
