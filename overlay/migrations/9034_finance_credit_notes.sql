-- A credit note is a separate immutable accounting document; no original invoice amount is rewritten.
ALTER TABLE oa_finance_invoice ADD COLUMN document_kind TEXT NOT NULL DEFAULT 'invoice' CHECK(document_kind IN ('invoice','credit_note'));
ALTER TABLE oa_finance_invoice ADD COLUMN original_invoice_number TEXT NOT NULL DEFAULT '';
ALTER TABLE oa_finance_invoice ADD COLUMN credit_invoice_id TEXT REFERENCES oa_finance_invoice(id);
DROP INDEX oa_finance_invoice_no_duplicate;
CREATE UNIQUE INDEX oa_finance_invoice_no_duplicate ON oa_finance_invoice(entity_id,party_root_id,direction,invoice_number) WHERE document_kind='invoice' AND status IN ('open','settlement_pending','settled') AND invoice_number<>'';
CREATE UNIQUE INDEX oa_credit_note_once ON oa_finance_invoice(entity_id,party_root_id,direction,invoice_number_key) WHERE document_kind='credit_note' AND status='settled';
CREATE INDEX oa_credit_target ON oa_finance_invoice(entity_id,credit_invoice_id,status);
DROP TRIGGER oa_finance_business_duplicate_open_insert;
DROP TRIGGER oa_finance_business_duplicate_open_update;
CREATE TRIGGER IF NOT EXISTS oa_finance_business_duplicate_open_insert
 BEFORE INSERT ON oa_finance_invoice
 WHEN NEW.status IN ('open','settlement_pending','settled')
  AND NEW.document_kind='invoice' AND NEW.invoice_number_key<>'' AND NEW.party_root_id IS NOT NULL
  AND EXISTS(SELECT 1 FROM oa_finance_invoice other
   WHERE other.document_kind='invoice' AND other.entity_id=NEW.entity_id AND other.direction=NEW.direction
    AND other.party_root_id=NEW.party_root_id AND other.invoice_number_key=NEW.invoice_number_key
    AND other.status IN ('open','settlement_pending','settled'))
 BEGIN SELECT RAISE(ABORT,'duplicate normalized invoice number for approved counterparty'); END;
CREATE TRIGGER IF NOT EXISTS oa_finance_business_duplicate_open_update
 BEFORE UPDATE OF status,direction,party_root_id,invoice_number_key,document_kind ON oa_finance_invoice
 WHEN NEW.status IN ('open','settlement_pending','settled')
  AND NEW.document_kind='invoice' AND NEW.invoice_number_key<>'' AND NEW.party_root_id IS NOT NULL
  AND EXISTS(SELECT 1 FROM oa_finance_invoice other
   WHERE other.id<>NEW.id AND other.document_kind='invoice' AND other.entity_id=NEW.entity_id
    AND other.direction=NEW.direction AND other.party_root_id=NEW.party_root_id
    AND other.invoice_number_key=NEW.invoice_number_key
    AND other.status IN ('open','settlement_pending','settled'))
 BEGIN SELECT RAISE(ABORT,'duplicate normalized invoice number for approved counterparty'); END;

-- All booked credits are posted via review of an existing document; never insert a booked credit directly.
CREATE TRIGGER oa_credit_insert_guard BEFORE INSERT ON oa_finance_invoice
WHEN NEW.credit_invoice_id IS NOT NULL OR (NEW.document_kind='credit_note' AND NEW.status NOT IN ('needs_review','rejected'))
BEGIN SELECT RAISE(ABORT,'credit note must be posted through review'); END;
CREATE TRIGGER oa_credit_duplicate_guard BEFORE UPDATE ON oa_finance_invoice
WHEN NEW.document_kind='credit_note' AND NEW.status='settled' AND OLD.status='needs_review' AND EXISTS(SELECT 1 FROM oa_finance_invoice c WHERE c.id<>NEW.id AND c.entity_id=NEW.entity_id AND c.direction=NEW.direction AND c.party_root_id=NEW.party_root_id AND c.document_kind='credit_note' AND c.status='settled' AND c.invoice_number_key=NEW.invoice_number_key)
BEGIN SELECT RAISE(ABORT,'credit note already applied'); END;
CREATE TRIGGER oa_credit_apply_guard BEFORE UPDATE ON oa_finance_invoice
WHEN NEW.document_kind='credit_note' AND NEW.status NOT IN ('needs_review','rejected') AND OLD.status='needs_review'
AND (NEW.status<>'settled' OR NEW.credit_invoice_id IS NULL OR NEW.credit_invoice_id=NEW.id OR NEW.amount_minor IS NULL OR typeof(NEW.amount_minor)<>'integer' OR NEW.amount_minor<=0 OR NEW.invoice_number_key='' OR NEW.original_invoice_number='' OR NEW.party_root_id IS NULL OR NEW.direction NOT IN ('ar','ap') OR NEW.currency IS NULL OR NOT EXISTS(
 SELECT 1 FROM oa_finance_invoice i
 WHERE i.id=NEW.credit_invoice_id AND i.entity_id=NEW.entity_id AND i.document_kind='invoice'
 AND i.party_root_id=NEW.party_root_id AND i.direction=NEW.direction AND i.currency=NEW.currency AND i.invoice_number=NEW.original_invoice_number AND i.status='open'
 AND NEW.amount_minor<=i.amount_minor
  -COALESCE((SELECT SUM(s.amount_minor) FROM oa_finance_settlement s WHERE s.entity_id=i.entity_id AND s.invoice_id=i.id AND s.status IN ('approved','pending')),0)
  -COALESCE((SELECT SUM(c.amount_minor) FROM oa_finance_invoice c WHERE c.entity_id=i.entity_id AND c.credit_invoice_id=i.id AND c.document_kind='credit_note' AND c.status='settled'),0)
))
BEGIN SELECT RAISE(ABORT,'credit note invalid target or insufficient balance'); END;
CREATE TRIGGER oa_credit_immutable BEFORE UPDATE ON oa_finance_invoice
WHEN (OLD.document_kind='credit_note' AND OLD.status='settled') OR (OLD.status<>'needs_review' AND NEW.document_kind<>OLD.document_kind)
 OR (OLD.document_kind='invoice' AND EXISTS(SELECT 1 FROM oa_finance_invoice c WHERE c.entity_id=OLD.entity_id AND c.credit_invoice_id=OLD.id AND c.document_kind='credit_note' AND c.status='settled') AND (NEW.id<>OLD.id OR NEW.entity_id<>OLD.entity_id OR NEW.direction<>OLD.direction OR NEW.party_root_id IS NOT OLD.party_root_id OR NEW.currency IS NOT OLD.currency OR NEW.amount_minor IS NOT OLD.amount_minor OR NEW.invoice_number<>OLD.invoice_number OR NEW.invoice_number_key<>OLD.invoice_number_key))
 OR (NEW.credit_invoice_id IS NOT NULL AND (NEW.document_kind<>'credit_note' OR NEW.status<>'settled'))
 OR (OLD.status<>'needs_review' AND OLD.status<>'settled' AND NEW.document_kind='credit_note' AND NEW.status='settled')
BEGIN SELECT RAISE(ABORT,'credit note posting is immutable'); END;
CREATE TRIGGER oa_credit_no_delete BEFORE DELETE ON oa_finance_invoice WHEN OLD.document_kind='credit_note' AND OLD.status='settled'
BEGIN SELECT RAISE(ABORT,'credit note posting is immutable'); END;
CREATE TRIGGER oa_credit_apply_state AFTER UPDATE OF status ON oa_finance_invoice
WHEN OLD.status='needs_review' AND NEW.document_kind='credit_note' AND NEW.status='settled'
BEGIN
 UPDATE oa_finance_invoice SET status=CASE WHEN amount_minor=
 COALESCE((SELECT SUM(s.amount_minor) FROM oa_finance_settlement s WHERE s.entity_id=NEW.entity_id AND s.invoice_id=NEW.credit_invoice_id AND s.status='approved'),0)+
 COALESCE((SELECT SUM(c.amount_minor) FROM oa_finance_invoice c WHERE c.entity_id=NEW.entity_id AND c.credit_invoice_id=NEW.credit_invoice_id AND c.document_kind='credit_note' AND c.status='settled'),0)
 THEN 'settled' ELSE 'open' END,updated_at=CURRENT_TIMESTAMP
 WHERE id=NEW.credit_invoice_id AND entity_id=NEW.entity_id;
END;
DROP TRIGGER oa_finance_partial_submit_guard;
DROP TRIGGER oa_finance_partial_decide_guard;
DROP TRIGGER oa_finance_partial_decide_state;
CREATE TRIGGER oa_finance_partial_submit_guard BEFORE INSERT ON oa_finance_settlement
WHEN NEW.status<>'pending' OR NEW.amount_minor IS NULL OR NOT EXISTS(
 SELECT 1 FROM oa_finance_invoice i WHERE i.id=NEW.invoice_id AND i.entity_id=NEW.entity_id
 AND i.document_kind='invoice' AND i.status='open' AND i.amount_minor>0 AND i.currency IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM oa_finance_settlement prior WHERE prior.entity_id=i.entity_id AND prior.invoice_id=i.id AND prior.document_id=NEW.document_id AND prior.status IN ('approved','pending'))
 AND NEW.amount_minor<=i.amount_minor-COALESCE((SELECT SUM(c.amount_minor) FROM oa_finance_invoice c WHERE c.credit_invoice_id=i.id AND c.entity_id=i.entity_id AND c.document_kind='credit_note' AND c.status='settled'),0)-COALESCE((SELECT SUM(s.amount_minor) FROM oa_finance_settlement s WHERE s.entity_id=i.entity_id AND s.invoice_id=i.id AND s.status IN ('approved','pending')),0)
)
BEGIN SELECT RAISE(ABORT,'Invalid settlement amount or invoice state'); END;
-- Financial evidence is immutable after submission; assignment and decision metadata remain editable.
CREATE TRIGGER oa_finance_partial_decide_guard BEFORE UPDATE OF status ON oa_finance_settlement
WHEN NEW.status<>OLD.status AND (OLD.status<>'pending' OR NEW.status NOT IN ('approved','rejected') OR NOT EXISTS(
 SELECT 1 FROM oa_finance_invoice i WHERE i.id=OLD.invoice_id AND i.entity_id=OLD.entity_id AND i.status='settlement_pending'
 AND (NEW.status='rejected' OR (OLD.amount_minor IS NOT NULL AND OLD.amount_minor<=i.amount_minor-COALESCE((SELECT SUM(c.amount_minor) FROM oa_finance_invoice c WHERE c.credit_invoice_id=i.id AND c.entity_id=i.entity_id AND c.document_kind='credit_note' AND c.status='settled'),0)-COALESCE((SELECT SUM(s.amount_minor) FROM oa_finance_settlement s WHERE s.entity_id=i.entity_id AND s.invoice_id=i.id AND s.status='approved'),0)))
))
BEGIN SELECT RAISE(ABORT,'Invalid settlement decision or remaining balance'); END;
CREATE TRIGGER oa_finance_partial_decide_state AFTER UPDATE OF status ON oa_finance_settlement
WHEN OLD.status='pending' AND NEW.status IN ('approved','rejected')
BEGIN
 UPDATE oa_finance_invoice SET status=CASE WHEN COALESCE((SELECT SUM(s.amount_minor) FROM oa_finance_settlement s WHERE s.entity_id=NEW.entity_id AND s.invoice_id=NEW.invoice_id AND s.status='approved'),0)=amount_minor-COALESCE((SELECT SUM(c.amount_minor) FROM oa_finance_invoice c WHERE c.credit_invoice_id=NEW.invoice_id AND c.entity_id=NEW.entity_id AND c.document_kind='credit_note' AND c.status='settled'),0) THEN 'settled' ELSE 'open' END,updated_at=CURRENT_TIMESTAMP
 WHERE id=NEW.invoice_id AND entity_id=NEW.entity_id;
END;

DROP VIEW oa_finance_settlement_totals;
CREATE VIEW oa_finance_settlement_totals AS
WITH credits AS (SELECT entity_id,credit_invoice_id,SUM(amount_minor) AS credit_minor FROM oa_finance_invoice WHERE document_kind='credit_note' AND status='settled' GROUP BY entity_id,credit_invoice_id),
cash AS (SELECT entity_id,invoice_id,SUM(CASE WHEN status='approved' THEN amount_minor ELSE 0 END) AS paid_minor,SUM(CASE WHEN status='pending' THEN amount_minor ELSE 0 END) AS pending_minor FROM oa_finance_settlement GROUP BY entity_id,invoice_id)
SELECT i.id AS invoice_id,i.entity_id,
 CASE WHEN i.document_kind='credit_note' THEN 0 WHEN i.status='settled' THEN i.amount_minor-COALESCE(c.credit_minor,0) ELSE COALESCE(s.paid_minor,0) END AS paid_minor,
 COALESCE(s.pending_minor,0) AS pending_minor,COALESCE(c.credit_minor,0) AS credit_minor
FROM oa_finance_invoice i LEFT JOIN cash s ON s.invoice_id=i.id AND s.entity_id=i.entity_id
LEFT JOIN credits c ON c.credit_invoice_id=i.id AND c.entity_id=i.entity_id;
