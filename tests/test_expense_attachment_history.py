#!/usr/bin/env python3
"""Source and SQLite regressions for status-independent expense attachment history."""
from pathlib import Path
import re
import sqlite3
import unittest

ROOT=Path(__file__).resolve().parents[1]/"overlay"
API=(ROOT/"app/api/oa/route.ts").read_text()
UI=(ROOT/"components/oa/oa-console.tsx").read_text()

class ExpenseAttachmentHistory(unittest.TestCase):
 def test_history_uses_existing_item_loader_and_legacy_receipt(self):
  block=API.split('if (resource === "expenseHistory") {',1)[1].split('if (resource === "employees")',1)[0]
  self.assertIn('if (!admin) return fail("Forbidden",403)',block)
  self.assertIn('withExpenseItems(await all<Record<string,unknown>>',block)
  self.assertIn('x.receipt_file_id,f.original_name AS receipt_name',block)
  self.assertIn('f.entity_id=x.entity_id',block)
  self.assertIn('pageSize,(page-1)*pageSize]),companyId)',block)
  self.assertIn('if(status&&status!="ALL")'.replace('!=','!=='),block)
  self.assertIn('return ok({records,employees,totals',block)
 def test_shared_component_is_used_for_all_views_and_scoped_downloads(self):
  self.assertEqual(UI.count('<ExpenseAttachments claim={r}/>'),4)
  helper=UI.split('function ExpenseAttachments(',1)[1].split('async function api(',1)[0]
  self.assertIn('oaFileUrl(String(doc.id))',helper)
  self.assertIn('oaFileUrl(legacyId)',helper)
  self.assertIn('!linkedIds.has(legacyId)',helper)
  self.assertNotIn('claim.status',helper)
  self.assertIn('entity_id=${encodeURIComponent(selectedOaEntityId)}',UI)
 def test_history_query_includes_all_states_and_isolates_entities(self):
  db=sqlite3.connect(":memory:")
  db.executescript("""
   CREATE TABLE user(id TEXT, name TEXT, email TEXT);
   CREATE TABLE oa_expense_claim(id TEXT,user_id TEXT,category TEXT,status TEXT,expense_date TEXT,description TEXT,reimbursement_amount_minor INTEGER,reimbursement_currency TEXT,receipt_file_id TEXT,entity_id TEXT);
   CREATE TABLE oa_file(id TEXT,original_name TEXT,entity_id TEXT);
   INSERT INTO user VALUES('u','Employee','e@example.test');
   INSERT INTO oa_file VALUES('f','receipt.pdf','a'),('other','private.pdf','b');
  """)
  statuses=['submitted','approved','paid','rejected','cancelled']
  for i,status in enumerate(statuses):
   db.execute("INSERT INTO oa_expense_claim VALUES(?,?,?,?,?,?,?,?,?,?)",(str(i),'u','Travel',status,'2026-01-01','test',100,'SGD','f','a'))
  db.execute("INSERT INTO oa_expense_claim VALUES('x','u','Travel','paid','2026-01-01','other',100,'SGD','other','b')")
  block=API.split('const records=await withExpenseItems(await all<Record<string,unknown>>(`',1)[1].split('`',1)[0]
  rows=db.execute(block.replace('${filter}',"x.entity_id=?"),('a',25,0)).fetchall()
  self.assertEqual({r[3] for r in rows},set(statuses))
  self.assertEqual(len(rows),5)
  self.assertTrue(all(r[9]=='receipt.pdf' for r in rows))
  db.close()

if __name__=="__main__":unittest.main(verbosity=2)
