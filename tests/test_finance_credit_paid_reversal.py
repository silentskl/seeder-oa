import pathlib,sqlite3,unittest
from test_finance_credit_notes import CreditNotes
ROOT=pathlib.Path(__file__).resolve().parents[1]
class PaidCreditReversal(CreditNotes):
 def setUp(self):
  super().setUp()
  self.db.executescript("CREATE TABLE oa_platform_administrator(user_id TEXT PRIMARY KEY); INSERT INTO oa_platform_administrator VALUES('u'); INSERT INTO user VALUES('ordinary');")
  self.db.executescript((ROOT/"overlay/migrations/9035_finance_credit_paid_reversal.sql").read_text())
 def reverse(self,id,user='u',entity='e'):
  self.db.execute("INSERT INTO oa_finance_settlement_reversal(settlement_id,entity_id,reversed_by,reason,invoice_number,direction,currency,invoice_amount_minor,counterparty_name) SELECT s.id,?,?, 'Incorrect amount entered',i.invoice_number,i.direction,i.currency,i.amount_minor,i.counterparty_name FROM oa_finance_settlement s JOIN oa_finance_invoice i ON i.id=s.invoice_id AND i.entity_id=s.entity_id WHERE s.id=?",(entity,user,id))
 def withdraw(self,id='w'):
  self.db.execute("INSERT INTO oa_finance_invoice_withdrawal(id,entity_id,invoice_id,withdrawn_by,reason,snapshot_json) VALUES(?,'e','inv','u','Correct original invoice','{}')",(id,))
 def test_paid_credit_preserves_cash(self):
  self.pay('p',100000);self.draft('cn',amount=447);self.apply('cn')
  self.assertEqual(self.totals(),('settled',100000,100000,0,447))
  with self.assertRaises(sqlite3.IntegrityError):self.withdraw()
  self.reverse('p')
  self.assertEqual(self.totals(),('open',100000,0,0,447))
  self.assertEqual(self.db.execute("SELECT status FROM oa_finance_settlement WHERE id='p'").fetchone(),('approved',))
  with self.assertRaises(sqlite3.IntegrityError):self.reverse('p')
  with self.assertRaises(sqlite3.IntegrityError):self.withdraw()
  self.pay('corrected',99553)
  self.assertEqual(self.totals(),('settled',100000,99553,0,447))
 def test_reversal_and_invoice_withdrawal(self):
  self.pay('p',100000)
  for who,entity in [('ordinary','e'),('u','other')]:
   with self.assertRaises(sqlite3.IntegrityError):self.reverse('p',who,entity)
  with self.assertRaises(sqlite3.IntegrityError):self.withdraw()
  self.reverse('p')
  self.withdraw()
  self.assertEqual(self.totals(),('needs_review',100000,0,0,0))
  self.assertEqual(self.db.execute("SELECT count(*) FROM oa_finance_invoice_withdrawal").fetchone(),(1,))
  with self.assertRaises(sqlite3.IntegrityError):self.db.execute("DELETE FROM oa_finance_settlement_reversal")
 def test_partial_overpayment(self):
  self.pay('p',80000);self.draft('cn',amount=30000);self.apply('cn')
  self.assertEqual(self.totals(),('settled',100000,80000,0,30000))
 def test_ar_overpaid_totals(self):
  self.db.execute("UPDATE oa_finance_invoice SET direction='ar',amount_minor=30983 WHERE id='inv'")
  self.pay('p',30983);self.draft('cn',amount=447)
  self.db.execute("UPDATE oa_finance_invoice SET direction='ar' WHERE id='cn'")
  self.apply('cn')
  query=next(line.strip().strip(',').strip('"') for line in (ROOT/"overlay/app/api/oa/finance/route.ts").read_text().splitlines() if 'SUM(t.paid_minor) AS paid_minor' in line)
  self.assertEqual(self.db.execute(query,('e',)).fetchone(),('ar','USD',1,30983,30983,0,0,0,0,1,447,447))
 def test_pending_blocks_reversal(self):
  self.pay('p',20000);self.pay('p2',10000,False)
  with self.assertRaises(sqlite3.IntegrityError):self.reverse('p')
class LegacyPaidCredit(unittest.TestCase):
 def test_legacy_paid_with_no_proof(self):
  fixture=CreditNotes()
  fixture.setUp()
  db=fixture.db
  db.execute("UPDATE oa_finance_invoice SET status='settled' WHERE id='inv'")
  db.executescript("CREATE TABLE oa_platform_administrator(user_id TEXT PRIMARY KEY); INSERT INTO oa_platform_administrator VALUES('u');")
  db.executescript((ROOT/"overlay/migrations/9035_finance_credit_paid_reversal.sql").read_text())
  fixture.draft('cn',amount=447);fixture.apply('cn')
  self.assertEqual(fixture.totals(),('settled',100000,100000,0,447))
  self.assertEqual(db.execute("SELECT legacy_paid_minor FROM oa_finance_invoice WHERE id='inv'").fetchone(),(100000,))
  db.close()
if __name__=="__main__":unittest.main()
