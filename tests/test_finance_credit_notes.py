import pathlib,sqlite3,unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
class CreditNotes(unittest.TestCase):
 def setUp(self):
  self.db=sqlite3.connect(":memory:")
  self.db.execute("PRAGMA foreign_keys=ON")
  self.db.executescript("CREATE TABLE user(id TEXT PRIMARY KEY); CREATE TABLE oa_entity(id TEXT PRIMARY KEY); INSERT INTO user VALUES('u'); INSERT INTO oa_entity VALUES('e'),('other');")
  for name in ("9020_finance.sql","9026_finance_invoice_business_dedup.sql","9031_finance_partial_settlement.sql","9034_finance_credit_notes.sql"):
   self.db.executescript((ROOT/"overlay/migrations"/name).read_text())
  self.doc("inv","invoice")
  self.db.execute("INSERT INTO oa_finance_invoice(id,entity_id,direction,source,document_id,status,currency,amount_minor,party_root_id,invoice_number,invoice_number_key) VALUES('inv','e','ap','manual','inv','open','USD',100000,'party','INV-1','inv1')")
 def doc(self,id,purpose,entity='e'):
  self.db.execute("INSERT INTO oa_finance_document(id,entity_id,purpose,r2_key,original_name,content_type,size_bytes) VALUES(?,?,?,?,?,'application/pdf',5)",(id,entity,purpose,id,id+".pdf"))
 def draft(self,id,key='inv1',amount=30000,entity='e',currency='USD',party='party'):
  self.doc(id,'invoice',entity)
  self.db.execute("INSERT INTO oa_finance_invoice(id,entity_id,direction,source,document_id,currency,amount_minor,party_root_id,invoice_number,invoice_number_key,document_kind,original_invoice_number) VALUES(?,?,'ap','manual',?,?,?,?,?,?,'credit_note','INV-1')",(id,entity,id,currency,amount,party,key,key))
 def apply(self,id):
  return self.db.execute("UPDATE oa_finance_invoice SET credit_invoice_id='inv',status='settled' WHERE id=? AND status='needs_review' RETURNING id",(id,)).fetchone()
 def totals(self):
  return self.db.execute("SELECT i.status,i.amount_minor,t.paid_minor,t.pending_minor,t.credit_minor FROM oa_finance_invoice i JOIN oa_finance_settlement_totals t ON t.invoice_id=i.id AND t.entity_id=i.entity_id WHERE i.id='inv'").fetchone()
 def pay(self,id,amount,approve=True):
  self.doc(id,'settlement')
  self.db.execute("INSERT INTO oa_finance_settlement(id,entity_id,invoice_id,document_id,submitted_by,amount_minor) VALUES(?,'e','inv',?,'u',?)",(id,id,amount))
  if approve:self.db.execute("UPDATE oa_finance_settlement SET status='approved' WHERE id=?",(id,))
 def test_credit_and_cash(self):
  self.pay('p',20000);self.draft('cn')
  self.assertEqual(self.apply('cn'),('cn',))
  self.assertEqual(self.totals(),('open',100000,20000,0,30000))
  self.assertIsNone(self.apply('cn'))
  self.draft('dup')
  with self.assertRaises(sqlite3.IntegrityError):self.apply('dup')
  self.pay('p2',50000)
  self.assertEqual(self.totals(),('settled',100000,70000,0,30000))
  with self.assertRaises(sqlite3.IntegrityError):self.db.execute("UPDATE oa_finance_invoice SET amount_minor=1 WHERE id='inv'")
 def test_full_credit_not_cash(self):
  self.draft('cn',amount=100000);self.apply('cn')
  self.assertEqual(self.totals(),('settled',100000,0,0,100000))
  with self.assertRaises(sqlite3.IntegrityError):self.db.execute("UPDATE oa_finance_invoice SET amount_minor=1 WHERE id='cn'")
 def test_guards(self):
  for id,kwargs in [('x',{'entity':'other'}),('y',{'currency':'SGD'}),('z',{'party':'wrong'}),('over',{'amount':100001})]:
   self.draft(id,**kwargs)
   with self.assertRaises(sqlite3.IntegrityError):self.apply(id)
  self.draft('wrongref',key='wrongref');self.db.execute("UPDATE oa_finance_invoice SET original_invoice_number='OTHER' WHERE id='wrongref'")
  with self.assertRaises(sqlite3.IntegrityError):self.apply('wrongref')
  self.pay('pending',20000,False);self.draft('cn')
  with self.assertRaises(sqlite3.IntegrityError):self.apply('cn')
 def test_multiple_distinct_credits(self):
  self.draft('cn1',key='cn1',amount=30000);self.apply('cn1')
  self.draft('cn2',key='cn2',amount=70000);self.apply('cn2')
  self.assertEqual(self.totals(),('settled',100000,0,0,100000))
if __name__=="__main__":unittest.main()
