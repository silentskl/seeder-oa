import {resolveFinanceEntityAccess} from "@/lib/oa/finance-entity";
import {canManageParties,isOaSuperAdmin,canManageBilling} from "@/lib/oa/admin-permissions";
import {NextRequest,NextResponse} from "next/server";
import {getViewer} from "@/lib/auth-server";
import {all,audit,one,run} from "@/lib/oa/db";
import {EntityAccessError} from "@/lib/oa/entity";
import {bankCheck,clean,createInvoice,extractInvoice,mailAddress,normalizedBank,normalizedName,dueDatePlus30} from "@/lib/oa/finance";
import {getOaEnv} from "@/lib/oa/env";
import {runtimeFinanceAiSettings,publicFinanceAiSettings,recentFinanceAiCalls,FinanceAiError} from "@/lib/oa/finance-ai";
import {majorToMinor,normalizeCurrency} from "@/lib/oa/money";
import {validIsoDate} from "@/lib/oa/finance-dates";
import {listEntityBanks} from "@/lib/oa/finance-entity-banks";
import {invoiceReviewChecks,invoiceReviewVerified,entityBankCheck} from "@/lib/oa/finance-review-checks";
import {duplicateFields,findBusinessInvoiceDuplicate,invoiceNumberKey,counterpartyKey} from "@/lib/oa/finance-duplicates";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const financeHeaders={"Cache-Control":"private, no-store, max-age=0, must-revalidate","CDN-Cache-Control":"no-store","Cloudflare-CDN-Cache-Control":"no-store"};
const ok=(data:unknown,status=200)=>NextResponse.json({ok:true,data},{status,headers:financeHeaders});
const fail=(error:string,status=400)=>NextResponse.json({ok:false,error},{status,headers:financeHeaders});
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
function checkEmail(v:unknown){const s=clean(v,320);if(s&&!mailAddress(s))throw new Error("Invalid email address");return s.toLowerCase();}
function validDate(v:unknown){const s=String(v??"").trim();if(s&&!validIsoDate(s))throw new Error("Invalid YYYY-MM-DD date");return s||null;}
function partyType(v:unknown){const s=clean(v,12);if(!["supplier","customer","both"].includes(s))throw new Error("Invalid supplier/customer type");return s;}
async function adminAssignee(entity:string,userId:string,proposer:string,allowPartySelfAssignment=false){
 const member=await one<{user_id:string}>("SELECT user_id FROM oa_entity_member WHERE entity_id=? AND user_id=? AND role='admin' AND active=1",[entity,userId]);
 const superAdmin=await isOaSuperAdmin(userId);
 const allowed=allowPartySelfAssignment
  ? await canManageParties(userId,entity,!!member)
  : await canManageBilling(userId,entity);
 // Ordinary Entity administrators may self-review party proposals, but only
 // platform founders/super administrators may self-review receipt/payment proofs.
 if(!allowed||(userId===proposer&&!allowPartySelfAssignment&&!superAdmin))
  throw new Error(allowPartySelfAssignment?"Assignee must be an active Entity admin":"Assignee must be an active different Entity admin unless they are a super administrator");
 return userId;
}
function settlementDecisionBlock(row:{status:string;invoice_status:string;submitted_by:string;approver_user_id?:string|null}|null,userId:string,superAdmin:boolean){
 if(!row||row.status!=="pending"||row.invoice_status!=="settlement_pending")return "not_pending";
 if(row.submitted_by===userId&&!superAdmin)return "own_submission";
 if(row.approver_user_id&&row.approver_user_id!==userId)return "assigned_other";
 return null;
}
function withAccess(e:unknown){
 if(e instanceof EntityAccessError)return fail(e.message,e.status);
 const msg=errorText(e);
 if(/Invalid settlement amount or invoice state|Invalid settlement decision or remaining balance/.test(msg))return fail("Settlement amount or invoice state changed; refresh and retry",409);
 if(/credit note|credit_invoice|oa_credit_note_once/i.test(msg))return fail("Credit note cannot be applied twice, exceed original net invoice amount, or target a different invoice",409);
 if(/Settlement reversal|Invoice withdrawal|oa_finance_settlement_reversal/i.test(msg))return fail("Withdrawal or reversal not permitted; refresh and check active payments and credits",409);
 if(msg.includes("duplicate normalized invoice number for approved counterparty"))
  return fail("Duplicate normalized invoice number already booked for this company and counterparty.",409);
 if(/^(Invalid|Missing|Select|Invoice|Bank|Cannot|Assignee|Only|This|Party|Settlement|Duplicate|No |A |Proof|Enable|AI extraction|PDF invoice)/.test(msg))return fail(msg,409);
 console.error("OA finance operation failed",e);
 return fail("Finance operation failed",500);
}
async function accessFor(req:NextRequest,entity:unknown){
 const viewer=await getViewer();if(!viewer)throw new Error("UNAUTHORIZED");
 const access=await resolveFinanceEntityAccess(viewer.id,entity);
 return {viewer,access,entity:access.entityId};
}
export async function GET(request:NextRequest){
 try{
  const {access,entity}=await accessFor(request,request.nextUrl.searchParams.get("entity_id"));
  const view=clean(request.nextUrl.searchParams.get("view"),30);
  const partyManager=await canManageParties(access.userId,entity,access.role==="admin");
  const billing=await canManageBilling(access.userId,entity);
  const partyScope=request.nextUrl.searchParams.get("scope")==="parties";
  if(partyScope ? (!partyManager||!(view==="parties"||view==="config")) : !billing)
   return fail("Forbidden",403);
  if(view==="parties")return ok(await all<any>("SELECT * FROM oa_finance_party WHERE entity_id=?"+(partyScope?"":" AND status='approved'")+" ORDER BY created_at DESC,id DESC LIMIT 300",[entity]));
  if(view==="balances")return ok(await all<any>(
   "SELECT i.direction,i.currency,COUNT(*) AS invoice_count,SUM(i.amount_minor) AS amount_minor,SUM(t.paid_minor) AS paid_minor,SUM(t.pending_minor) AS pending_minor,SUM(MAX(0,i.amount_minor-t.paid_minor-t.credit_minor)) AS remaining_minor,SUM(CASE WHEN i.amount_minor>t.paid_minor+t.credit_minor THEN 1 ELSE 0 END) AS outstanding_count,SUM(CASE WHEN t.pending_minor>0 THEN 1 ELSE 0 END) AS pending_count,SUM(CASE WHEN t.paid_minor>0 THEN 1 ELSE 0 END) AS paid_count,SUM(t.credit_minor) AS credit_minor,SUM(MAX(0,t.paid_minor+t.credit_minor-i.amount_minor)) AS overpaid_minor FROM oa_finance_invoice i JOIN oa_finance_settlement_totals t ON t.entity_id=i.entity_id AND t.invoice_id=i.id WHERE i.entity_id=? AND i.document_kind='invoice' AND i.direction IN ('ar','ap') AND i.currency IS NOT NULL AND i.amount_minor>0 AND i.status IN ('open','settlement_pending','settled') GROUP BY i.direction,i.currency ORDER BY i.direction,i.currency",
   [entity]
  ));
  if(view==="invoices"){
   const offset=Number(request.nextUrl.searchParams.get("offset")||0);
   if(!Number.isSafeInteger(offset)||offset<0||offset>1000000)return fail("Invalid invoice page offset");
   const rows=await all<any>("SELECT i.*,t.paid_minor,t.pending_minor,t.credit_minor,CASE WHEN i.document_kind='credit_note' OR i.amount_minor IS NULL THEN NULL ELSE MAX(0,i.amount_minor-t.paid_minor-t.credit_minor) END AS remaining_minor,CASE WHEN i.document_kind='invoice' THEN MAX(0,t.paid_minor+t.credit_minor-COALESCE(i.amount_minor,0)) ELSE 0 END AS overpaid_minor,dup.invoice_number AS duplicate_of_number,dup.status AS duplicate_of_status,dup.document_id AS duplicate_of_document_id,p.company_name AS approved_party_name,p.bank_account AS approved_bank_account,d.original_name AS document_name,a.address AS source_mailbox,a.provider AS source_provider,l.outcome AS last_ai_outcome,l.http_status AS last_ai_http_status,l.response_status AS last_ai_response_status,l.finish_reason AS last_ai_finish_reason,l.output_tokens AS last_ai_output_tokens,l.reasoning_tokens AS last_ai_reasoning_tokens,l.output_types AS last_ai_output_types,l.request_id AS last_ai_request_id,l.created_at AS last_ai_at FROM oa_finance_invoice i JOIN oa_finance_settlement_totals t ON t.entity_id=i.entity_id AND t.invoice_id=i.id LEFT JOIN oa_finance_invoice dup ON dup.id=i.duplicate_of_invoice_id AND dup.entity_id=i.entity_id LEFT JOIN oa_finance_party p ON p.entity_id=i.entity_id AND p.root_id=i.party_root_id AND p.status='approved' LEFT JOIN oa_finance_document d ON d.id=i.document_id AND d.entity_id=i.entity_id LEFT JOIN oa_finance_mail_account a ON a.id=i.source_mail_account_id AND a.entity_id=i.entity_id LEFT JOIN oa_finance_ai_call_log l ON l.id=(SELECT d.id FROM oa_finance_ai_call_log d WHERE d.entity_id=i.entity_id AND d.invoice_id=i.id ORDER BY d.created_at DESC,d.id DESC LIMIT 1) WHERE i.entity_id=? ORDER BY i.created_at DESC,i.id DESC LIMIT 300 OFFSET ?",[entity,offset]);
   const entityBanks=await listEntityBanks(entity);
   return ok(rows.map(i=>{const expected=normalizedBank(i.approved_bank_account),received=normalizedBank(i.invoice_bank_account);return {...i,bank_check:i.document_kind==="credit_note"?"unverified":i.direction==="ar"?entityBankCheck(i,entityBanks):i.direction!=="ap"?"unverified":!i.approved_bank_account?"unverified":!expected||!received?"missing":expected===received?"match":"mismatch",approved_bank_account:undefined};}));
  }
  if(view==="settlements"){
   const invoiceId=clean(request.nextUrl.searchParams.get("invoice_id"),80);
   const rows=await all<any>("SELECT s.*,COALESCE(r.invoice_number,i.invoice_number) AS invoice_number,COALESCE(r.direction,i.direction) AS direction,COALESCE(r.currency,i.currency) AS currency,COALESCE(r.invoice_amount_minor,i.amount_minor) AS invoice_amount_minor,COALESCE(r.counterparty_name,i.counterparty_name) AS counterparty_name,r.reversed_at,r.reversed_by,r.reason AS reversal_reason,i.status AS invoice_status,d.original_name AS proof_name,u.name AS submitter_name,u.email AS submitter_email FROM oa_finance_settlement s JOIN oa_finance_invoice i ON i.id=s.invoice_id AND i.entity_id=s.entity_id JOIN oa_finance_document d ON d.id=s.document_id AND d.entity_id=s.entity_id LEFT JOIN user u ON u.id=s.submitted_by LEFT JOIN oa_finance_settlement_reversal r ON r.entity_id=s.entity_id AND r.settlement_id=s.id WHERE s.entity_id=?"+(invoiceId?" AND s.invoice_id=?":"")+" ORDER BY s.submitted_at DESC,s.id DESC LIMIT 300",invoiceId?[entity,invoiceId]:[entity]);
   const superAdmin=await isOaSuperAdmin(access.userId);
   return ok(rows.map(s=>({...s,decision_block_reason:settlementDecisionBlock(s,access.userId,superAdmin),self_review_allowed:superAdmin&&s.submitted_by===access.userId,can_reverse:superAdmin&&s.status==="approved"&&!s.reversed_at&&["open","settled"].includes(s.invoice_status)})));
  }
  if(view==="config"){
   if(partyScope){
    const approvers=await all<{id:string;name:string;email:string}>(
     "SELECT u.id,u.name,u.email FROM user u WHERE EXISTS(SELECT 1 FROM oa_entity_member m WHERE m.entity_id=? AND m.user_id=u.id AND m.active=1 AND m.role='admin') OR EXISTS(SELECT 1 FROM oa_entity_permission p JOIN oa_entity_member m ON m.entity_id=p.entity_id AND m.user_id=p.user_id AND m.active=1 WHERE p.entity_id=? AND p.user_id=u.id AND p.permission='finance.parties.manage') ORDER BY u.name,u.email",[entity,entity]);
    return ok({approvers,mailbox:"",receiveAddress:"",aiConfigured:false,resendConfigured:false});
   }
   const approvers=await all<{id:string;name:string;email:string;is_super_admin:number}>(`SELECT u.id,u.name,u.email,CASE WHEN EXISTS(SELECT 1 FROM oa_platform_administrator p WHERE p.user_id=u.id) THEN 1 ELSE 0 END AS is_super_admin FROM user u WHERE u.disabled_at IS NULL AND (EXISTS(SELECT 1 FROM oa_billing_permission p JOIN oa_entity_member m ON m.entity_id=p.entity_id AND m.user_id=p.user_id AND m.active=1 WHERE p.entity_id=? AND p.user_id=u.id AND p.permission='finance.billing.manage') OR EXISTS(SELECT 1 FROM oa_platform_administrator p WHERE p.user_id=u.id)) ORDER BY u.name,u.email`,[entity]);
   const entityBanks=await listEntityBanks(entity);
   const canManageEntityBanks=await isOaSuperAdmin(access.userId);
   if(access.role!=="admin")return ok({entityBanks,canManageEntityBanks,approvers,mailbox:"",receiveAddress:"",aiConfigured:false,resendConfigured:false,canConfigure:false});
   const mailbox=await one<{address:string;receive_address:string}>("SELECT address,receive_address FROM oa_finance_mailbox WHERE entity_id=?",[entity]);
   const ai=await publicFinanceAiSettings(entity);
   return ok({entityBanks,canManageEntityBanks,canConfigure:true,mailbox:mailbox?.address||"",receiveAddress:mailbox?.receive_address||"",approvers,aiConfigured:ai.enabled&&ai.api_key_configured||ai.legacy_environment_configured,resendConfigured:!!getOaEnv().financeResendApiKey&&!!getOaEnv().financeResendWebhookSecret});
  }
  return fail("Unknown finance view",404);
 }catch(e){if(errorText(e)==="UNAUTHORIZED")return fail("Unauthorized",401);return withAccess(e);}
}
export async function POST(request:NextRequest){
 try{
  const body=await request.json() as Record<string,any>;
  const {viewer,access,entity}=await accessFor(request,body.entity_id);
  const action=clean(body.action,40);
  if(action.startsWith("party_")){
   if(!await canManageParties(viewer.id,entity,access.role==="admin"))return fail("Forbidden",403);
  }else{
   if(!await canManageBilling(viewer.id,entity))return fail("Forbidden",403);
   if(action==="set_mailbox"&&access.role!=="admin")return fail("Forbidden",403);
  }
  if(action==="entity_bank_add"||action==="entity_bank_disable"){
   if(!await isOaSuperAdmin(viewer.id))return fail("Forbidden",403);
   if(action==="entity_bank_add"){
    const name=clean(body.bank_name,160),account=clean(body.bank_account,150),swift=clean(body.bank_swift,80).toUpperCase();
    if(!normalizedName(name)||!normalizedBank(account))return fail("Missing company bank name or account");
    if(swift&&!/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(swift))return fail("Invalid SWIFT/BIC");
    const id=crypto.randomUUID();
    await run("INSERT INTO oa_entity_bank_account(id,entity_id,bank_name,bank_account,bank_swift,created_by) VALUES(?,?,?,?,?,?)",[id,entity,name,account,swift,viewer.id]);
    await audit(viewer.id,"finance.entity_bank.add","entity_bank_account",id,{},entity);
    return ok({id},201);
   }
   const id=clean(body.id,80);
   const result=await run("UPDATE oa_entity_bank_account SET active=0,disabled_by=?,disabled_at=CURRENT_TIMESTAMP WHERE id=? AND entity_id=? AND active=1",[viewer.id,id,entity]);
   if(result.meta?.changes!==1)return fail("Bank account not found or already disabled",409);
   await audit(viewer.id,"finance.entity_bank.disable","entity_bank_account",id,{},entity);
   return ok({id});
  }
  if(action==="party_propose"){
   const name=clean(body.company_name,250);
   if(!name)throw new Error("Missing company name");
   const type=partyType(body.party_type),email=checkEmail(body.email);
   let root=clean(body.root_id,60),current=null as any;
   if(root){
    current=await one<any>("SELECT id,created_by FROM oa_finance_party WHERE root_id=? AND entity_id=? AND status='approved'",[root,entity]);
    if(!current)throw new Error("Party not found or unapproved");
   }else root=crypto.randomUUID();
   if(await one("SELECT id FROM oa_finance_party WHERE root_id=? AND entity_id=? AND status='pending'",[root,entity]))throw new Error("Party already has a pending change");
   const id=crypto.randomUUID(),assignee=clean(body.assigned_approver_user_id,80);
   if(assignee)await adminAssignee(entity,assignee,viewer.id,true);
   await run("INSERT INTO oa_finance_party(id,entity_id,root_id,party_type,company_name,address,contact_name,email,phone,bank_name,bank_account,bank_swift,status,created_by,assigned_approver_user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    [id,entity,root,type,name,clean(body.address,1500),clean(body.contact_name,150),email,clean(body.phone,90),clean(body.bank_name,160),clean(body.bank_account,150),clean(body.bank_swift,80),"pending",viewer.id,assignee||null]);
   await audit(viewer.id,"finance.party.propose","finance_party",id,{root,type,change:!!current,assignee:assignee||null},entity);
   return ok({id,root_id:root,status:"pending"},201);
  }
  if(action==="set_mailbox"){
   const address=checkEmail(body.address);
   if(!/^payable@[^@]+$/.test(address))throw new Error("Invalid mailbox: use payable@your-company-domain");
   const duplicateDirect=await one("SELECT id FROM oa_finance_mail_account WHERE address=? OR address=?",[address,address]);
   if(duplicateDirect)throw new Error("Mailbox already connected via direct Microsoft/Alibaba API");
   const receiveAddress=body.receive_address?checkEmail(body.receive_address):address;
   if(!receiveAddress)throw new Error("Invalid receiving/forwarding address");
   await run("INSERT INTO oa_finance_mailbox(entity_id,address,receive_address,updated_by) VALUES(?,?,?,?) ON CONFLICT(entity_id) DO UPDATE SET address=excluded.address,receive_address=excluded.receive_address,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP",[entity,address,receiveAddress,viewer.id]);
   await audit(viewer.id,"finance.mailbox.configure","finance_mailbox",entity,{address,receiveAddress},entity);
   return ok({address,receiveAddress});
  }
  if(action==="party_assign"){
   const id=clean(body.id,80),row=await one<any>("SELECT created_by,status FROM oa_finance_party WHERE id=? AND entity_id=?",[id,entity]);
   if(!row||row.status!=="pending")throw new Error("Party proposal is not pending");
   const assignee=await adminAssignee(entity,clean(body.approver_id,80),row.created_by,true);
   await run("UPDATE oa_finance_party SET assigned_approver_user_id=? WHERE entity_id=? AND id=? AND status='pending'",[assignee,entity,id]);
   await audit(viewer.id,"finance.party.assign","finance_party",id,{assignee},entity);
   return ok({status:"pending",assignee});
  }
  if(action==="party_approve"||action==="party_reject"){
   const id=clean(body.id,80),row=await one<any>("SELECT * FROM oa_finance_party WHERE id=? AND entity_id=? AND status='pending'",[id,entity]);
   if(!row)throw new Error("Party proposal is no longer pending");
   // This route already requires an active Entity administrator for party decisions.
   // Allow admin-created party proposals to be approved/rejected by the creator.
   if(row.assigned_approver_user_id&&row.assigned_approver_user_id!==viewer.id)return fail("Assigned administrator only",403);
   const note=clean(body.note,1000);
   const db=getOaEnv().db;
   const updates=[];
   if(action==="party_approve")updates.push(db.prepare("UPDATE oa_finance_party SET status='superseded' WHERE entity_id=? AND root_id=? AND status='approved' AND EXISTS(SELECT 1 FROM oa_finance_party p WHERE p.id=? AND p.entity_id=? AND p.status='pending')").bind(entity,row.root_id,id,entity));
   updates.push(db.prepare("UPDATE oa_finance_party SET status=?,approved_by=?,approved_at=CURRENT_TIMESTAMP,decision_note=? WHERE id=? AND entity_id=? AND status='pending'").bind(action==="party_approve"?"approved":"rejected",viewer.id,note||null,id,entity));
   const result=await db.batch(updates);
   if(result[result.length-1].meta?.changes!==1)throw new Error("Party proposal was already processed");
   await audit(viewer.id,action==="party_approve"?"finance.party.approve":"finance.party.reject","finance_party",id,{root:row.root_id,note,selfApproved:row.created_by===viewer.id},entity);
   return ok({status:action==="party_approve"?"approved":"rejected"});
  }
  if(action==="invoice_import"){
   const requestedDirection=body.direction==null?undefined:body.direction;
   if(requestedDirection!==undefined&&requestedDirection!=="ar"&&requestedDirection!=="ap")return fail("Invalid invoice direction",400);
   const documentId=clean(body.document_id,90);
   const doc=await one<any>("SELECT * FROM oa_finance_document WHERE id=? AND entity_id=? AND purpose='invoice'",[documentId,entity]);
   if(!doc)throw new Error("Invoice document not found");
   const existing=await one<{id:string}>("SELECT id FROM oa_finance_invoice WHERE entity_id=? AND document_id=?",[entity,documentId]);
   if(existing)return ok({id:existing.id,duplicate:true});
   if(doc.uploaded_by!==viewer.id)return fail("Forbidden",403);
   const object=await getOaEnv().uploads.get(doc.r2_key);if(!object)throw new Error("Invoice document bytes missing");
   const parsed=await extractInvoice({entityId:entity,bytes:new Uint8Array(await object.arrayBuffer()),type:doc.content_type,name:doc.original_name,subject:clean(body.subject,160),body:"",sender:"",requestedDirection});
   const id=await createInvoice({entityId:entity,documentId,source:"manual",sender:"",parsed});
   await audit(viewer.id,"finance.invoice.import","finance_invoice",id,{documentId,requestedDirection:requestedDirection||null,actualDirection:parsed.direction,extraction:parsed.extractionStatus},entity);
   return ok({id,status:"needs_review",direction:parsed.direction,extraction_status:parsed.extractionStatus,duplicate:false},201);
  }
  if(action==="invoice_reextract"){
   const id=clean(body.id,80);

   const invoice=await one<any>(
    "SELECT i.id,i.sender_email,i.source,i.direction,d.r2_key,d.original_name,d.content_type FROM oa_finance_invoice i JOIN oa_finance_document d ON d.id=i.document_id AND d.entity_id=i.entity_id WHERE i.id=? AND i.entity_id=? AND i.status='needs_review'",
    [id,entity]);
   if(!invoice)throw new Error("Invoice is no longer awaiting review");
   const object=await getOaEnv().uploads.get(invoice.r2_key);
   if(!object)throw new Error("Invoice document not found in private storage");
   try{
    if(!await runtimeFinanceAiSettings(entity))throw new Error("Enable and configure company invoice AI before re-extraction");
    const parsed=await extractInvoice({entityId:entity,bytes:new Uint8Array(await object.arrayBuffer()),
     type:invoice.content_type,name:invoice.original_name,subject:"",body:"",sender:invoice.sender_email,
     invoiceId:id,throwOnAiFailure:true,requestedDirection:invoice.source==="manual"&&(invoice.direction==="ar"||invoice.direction==="ap")?invoice.direction:undefined});
    if(parsed.extractionStatus!=="extracted")throw new Error("AI returned no extracted fields");
    const probe={documentKind:parsed.documentKind,entityId:entity,invoiceId:id,invoiceNumber:parsed.invoiceNumber,direction:parsed.direction,
     partyRootId:parsed.partyRootId,counterpartyName:parsed.counterpartyName,invoiceDate:parsed.invoiceDate,
     currency:parsed.currency,amountMinor:parsed.amountMinor};
    const duplicate=await findBusinessInvoiceDuplicate(probe),d=duplicateFields(probe,duplicate);
    const result=await run(
     "UPDATE oa_finance_invoice SET direction=?,party_root_id=?,counterparty_name=?,invoice_number=?,invoice_date=?,due_date=?,due_date_inferred=?,currency=?,amount_minor=?,invoice_bank_account=?,invoice_bank_name=?,invoice_bank_swift=?,bank_check=?,extraction_status=?,extraction_note=?,invoice_number_key=?,counterparty_key=?,duplicate_of_invoice_id=?,duplicate_status=?,duplicate_reason=?,duplicate_decision_note='',duplicate_decided_by=NULL,duplicate_decided_at=NULL,document_kind=?,original_invoice_number=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND entity_id=? AND status='needs_review'",
     [parsed.direction,parsed.partyRootId,parsed.counterpartyName,parsed.invoiceNumber,parsed.invoiceDate,parsed.dueDate,parsed.dueDateInferred?1:0,
      parsed.currency,parsed.amountMinor,parsed.bankAccount,parsed.bankName,parsed.bankSwift,parsed.bankCheck,parsed.extractionStatus,parsed.extractionNote,d.invoice_number_key,d.counterparty_key,d.duplicate_of_invoice_id,d.duplicate_status,d.duplicate_reason,parsed.documentKind,parsed.originalInvoiceNumber,id,entity]
    );
    if(result.meta?.changes!==1)throw new Error("Invoice was already reviewed");
    const diagnostics=await recentFinanceAiCalls(entity,id,1);
    if(duplicate)await audit(viewer.id,"finance.invoice.possible_duplicate","finance_invoice",id,{duplicateOf:duplicate.id,reason:duplicate.reason},entity);
    await audit(viewer.id,"finance.invoice.reextract","finance_invoice",id,{direction:parsed.direction,party:parsed.partyRootId,extraction:parsed.extractionStatus,diagnosticId:diagnostics[0]?.id||null},entity);
    return ok({id,direction:parsed.direction,extraction_status:parsed.extractionStatus,extraction_note:parsed.extractionNote,duplicate_status:d.duplicate_status,duplicate_of_invoice_id:d.duplicate_of_invoice_id,diagnostic:diagnostics[0]||null});
   }catch(error){
    const message=error instanceof Error?error.message:"AI re-extraction failed";
    const safeNote=("Latest AI re-extraction failed: "+message).slice(0,380);
    // Do not overwrite invoice data or its approval state on a failed retry;
    // update the stale original error with the current attempt's failure.
    await run("UPDATE oa_finance_invoice SET extraction_note=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND entity_id=? AND status='needs_review'",
     [safeNote,id,entity]);
    const diagnostics=await recentFinanceAiCalls(entity,id,1);
    await audit(viewer.id,"finance.invoice.reextract_failed","finance_invoice",id,
     {diagnosticId:diagnostics[0]?.id||null,errorCode:diagnostics[0]?.error_code||"NO_RESULT"},entity);
    return NextResponse.json({ok:false,error:message,diagnostic:diagnostics[0]||null},{status:error instanceof FinanceAiError?422:400});
   }
  }
  if(action==="invoice_duplicate_confirm"||action==="invoice_duplicate_dismiss"){
   const id=clean(body.id,80),note=clean(body.note,500);
   const previous=await one<any>(
    "SELECT id,duplicate_status,duplicate_of_invoice_id,invoice_number FROM oa_finance_invoice WHERE id=? AND entity_id=? AND status='needs_review'",
    [id,entity]);
   if(!previous||previous.duplicate_status!=="possible"||!previous.duplicate_of_invoice_id)
    throw new Error("Invoice no longer has an unresolved duplicate warning");
   if(action==="invoice_duplicate_dismiss"&&note.length<8)
    throw new Error("Duplicate clearance requires an explanation (at least 8 characters)");
   if(action==="invoice_duplicate_confirm"&&!note)
    throw new Error("Duplicate confirmation requires a reason");
   const confirmed=action==="invoice_duplicate_confirm";
   const result=await run(
    "UPDATE oa_finance_invoice SET duplicate_status=?,duplicate_decision_note=?,duplicate_decided_by=?,duplicate_decided_at=CURRENT_TIMESTAMP,status=CASE WHEN ?=1 THEN 'rejected' ELSE status END,updated_at=CURRENT_TIMESTAMP WHERE id=? AND entity_id=? AND status='needs_review' AND duplicate_status='possible'",
    [confirmed?"confirmed":"dismissed",note,viewer.id,confirmed?1:0,id,entity]
   );
   if(result.meta?.changes!==1)throw new Error("Invoice duplicate decision was already processed");
   await audit(viewer.id,confirmed?"finance.invoice.duplicate_confirm":"finance.invoice.duplicate_dismiss",
    "finance_invoice",id,{duplicateOf:previous.duplicate_of_invoice_id,note},entity);
   return ok({id,status:confirmed?"rejected":"needs_review",duplicate_status:confirmed?"confirmed":"dismissed"});
  }
  if(action==="invoice_review"){
   const id=clean(body.id,80);
   const prev=await one<any>("SELECT * FROM oa_finance_invoice WHERE entity_id=? AND id=? AND status='needs_review'",[entity,id]);
   if(!prev)throw new Error("Invoice is not awaiting review");
   const direction=clean(body.direction,10);
   if(!["ar","ap"].includes(direction))throw new Error("Select AR or AP");
   const root=clean(body.party_root_id,80);
   const party=await one<any>("SELECT * FROM oa_finance_party WHERE entity_id=? AND root_id=? AND status='approved'",[entity,root]);
   if(!party||!(party.party_type==="both"||party.party_type===(direction==="ap"?"supplier":"customer")))throw new Error("Select an approved matching supplier/customer");
   const number=clean(body.invoice_number,100);if(!number)throw new Error("Missing invoice number");
   const currency=normalizeCurrency(body.currency);
   const kind=body.document_kind===undefined?prev.document_kind:body.document_kind;
   if(kind!=="invoice"&&kind!=="credit_note")return fail("Invalid document type",400);
   if(kind==="credit_note"){
    if(!normalizedName(body.counterparty_name)||normalizedName(body.counterparty_name)!==normalizedName(party.company_name))return fail("Credit note counterparty does not match approved company",409);
    const reference=clean(body.original_invoice_number,100),key=invoiceNumberKey(reference),noteKey=invoiceNumberKey(number);
    if(!key||!noteKey)return fail("Credit note requires its number and original invoice number",409);
    const raw=String(body.amount??"").trim();
    const digits=new Intl.NumberFormat("en",{style:"currency",currency}).resolvedOptions().maximumFractionDigits??2;
    if(!/^-?[0-9]+(?:[.][0-9]+)?$/.test(raw)||(raw.split(".")[1]||"").length>digits)return fail("Invalid credit note amount",400);
    const credit=majorToMinor(raw.replace(/^-/,""),currency);
    if(credit<=0)return fail("Invalid credit note amount",400);
    const targets=await all<{id:string;invoice_number:string;status:string;credit_capacity_minor:number}>("SELECT i.id,i.invoice_number,i.status,i.amount_minor-t.credit_minor AS credit_capacity_minor FROM oa_finance_invoice i JOIN oa_finance_settlement_totals t ON t.invoice_id=i.id AND t.entity_id=i.entity_id WHERE i.entity_id=? AND i.direction=? AND i.party_root_id=? AND i.currency=? AND i.invoice_number_key=? AND i.document_kind='invoice' AND i.status IN ('open','settlement_pending','settled') LIMIT 2",[entity,direction,root,currency,key]);
    if(targets.length!==1)return fail("Credit note requires one matching approved original invoice",409);
    const target=targets[0];
    const duplicateCredit=await one<{id:string}>("SELECT id FROM oa_finance_invoice WHERE entity_id=? AND direction=? AND party_root_id=? AND document_kind='credit_note' AND status='settled' AND invoice_number_key=?",[entity,direction,root,noteKey]);
    if(duplicateCredit)return fail("Credit note cannot be applied twice",409);
    if(!["open","settled"].includes(target.status)||credit>target.credit_capacity_minor)return fail("Credit note exceeds original net invoice amount or original invoice has pending settlement",409);
    const changed=await one<{id:string}>("UPDATE oa_finance_invoice SET document_kind='credit_note',original_invoice_number=?,credit_invoice_id=?,direction=?,party_root_id=?,counterparty_name=?,counterparty_key=?,invoice_number=?,invoice_number_key=?,invoice_date=?,currency=?,amount_minor=?,due_date=NULL,due_date_inferred=0,bank_check='unverified',duplicate_status='none',duplicate_of_invoice_id=NULL,duplicate_reason='',status='settled',reviewed_by=?,reviewed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND entity_id=? AND status='needs_review' RETURNING id",[target.invoice_number,target.id,direction,root,party.company_name,counterpartyKey(party.company_name),number,noteKey,validDate(body.invoice_date),currency,credit,viewer.id,id,entity]);
    if(!changed)return fail("Invoice is not awaiting review",409);
    await audit(viewer.id,"finance.credit_note.apply","finance_invoice",id,{originalInvoiceId:target.id,creditMinor:credit,currency},entity);
    const original=await one<{id:string;status:string;paid_minor:number;pending_minor:number;credit_minor:number;remaining_minor:number;overpaid_minor:number}>("SELECT i.id,i.status,t.paid_minor,t.pending_minor,t.credit_minor,MAX(0,i.amount_minor-t.paid_minor-t.credit_minor) AS remaining_minor,MAX(0,t.paid_minor+t.credit_minor-i.amount_minor) AS overpaid_minor FROM oa_finance_invoice i JOIN oa_finance_settlement_totals t ON t.invoice_id=i.id AND t.entity_id=i.entity_id WHERE i.id=? AND i.entity_id=?",[target.id,entity]);
    return ok({id,status:"settled",document_kind:"credit_note",credit_invoice_id:target.id,credit_minor:credit,original_invoice_number:target.invoice_number,original});
   }
   // AR uses registered Entity accounts; AP uses the approved supplier.
   const entityBanks=direction==="ar"?await listEntityBanks(entity):[];
   // SWIFT is required for USD only; all other fields are always required.
   const checked=invoiceReviewChecks({direction,
    counterparty_name:clean(body.counterparty_name,300),
    invoice_bank_name:clean(body.invoice_bank_name,160),
    invoice_bank_account:clean(body.invoice_bank_account,150),
    invoice_bank_swift:clean(body.invoice_bank_swift,80),currency
   },party,entityBanks);
   if(!invoiceReviewVerified(checked)){
    return NextResponse.json({ok:false,error:"Invoice review mismatch; correct all required counterparty details before confirming the amount.",
     checks:checked},{status:409});
   }
   const amount=majorToMinor(body.amount,currency);if(amount<=0)throw new Error("Invalid invoice amount");
   const invoiceDate=validDate(body.invoice_date),submittedDue=validDate(body.due_date);
   const previousWasInferred=prev.due_date_inferred===1&&!!prev.due_date&&prev.due_date===submittedDue;
   const inferred=(!submittedDue&&!!invoiceDate)||(previousWasInferred&&prev.invoice_date!==invoiceDate);
   const dueDate=inferred?dueDatePlus30(invoiceDate):submittedDue;
   const account=clean(body.invoice_bank_account,150);
   const bank=direction==="ar"?"match":await bankCheck(entity,root,account);
   // For AP, the beneficiary account must match the currently approved supplier bank record.
   if(direction==="ap"&&bank!=="match")throw new Error("Bank account verification required before an AP invoice can be opened");
   const probe={entityId:entity,invoiceId:id,invoiceNumber:number,direction:direction as "ar"|"ap",
    partyRootId:root,counterpartyName:party.company_name,invoiceDate,
    currency,amountMinor:amount};
   const duplicate=await findBusinessInvoiceDuplicate(probe),d=duplicateFields(probe,duplicate);
   const dismissed=!!duplicate&&prev.duplicate_status==="dismissed"&&
    prev.duplicate_of_invoice_id===duplicate.id&&prev.invoice_number_key===d.invoice_number_key&&
    prev.direction===direction;
   if(duplicate&&dismissed&&["open","settlement_pending","settled"].includes(duplicate.status)){
    const booked=await one<{party_root_id:string|null}>(
     "SELECT party_root_id FROM oa_finance_invoice WHERE id=? AND entity_id=?",
     [duplicate.id,entity]);
    if(booked?.party_root_id===root)
     return fail("Duplicate invoice number is already booked for this counterparty. Clearing a warning cannot open the same invoice twice.",409);
   }
   if(duplicate&&!dismissed){
    await run(
     "UPDATE oa_finance_invoice SET invoice_number_key=?,counterparty_key=?,duplicate_of_invoice_id=?,duplicate_status='possible',duplicate_reason=?,duplicate_decision_note='',duplicate_decided_by=NULL,duplicate_decided_at=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=? AND entity_id=? AND status='needs_review'",
     [d.invoice_number_key,d.counterparty_key,duplicate.id,d.duplicate_reason,id,entity]
    );
    await audit(viewer.id,"finance.invoice.duplicate_review_blocked","finance_invoice",id,
     {duplicateOf:duplicate.id,reason:duplicate.reason},entity);
    return fail("Possible duplicate invoice: "+duplicate.invoice_number+
     ". Review the earlier invoice and confirm duplicate or clear the warning with an explanation before approval.",409);
   }
   const result=await run("UPDATE oa_finance_invoice SET direction=?,party_root_id=?,counterparty_name=?,invoice_number=?,invoice_date=?,due_date=?,due_date_inferred=?,currency=?,amount_minor=?,invoice_bank_account=?,invoice_bank_name=?,invoice_bank_swift=?,bank_check=?,invoice_number_key=?,counterparty_key=?,duplicate_of_invoice_id=?,duplicate_status=?,duplicate_reason=?,document_kind='invoice',original_invoice_number='',credit_invoice_id=NULL,status='open',reviewed_by=?,reviewed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND entity_id=? AND status='needs_review'",
    [direction,root,clean(body.counterparty_name,300),number,invoiceDate,dueDate,inferred?1:0,currency,amount,account,clean(body.invoice_bank_name,160),clean(body.invoice_bank_swift,80),bank,d.invoice_number_key,d.counterparty_key,d.duplicate_of_invoice_id,dismissed?"dismissed":"none",duplicate?.reason||"",viewer.id,id,entity]);
   if(result.meta?.changes!==1)throw new Error("Invoice was already reviewed");
   await audit(viewer.id,"finance.invoice.review","finance_invoice",id,{direction,root,bankCheck:bank},entity);
   return ok({status:"open",bank_check:bank});
  }
  if(action==="invoice_reject"){
   const id=clean(body.id,80);
   const result=await run("UPDATE oa_finance_invoice SET status='rejected',updated_at=CURRENT_TIMESTAMP WHERE id=? AND entity_id=? AND status='needs_review'",[id,entity]);
   if(result.meta?.changes!==1)throw new Error("Invoice is not awaiting review");
   await audit(viewer.id,"finance.invoice.reject","finance_invoice",id,{note:clean(body.note,1000)},entity);
   return ok({status:"rejected"});
  }
  if(action==="settlement_reverse"||action==="invoice_withdraw"){
   if(!await isOaSuperAdmin(viewer.id))return fail("Forbidden",403);
   const id=clean(body.id,80),reason=clean(body.reason,1000);
   if(reason.length<8)return fail("Withdrawal reason must contain at least 8 characters",400);
   if(action==="settlement_reverse"){
    const changed=await one<{settlement_id:string}>("INSERT INTO oa_finance_settlement_reversal(settlement_id,entity_id,reversed_by,reason,invoice_number,direction,currency,invoice_amount_minor,counterparty_name) SELECT s.id,s.entity_id,?,?,i.invoice_number,i.direction,i.currency,i.amount_minor,i.counterparty_name FROM oa_finance_settlement s JOIN oa_finance_invoice i ON i.id=s.invoice_id AND i.entity_id=s.entity_id WHERE s.id=? AND s.entity_id=? AND s.status='approved' AND NOT EXISTS(SELECT 1 FROM oa_finance_settlement_reversal r WHERE r.settlement_id=s.id AND r.entity_id=s.entity_id) RETURNING settlement_id",[viewer.id,reason,id,entity]);
    if(!changed)return fail("Settlement reversal not permitted or already reversed",409);
    await audit(viewer.id,"finance.settlement.reverse","finance_settlement",id,{reason},entity);
    return ok({id,status:"reversed"});
   }
   const changed=await one<{invoice_id:string}>("INSERT INTO oa_finance_invoice_withdrawal(id,entity_id,invoice_id,withdrawn_by,reason,snapshot_json) SELECT ?,i.entity_id,i.id,?,?,json_object('invoice_number',i.invoice_number,'direction',i.direction,'party_root_id',i.party_root_id,'counterparty_name',i.counterparty_name,'currency',i.currency,'amount_minor',i.amount_minor,'invoice_date',i.invoice_date,'due_date',i.due_date,'invoice_bank_account',i.invoice_bank_account,'invoice_bank_name',i.invoice_bank_name,'invoice_bank_swift',i.invoice_bank_swift,'reviewed_by',i.reviewed_by,'reviewed_at',i.reviewed_at,'document_id',i.document_id) FROM oa_finance_invoice i WHERE i.id=? AND i.entity_id=? AND i.document_kind='invoice' AND i.status='open' RETURNING invoice_id",[crypto.randomUUID(),viewer.id,reason,id,entity]);
   if(!changed)return fail("Invoice withdrawal not permitted",409);
   await audit(viewer.id,"finance.invoice.withdraw","finance_invoice",id,{reason},entity);
   return ok({id,status:"needs_review"});
  }
  if(action==="settlement_submit"){
   const invoiceId=clean(body.invoice_id,80),documentId=clean(body.document_id,80);
   const invoice=await one<any>("SELECT i.*,i.amount_minor-t.paid_minor-t.credit_minor AS remaining_minor FROM oa_finance_invoice i JOIN oa_finance_settlement_totals t ON t.entity_id=i.entity_id AND t.invoice_id=i.id WHERE i.entity_id=? AND i.id=? AND i.document_kind='invoice' AND i.status='open'",[entity,invoiceId]);
   const doc=await one<any>("SELECT id FROM oa_finance_document WHERE entity_id=? AND id=? AND purpose='settlement'",[entity,documentId]);
   if(!invoice||!doc)throw new Error("Invoice must be open and receipt/payment proof must be uploaded");
   const rawAmount=String(body.amount??"").trim();
   if(!/^\d+(?:\.\d+)?$/.test(rawAmount))return fail("Invalid settlement amount",400);
   const digits=new Intl.NumberFormat("en",{style:"currency",currency:invoice.currency}).resolvedOptions().maximumFractionDigits??2;
   if((rawAmount.split(".")[1]||"").length>digits)return fail("Invalid settlement amount precision",400);
   const amountMinor=majorToMinor(rawAmount,invoice.currency);
   if(amountMinor<=0||amountMinor>invoice.remaining_minor)return fail("Settlement amount must be positive and no greater than remaining balance",409);
   if(invoice.direction==="ap"&&await bankCheck(entity,invoice.party_root_id,invoice.invoice_bank_account)!=="match")
     throw new Error("Bank account changed: supplier payment requires re-verification");
   const id=crypto.randomUUID(),assignee=clean(body.approver_id,80);
   if(assignee)await adminAssignee(entity,assignee,viewer.id);
   // Database triggers reserve the balance and change invoice state atomically.
   await run("INSERT INTO oa_finance_settlement(id,entity_id,invoice_id,document_id,submitted_by,approver_user_id,amount_minor) VALUES(?,?,?,?,?,?,?)",[id,entity,invoiceId,documentId,viewer.id,assignee||null,amountMinor]);
   await audit(viewer.id,"finance.settlement.submit","finance_settlement",id,{invoiceId,documentId,assignee:assignee||null,amountMinor,currency:invoice.currency},entity);
   return ok({id,status:"pending"},201);
  }
  if(action==="settlement_assign"){
   const id=clean(body.id,80),row=await one<any>("SELECT submitted_by FROM oa_finance_settlement WHERE id=? AND entity_id=? AND status='pending'",[id,entity]);
   if(!row)throw new Error("Settlement is not pending");
   const assignee=await adminAssignee(entity,clean(body.approver_id,80),row.submitted_by);
   await run("UPDATE oa_finance_settlement SET approver_user_id=? WHERE id=? AND entity_id=? AND status='pending'",[assignee,entity,id]);
   await audit(viewer.id,"finance.settlement.assign","finance_settlement",id,{assignee},entity);
   return ok({assignee});
  }
  if(action==="settlement_approve"||action==="settlement_reject"){
   const id=clean(body.id,80),row=await one<any>("SELECT s.*,i.direction,i.party_root_id,i.invoice_bank_account,i.status AS invoice_status FROM oa_finance_settlement s JOIN oa_finance_invoice i ON i.id=s.invoice_id AND i.entity_id=s.entity_id WHERE s.id=? AND s.entity_id=? AND s.status='pending'",[id,entity]);
   const superAdmin=await isOaSuperAdmin(viewer.id);
   const blocked=settlementDecisionBlock(row,viewer.id,superAdmin);
   if(!row||blocked==="not_pending")return fail("Settlement is no longer pending",409);
   if(blocked==="own_submission")return fail("Cannot approve or reject your own proof submission",403);
   if(blocked==="assigned_other")return fail("Assigned administrator only",403);
   if(action==="settlement_approve"&&row.direction==="ap"&&await bankCheck(entity,row.party_root_id,row.invoice_bank_account)!=="match")
     throw new Error("Bank account mismatch: settlement approval blocked");
   const note=clean(body.note,1000),approve=action==="settlement_approve";
   // Assignment is rechecked in the write; the database updates the invoice atomically.
   // RETURNING identifies the directly updated proof, independent of D1's
   // affected-row metadata for the invoice state trigger.
   const changed=await one<{id:string;status:string;decided_at:string}>("UPDATE oa_finance_settlement SET status=?,decided_by=?,decided_at=CURRENT_TIMESTAMP,note=? WHERE id=? AND entity_id=? AND status='pending' AND (approver_user_id IS NULL OR approver_user_id=?) RETURNING id,status,decided_at",[approve?"approved":"rejected",viewer.id,note||null,id,entity,viewer.id]);
   if(!changed)throw new Error("Settlement approval conflict");
   const current=await one<any>("SELECT i.status,t.paid_minor,t.pending_minor,i.amount_minor-t.paid_minor-t.credit_minor AS remaining_minor FROM oa_finance_invoice i JOIN oa_finance_settlement_totals t ON t.entity_id=i.entity_id AND t.invoice_id=i.id WHERE i.id=? AND i.entity_id=?",[row.invoice_id,entity]);
   await audit(viewer.id,approve?"finance.settlement.approve":"finance.settlement.reject","finance_settlement",id,{invoiceId:row.invoice_id,note,submittedBy:row.submitted_by,selfReviewed:row.submitted_by===viewer.id,superAdmin,amountMinor:row.amount_minor,remainingMinor:current?.remaining_minor},entity);
   return ok({id:changed.id,status:changed.status,decided_at:changed.decided_at,invoice_id:row.invoice_id,invoice_status:current?.status,paid_minor:current?.paid_minor,pending_minor:current?.pending_minor,remaining_minor:current?.remaining_minor});
  }
  return fail("Unknown finance action",404);
 }catch(e){if(errorText(e)==="UNAUTHORIZED")return fail("Unauthorized",401);return withAccess(e);}
}