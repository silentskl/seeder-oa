"use client";
import {FormEvent,useCallback,useEffect,useRef,useState} from "react";
import {MailAccountsPanel} from "./finance-mail-accounts";
import {FinanceAiPanel} from "./finance-ai-panel";
import {FinanceBalances,type FinanceBalanceRow} from "./finance-balances";
import {invoiceReviewChecks,invoiceReviewVerified} from "@/lib/oa/finance-review-checks";
import {useFinanceLanguage,financeTr,financeError} from "@/lib/oa/finance-i18n";
import {uploadInvoiceFile,isUploadTerminal,classifyInvoiceImport,type InvoiceUploadRow} from "@/lib/oa/invoice-upload";

type Row=Record<string,any>;
type Section="parties"|"ledger";
const input="w-full rounded-md border border-neutral-300 bg-white p-2 text-sm text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-white";
const btn="rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium hover:bg-neutral-100 disabled:opacity-40 dark:border-neutral-700 dark:hover:bg-neutral-900";
const primary=btn+" bg-neutral-900 text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-950";
const card="rounded-xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950";
const emptyParty={party_type:"supplier",company_name:"",address:"",contact_name:"",email:"",phone:"",bank_name:"",bank_account:"",bank_swift:"",root_id:"",assigned_approver_user_id:""};
const duplicateReasonLabel=(reason:string,lang:"en"|"zh")=>({same_fields:financeTr(lang,"Same number and details","发票号和信息一致"),amount_conflict:financeTr(lang,"Amount or currency differs","金额或币种不一致"),date_conflict:financeTr(lang,"Invoice date differs","开票日期不一致"),amount_and_date_conflict:financeTr(lang,"Amount and date differ","金额与日期不一致"),details_missing:financeTr(lang,"Some fields are missing","部分字段缺失"),legacy_same_number_party:financeTr(lang,"Historical duplicate candidate","历史疑似重复")} as Record<string,string>)[reason]||financeTr(lang,"Invoice number matches","发票编号相同");
function overdueDays(dueDate:unknown,status:unknown):number{
 if(!["open","settlement_pending","needs_review"].includes(String(status))||typeof dueDate!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(dueDate))return 0;
 const due=Date.parse(dueDate+"T00:00:00Z");
 if(!Number.isFinite(due))return 0;
 const today=new Date(),todayEpoch=Date.UTC(today.getFullYear(),today.getMonth(),today.getDate());
 return Math.max(0,Math.floor((todayEpoch-due)/86400000));
}
const emptyReview={id:"",document_kind:"invoice",original_invoice_number:"",direction:"ap",party_root_id:"",counterparty_name:"",invoice_number:"",invoice_date:"",due_date:"",currency:"SGD",amount:"",invoice_bank_account:"",invoice_bank_name:"",invoice_bank_swift:""};
function amount(minor:number|string|null,currency:string){
 try{const c=currency||"SGD",digits=new Intl.NumberFormat("en",{style:"currency",currency:c}).resolvedOptions().maximumFractionDigits??2;
 return new Intl.NumberFormat("en",{style:"currency",currency:c}).format(Number(minor||0)/(10**digits));}catch{return String(minor||"—");}
}
function major(minor:number|string|null,currency:string){
 try{const digits=new Intl.NumberFormat("en",{style:"currency",currency:currency||"SGD"}).resolvedOptions().maximumFractionDigits??2;
 return String(Number(minor||0)/10**digits);}catch{return "";}
}
async function request(entityId:string,action:string,data:Record<string,unknown>={}){
 const res=await fetch("/api/oa/finance",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({entity_id:entityId,action,...data})});
 const json=await res.json().catch(()=>null);
 if(!res.ok||!json?.ok)throw new Error(json?.error||"Finance HTTP "+res.status);
 return json.data;
}
let financeReadSequence=0;
const freshRead=()=> "&_fresh="+Date.now()+"-"+(++financeReadSequence);
async function fetchView(entityId:string,view:string,scope="ledger",invoiceId=""){
 const res=await fetch("/api/oa/finance?entity_id="+encodeURIComponent(entityId)+"&view="+encodeURIComponent(view)+freshRead()+"&scope="+encodeURIComponent(scope)+(invoiceId?"&invoice_id="+encodeURIComponent(invoiceId):""),{cache:"no-store"});
 const json=await res.json().catch(()=>null);
 if(!res.ok||!json?.ok)throw new Error(json?.error||"Unable to load "+view);
 return json.data;
}
async function fetchInvoicePage(entityId:string,offset:number){
 const res=await fetch("/api/oa/finance?entity_id="+encodeURIComponent(entityId)+"&view=invoices&offset="+encodeURIComponent(String(offset))+freshRead(),{cache:"no-store"});
 const result=await res.json().catch(()=>null);
 if(!res.ok||!result?.ok)throw new Error(result?.error||"Unable to load invoice page");
 return result.data as Row[];
}
async function upload(entityId:string,purpose:"invoice"|"settlement",file:File){
 const form=new FormData();form.set("entity_id",entityId);form.set("purpose",purpose);form.set("file",file);
 const res=await fetch("/api/oa/finance/documents",{method:"POST",body:form});
 const json=await res.json().catch(()=>null);
 if(!res.ok||!json?.ok)throw new Error(json?.error||"Attachment upload failed");
 return json.data.id as string;
}
const fileUrl=(entity:string,id:string)=>"/api/oa/finance/documents/"+encodeURIComponent(id)+"?entity_id="+encodeURIComponent(entity);
function Field({label,name,value,onChange,type="text",required=false,disabled=false}:{label:string;name:string;value:any;onChange:(v:string)=>void;type?:string;required?:boolean;disabled?:boolean}){
 return <label className="block text-xs font-medium"><span className="mb-1 block text-neutral-500">{label}</span><input className={input} name={name} type={type} value={value??""} required={required} disabled={disabled} onChange={e=>onChange(e.target.value)}/></label>;
}
function ProofForm({entity,invoice,busy,run,lang}:{entity:string;invoice:Row;busy:boolean;run:(task:()=>Promise<any>,message:string)=>Promise<void>;lang:"en"|"zh"}){
 const t=(en:string,zh:string)=>financeTr(lang,en,zh);
 const remaining=major(invoice.remaining_minor,invoice.currency);
 const digits=new Intl.NumberFormat("en",{style:"currency",currency:invoice.currency||"SGD"}).resolvedOptions().maximumFractionDigits??2;
 return <form className="flex flex-wrap items-center gap-2" onSubmit={e=>{
   e.preventDefault();const f=new FormData(e.currentTarget),file=f.get("file");
   if(!(file instanceof File)||!file.size)return;
   if(!window.confirm(t("Submit payment / receipt evidence for administrator approval?","确认提交收付款凭证供管理员审批？")))return;
   void run(async()=>{const document_id=await upload(entity,"settlement",file);await request(entity,"settlement_submit",{invoice_id:invoice.id,document_id,amount:f.get("amount"),approver_id:f.get("approver_id")||""});},t("Proof submitted for approval.","凭证已提交审批。"));
  }}>
  <label className="text-xs">{t("This payment / receipt amount","本次收付款金额")} ({invoice.currency})<input key={invoice.id+":"+remaining} className={input+" max-w-44"} name="amount" type="number" required min={1/10**digits} max={remaining} step={1/10**digits} defaultValue={remaining} disabled={busy}/></label>
  <input aria-label={t("Bank proof","银行凭证")} type="file" name="file" required accept=".pdf,.png,.jpg,.jpeg,.webp" className="max-w-52 text-xs"/>
  <button type="submit" className={btn} disabled={busy}>{invoice.direction==="ar"?t("Record receipt (upload proof)","登记收款（上传凭证）"):t("Record payment (upload proof)","登记付款（上传凭证）")}</button>
 </form>;
}
export function FinanceConsole({section}:{section:Section}){
 const [lang]=useFinanceLanguage();
 const t=(en:string,zh:string)=>financeTr(lang,en,zh);
 const selectedEntity=useRef("legacy-primary");
 const requestVersion=useRef(0);
 const [entity,setEntity]=useState("legacy-primary"),[entities,setEntities]=useState<Row[]>([]);
 const [parties,setParties]=useState<Row[]>([]),[invoices,setInvoices]=useState<Row[]>([]),[settlements,setSettlements]=useState<Row[]>([]);
 const settlementInvoiceRef=useRef("");
 const [settlementInvoice,setSettlementInvoice]=useState("");
 const [balances,setBalances]=useState<FinanceBalanceRow[]>([]);
 const [invoiceOffset,setInvoiceOffset]=useState(0),[hasMoreInvoices,setHasMoreInvoices]=useState(false);
 const [activeTab,setActiveTab]=useState<"data"|"config">("data");
 const [configTab,setConfigTab]=useState<"mailboxes"|"ai"|"calls"|"banks">("mailboxes");
 const [statusFilter,setStatusFilter]=useState("all");
 const [config,setConfig]=useState<Row>({mailbox:"",approvers:[],aiConfigured:false,resendConfigured:false});
 const [party,setParty]=useState<Row>({...emptyParty}),[review,setReview]=useState<Row>({...emptyReview});
 const [mailbox,setMailbox]=useState(""),[receiveAddress,setReceiveAddress]=useState(""),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
 const [error,setError]=useState(""),[notice,setNotice]=useState("");
 const [refreshWarning,setRefreshWarning]=useState(false);
 const [settlementFeedback,setSettlementFeedback]=useState<{id:string;error:string}|null>(null);
 const [reviewFeedback,setReviewFeedback]=useState<{id:string;error:string}|null>(null);
 const [reviewSuccess,setReviewSuccess]=useState("");
 const [directionFilter,setDirectionFilter]=useState("ar");
 const [uploadRows,setUploadRows]=useState<InvoiceUploadRow[]>([]);
 const [uploadRefreshing,setUploadRefreshing]=useState(false);
 const uploadLock=useRef(false);
 const load=useCallback(async(id:string)=>{
  if(id!==selectedEntity.current)return;
  const seq=++requestVersion.current;
  const isCurrent=()=>seq===requestVersion.current&&id===selectedEntity.current;
  // Each view refreshes independently. A failed mailbox/config request must
  // not prevent invoice, settlement or balance data from updating.
  async function refresh<T>(fetcher:()=>Promise<T>,apply:(value:T)=>void){
   let last:unknown;
   for(let attempt=0;attempt<2;attempt++){
    if(!isCurrent())return true;
    try{const value=await fetcher();if(isCurrent())apply(value);return true;}
    catch(e){last=e;}
   }
   console.warn("Finance view refresh failed",last);
   return false;
  }
  const jobs=[
   refresh(()=>fetchView(id,"parties",section==="parties"?"parties":"ledger"),setParties),
   refresh(()=>fetchView(id,"config",section==="parties"?"parties":"ledger"),c=>{setConfig(c);if(section!=="parties"){setMailbox(c.mailbox||"");setReceiveAddress(c.receiveAddress||c.mailbox||"");}})
  ];
  if(section!=="parties")jobs.push(
   refresh(()=>fetchInvoicePage(id,0),i=>{setInvoices(i);setInvoiceOffset(i.length);setHasMoreInvoices(i.length===300);}),
   settlementInvoiceRef.current?refresh(()=>fetchView(id,"settlements","ledger",settlementInvoiceRef.current),setSettlements):refresh(()=>fetchView(id,"settlements"),setSettlements),
   refresh(()=>fetchView(id,"balances"),setBalances)
  );
  const results=await Promise.all(jobs);
  if(isCurrent())setRefreshWarning(results.some(success=>!success));
 },[section]);
 useEffect(()=>{
  let active=true;
  (async()=>{
   const res=await fetch("/api/oa/finance/entities?scope="+(section==="parties"?"parties":"ledger"),{cache:"no-store"});const json=await res.json().catch(()=>null);
   if(!res.ok||!json?.ok)throw new Error((json?.error||"Finance permissions HTTP "+res.status)+(json?.reference?" · "+json.reference:""));
   const available:Row[]=section==="parties"?(json?.data?.entities||[]):(json?.data?.financeEntities||[]);
   const enabled=!!json?.data?.multiEntityEnabled;
   const shown=available.filter(x=>(x.role==="admin"||(section==="parties"?x.role==="parties_admin":x.role==="billing_admin"))&&(enabled||x.id==="legacy-primary"));
   if(!active)return;
   setEntities(shown);
   if(!shown.length){setError("Permission required");return;}
   const saved=window.sessionStorage.getItem("oa.selectedEntity");
   const id=shown.some(x=>x.id===saved)?saved||"legacy-primary":shown[0]?.id||"legacy-primary";
   selectedEntity.current=id;
   setEntity(id);
   await load(id);
  })().catch(e=>{if(active)setError(e instanceof Error?e.message:String(e));}).finally(()=>{if(active)setLoading(false);});
  return ()=>{active=false;};
 },[load,section]);
 async function run(task:()=>Promise<any>,message:string){
  const company=entity;
  setBusy(true);setError("");setNotice("");
  try{await task();if(selectedEntity.current===company)setNotice(message);}
  catch(e){if(selectedEntity.current===company)setError(e instanceof Error?e.message:String(e));}
  finally{
   // Refresh even on error so failed re-extractions replace the old stored note
   // with the latest diagnostic result from the server.
   try{await load(company);}
   catch(e){if(selectedEntity.current===company)setRefreshWarning(true);}
   setBusy(false);
  }
 }
 async function importFiles(files:File[],direction:"ar"|"ap"){
   if(busy||uploadLock.current||!files.length)return;
   const company=entity;
   uploadLock.current=true;setBusy(true);setError("");setNotice("");setUploadRefreshing(false);
   setUploadRows(files.map(file=>({name:file.name,size:file.size,state:"queued",percent:0})));
   let imported=0,manual=0,duplicates=0;const failures:string[]=[];
   const update=(index:number,patch:Partial<InvoiceUploadRow>)=>{
    if(selectedEntity.current===company)setUploadRows(rows=>rows.map((row,i)=>i===index?{...row,...patch}:row));
   };
   try{
    for(let index=0;index<files.length;index++){
     const file=files[index];let documentId:string|undefined;
     try{
      if(file.size<1||file.size>12*1024*1024)throw new Error(t("File must be between 1 byte and 12 MB","文件大小须在 1 字节至 12 MB 之间"));
      documentId=await uploadInvoiceFile(company,file,event=>update(index,{state:event.stage,percent:event.percent}));
      update(index,{state:"extracting",percent:100,documentId});
      const result=await request(company,"invoice_import",{document_id:documentId,direction});
      const state=classifyInvoiceImport(result);
      if(state==="duplicate")duplicates++;else{imported++;if(state==="manual")manual++;}
      update(index,{state,percent:100,direction:result.direction,documentId});
     }catch(e){
      const message=e instanceof Error?e.message:String(e);
      failures.push(file.name+": "+message);update(index,{state:"failed",error:message,documentId});
     }
    }
    if(selectedEntity.current===company){
     setStatusFilter("all");
     setNotice(t("Imported: ","已导入：")+imported+t(" · Manual extraction: "," · 需人工识别：")+manual+t(" · Duplicates: "," · 重复：")+duplicates+t(" · Errors: "," · 异常：")+failures.length);
     if(failures.length)setError(failures.join("\n"));
     setUploadRefreshing(true);
     try{await load(company);}catch(e){setError(String(e));}
     finally{setUploadRefreshing(false);}
    }
   }finally{uploadLock.current=false;setBusy(false);}
  }
 function selectEntity(id:string){
  if(uploadLock.current)return;
  setUploadRows([]);setUploadRefreshing(false);
  setSettlementFeedback(null);setRefreshWarning(false);
  selectedEntity.current=id;requestVersion.current++;settlementInvoiceRef.current="";setSettlementInvoice("");
  setEntity(id);setLoading(true);setError("");setNotice("");setReviewFeedback(null);setReviewSuccess("");setParty({...emptyParty});setReview({...emptyReview});setActiveTab("data");setConfigTab("mailboxes");setParties([]);setInvoices([]);setSettlements([]);setBalances([]);setConfig({});setInvoiceOffset(0);setHasMoreInvoices(false);
  window.sessionStorage.setItem("oa.selectedEntity",id);
  void load(id).catch(e=>setError(String(e))).finally(()=>setLoading(false));
 }
 async function loadMoreInvoices(){
  if(busy||!hasMoreInvoices)return;
  const company=entity;
  setBusy(true);setError("");
  try{
   const next=await fetchInvoicePage(company,invoiceOffset);
   if(selectedEntity.current!==company)return;
   setInvoices(prev=>{
    const ids=new Set(prev.map(x=>x.id));
    return [...prev,...next.filter(x=>!ids.has(x.id))];
   });
   setInvoiceOffset(prev=>prev+next.length);
   setHasMoreInvoices(next.length===300);
  }catch(e){setError(e instanceof Error?e.message:String(e));}
  finally{setBusy(false);}
 }
 const approved=parties.filter(p=>p.status==="approved"),pending=parties.filter(p=>p.status==="pending");
 const admins:Row[]=config.approvers||[];
 const approvedParty=approved.find(p=>p.root_id===review.party_root_id&&(p.party_type==="both"||p.party_type===(review.direction==="ap"?"supplier":"customer")));
 const checks=invoiceReviewChecks({direction:review.direction,counterparty_name:review.counterparty_name,invoice_bank_name:review.invoice_bank_name,invoice_bank_account:review.invoice_bank_account,invoice_bank_swift:review.invoice_bank_swift,currency:review.currency},approvedParty,config.entityBanks||[]);
 const isCreditReview=review.document_kind==="credit_note";
 const reviewVerified=!!approvedParty&&(isCreditReview?checks[0]?.status==="match":invoiceReviewVerified(checks));
 const shownInvoices=invoices.filter(i=>i.direction===directionFilter&&(statusFilter==="all"||(statusFilter==="overpaid"?Number(i.overpaid_minor)>0:statusFilter==="credit_note"?i.document_kind==="credit_note":statusFilter==="possible_duplicate"?i.duplicate_status==="possible":statusFilter==="partial"?Number(i.paid_minor)>0&&Number(i.remaining_minor)>0:statusFilter==="open"?i.status==="open"&&Number(i.paid_minor)===0:i.status===statusFilter)));
 async function submitInvoiceReview(){
  if(busy||!reviewVerified||!review.id)return;
  const company=entity,id=String(review.id),submitted={...review};
  const credit=submitted.document_kind==="credit_note";
  const message=credit?t("Credit Note applied.","贷项通知单已抵扣。"):t("Invoice reviewed and opened.","发票审核通过，已计入待结清账款。");
  setReviewFeedback(null);setReviewSuccess("");
  await run(async()=>{
   try{
    const result=await request(company,"invoice_review",submitted);
    if(selectedEntity.current!==company)return;
    if(credit&&result.status==="settled"){
     setInvoices(prev=>prev.map(row=>row.id===id?{...row,status:result.status,document_kind:"credit_note",credit_invoice_id:result.credit_invoice_id,original_invoice_number:result.original_invoice_number,invoice_number:submitted.invoice_number,invoice_date:submitted.invoice_date,currency:submitted.currency,direction:submitted.direction,party_root_id:submitted.party_root_id,counterparty_name:submitted.counterparty_name,approved_party_name:submitted.counterparty_name,amount_minor:result.credit_minor,due_date:null,due_date_inferred:0,duplicate_status:"none",duplicate_of_invoice_id:null,remaining_minor:null,paid_minor:0,pending_minor:0}:result.original&&row.id===result.original.id?{...row,...result.original}:row));
    }
    setReview({...emptyReview});setReviewSuccess(message);
   }catch(e){
    if(selectedEntity.current===company)setReviewFeedback({id,error:e instanceof Error?e.message:String(e)});
    throw e;
   }
  },message);
 }
 async function showInvoiceProofs(id:string){
  if(busy)return;
  const company=entity;
  setBusy(true);setError("");
  try{const rows=await fetchView(company,"settlements","ledger",id);if(selectedEntity.current!==company)return;settlementInvoiceRef.current=id;setSettlementInvoice(id);setSettlements(rows);document.getElementById("finance-settlement-proofs")?.scrollIntoView({behavior:"smooth",block:"start"});}
  catch(e){if(selectedEntity.current===company)setError(e instanceof Error?e.message:String(e));}
  finally{setBusy(false);}
 }
 async function withdrawFinance(action:"settlement_reverse"|"invoice_withdraw",id:string){
  if(busy)return;
  const reason=window.prompt(action==="settlement_reverse"?t("Reverse ONLY an incorrect receipt/payment approval. This does not refund money. Reason (at least 8 characters):","仅撤回错误的收付款确认，不代表实际退款。请输入撤回原因（至少8个字符）："):t("Return invoice to review. Reason (at least 8 characters):","将发票撤回待审核。请输入原因（至少8个字符）："));
  if(reason===null)return;
  if(reason.trim().length<8){setError(t("Withdrawal reason must contain at least 8 characters","撤回原因至少8个字符"));return;}
  if(!window.confirm(t("Confirm withdrawal? Original records will be retained.","确认撤回？原始记录将保留。")))return;
  await run(()=>request(entity,action,{id,reason}),t("Withdrawal recorded; balances refreshed.","撤回已记录，账款余额已刷新。"));
 }
 async function decideSettlement(s:Row,approve:boolean){
  if(busy||s.decision_block_reason)return;
  const note=approve?"":window.prompt(t("Rejection note","拒绝说明"));
  if(note===null)return;
  setSettlementFeedback(null);
  await run(async()=>{
   try{
    const result=await request(entity,approve?"settlement_approve":"settlement_reject",{id:s.id,note});
    // Apply confirmed server state immediately, then run() reloads all views.
    if(selectedEntity.current===entity){
     setSettlements(prev=>prev.map(row=>row.id===s.id?{...row,status:result.status,decided_at:result.decided_at,invoice_status:result.invoice_status,decision_block_reason:"not_pending",self_review_allowed:false}:row));
     if(result.invoice_status)setInvoices(prev=>prev.map(row=>row.id===s.invoice_id?{...row,status:result.invoice_status,paid_minor:result.paid_minor,pending_minor:result.pending_minor,remaining_minor:result.remaining_minor}:row));
    }
   }
   catch(e){setSettlementFeedback({id:s.id,error:e instanceof Error?e.message:String(e)});throw e;}
  },approve?(s.direction==="ar"?t("Receipt confirmed; invoice balance updated.","本次收款已确认，发票余额已更新。"):t("Payment confirmed; invoice balance updated.","本次付款已确认，发票余额已更新。")):t("Bank proof rejected.","银行凭证已拒绝。"));
 }
 const assignee=(assigned:string|null,action:string,id:string,excludedUser?:string)=>(
  <select aria-label="Assign approving admin" className={input+" max-w-52"} value={assigned||""} disabled={busy}
    onChange={e=>{if(e.target.value)void run(()=>request(entity,action,{id,approver_id:e.target.value}),t("Approver assigned.","已指派审批人。"));}}>
   <option value="">{t("Any other admin","任意其他管理员")}</option>{admins.filter(a=>a.id!==excludedUser||a.is_super_admin===1).map(a=><option key={a.id} value={a.id}>{a.name||a.email}</option>)}
  </select>
 );
 return <div className="mx-auto max-w-7xl space-y-4 p-4 md:p-6">
  <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-xl font-semibold">{section==="parties"?t("Suppliers & Customers","供应商与客户"):t("Finance · AR / AP","应收应付账款")}</h1>
   <p className="text-sm text-neutral-500">{t("Company-scoped records · administrator approval · audit trail","数据按公司隔离 · 管理员审批 · 全程审计")}</p></div>
   {entities.length>1&&<select disabled={busy} className={input+" max-w-72"} value={entity} onChange={e=>selectEntity(e.target.value)}>{entities.map(x=><option key={x.id} value={x.id}>{x.display_name}</option>)}</select>}
  </div>
  <div role="tablist" aria-label={section==="parties"?t("Suppliers and customers","供应商与客户"):t("AR and AP","应收应付")} className="flex gap-1 border-b border-neutral-200 pb-2 dark:border-neutral-800">
   {(["data","config"] as const).filter(tab=>tab==="data"||section==="parties"||config.canConfigure===true).map(tab=><button key={tab} type="button" role="tab" aria-selected={activeTab===tab}
    className={btn+(activeTab===tab?" bg-neutral-900 text-white dark:bg-white dark:text-black":"")}
    onClick={()=>setActiveTab(tab)}>{tab==="data"?t("Data","数据"):t("Configuration","配置")}</button>)}
  </div>
  {error&&<div role="alert" className="whitespace-pre-wrap rounded-md border border-red-300 p-3 text-sm text-red-700 dark:text-red-300">{financeError(lang,error)}{error.match(/ · ([0-9a-f-]{36})$/i)?.[1]&&lang==="zh"&&<span className="ml-2 break-all">{error.match(/ · ([0-9a-f-]{36})$/i)?.[1]}</span>}{!entities.length&&<button type="button" className={btn+" ml-2"} onClick={()=>window.location.reload()}>{t("Retry","重试")}</button>}</div>}
  {notice&&<div role="status" className="rounded-md border p-3 text-sm">{notice}</div>}
  {refreshWarning&&<div role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-amber-400 p-3 text-sm text-amber-800 dark:text-amber-200">{t("Some views could not be refreshed. The action result is separate; retry loading the latest data.","部分数据暂未刷新，操作结果不受影响。请重试加载最新数据。")}<button type="button" className={btn} disabled={busy} onClick={()=>{setBusy(true);void load(entity).finally(()=>setBusy(false));}}>{t("Refresh data","刷新数据")}</button></div>}
  {loading?<p className="text-sm text-neutral-500">{t("Loading finance records…","正在加载财务数据…")}</p>:!entities.length?null:section==="parties"?<>
   {activeTab==="config"&&<>
   <section className={card}>
    <h2 className="mb-3 font-semibold">{party.root_id?t("Propose a change to approved company","申请修改已批准企业资料"):t("Add supplier or customer","新增供应商或客户")}</h2>
     <p className="text-xs text-neutral-500">{t("Company administrators may approve counterparty proposals. Only super administrators may review their own receipt/payment proofs.","公司管理员可以审批供应商／客户资料申请；收付款凭证仅超级管理员可以自审，普通管理员仍须交叉审批。")}</p>
    <p className="mb-3 text-xs text-neutral-500">{t("New or updated bank details require approval before use.","新增或变更的银行信息须经审批才能生效。")}</p>
    <form className="space-y-3" onSubmit={e=>{e.preventDefault();void run(async()=>{await request(entity,"party_propose",party);setParty({...emptyParty});},t("Company proposal submitted.","公司资料申请已提交。"));}}>
     <div className="grid gap-3 md:grid-cols-3">
      <label className="text-xs">{t("Type","类型")}<select className={input+" mt-1"} value={party.party_type} onChange={e=>setParty(s=>({...s,party_type:e.target.value}))}>
       <option value="supplier">{t("Supplier","供应商")}</option><option value="customer">{t("Customer","客户")}</option><option value="both">{t("Both","两者")}</option></select></label>
      {([[t("Company name","公司名称"),"company_name"],[t("Address","地址"),"address"],[t("Contact name","联系人"),"contact_name"],[t("Email","电子邮箱"),"email"],[t("Telephone","电话"),"phone"],[t("Bank name","银行名称"),"bank_name"],[t("Bank account","银行账号"),"bank_account"],["SWIFT/BIC","bank_swift"]] as const).map(([label,k])=><Field key={k} label={label} name={k} value={party[k]}
       type={k==="email"?"email":"text"} required={k==="company_name"} onChange={v=>setParty(s=>({...s,[k]:v}))}/>)}
      <label className="text-xs">{t("Approving admin (optional)","审批管理员（可选）")}<select className={input+" mt-1"} value={party.assigned_approver_user_id||""} onChange={e=>setParty(s=>({...s,assigned_approver_user_id:e.target.value}))}>
       <option value="">{t("Any other admin","任意其他管理员")}</option>{admins.map(a=><option key={a.id} value={a.id}>{a.name||a.email}</option>)}</select></label>
     </div>
     <div className="flex gap-2"><button disabled={busy} className={primary}>{t("Submit for approval","提交审批")}</button>{party.root_id&&<button type="button" className={btn} onClick={()=>setParty({...emptyParty})}>{t("Cancel editing","取消编辑")}</button>}</div>
    </form>
   </section>
   <section className={card}><h2 className="mb-3 font-semibold">{t("Pending company approvals","待审批公司资料")} ({pending.length})</h2>
    {!pending.length?<p className="text-sm text-neutral-500">{t("No pending proposals.","暂无待审批申请。")}</p>:pending.map(p=><div key={p.id} className="mb-3 rounded-lg border p-3 text-sm dark:border-neutral-800">
     <div className="font-semibold">{p.company_name} · {p.party_type}</div>
     <p className="text-xs text-neutral-500">{p.address} · {p.contact_name} · {p.email} · {p.phone}</p>
     <p className="mt-1 text-xs">{t("Bank","银行")}: {p.bank_name} / {p.bank_account} / {p.bank_swift}</p>
     <p className="mb-2 text-xs text-neutral-500">{t("Requested by","申请人")} {p.created_by} · {p.created_at}</p>
     <div className="flex flex-wrap items-center gap-2">{assignee(p.assigned_approver_user_id,"party_assign",p.id)}
      <button className={primary} disabled={busy} onClick={()=>void run(()=>request(entity,"party_approve",{id:p.id}),t("Company approved.","公司资料已批准。"))}>{t("Approve","批准")}</button>
      <button className={btn} disabled={busy} onClick={()=>void run(()=>request(entity,"party_reject",{id:p.id,note:window.prompt(t("Rejection reason","拒绝原因"))||""}),t("Company change rejected.","公司资料变更已拒绝。"))}>{t("Reject","拒绝")}</button>
     </div>
    </div>)}
   </section>
   </>}
   {activeTab==="data"&&<>
   {(["supplier","customer"] as const).map(kind=><section key={kind} className={card}><h2 className="mb-3 font-semibold">{t("Approved","已批准")} {kind==="supplier"?t("Suppliers","供应商"):t("Customers","客户")} ({approved.filter(p=>p.party_type===kind||p.party_type==="both").length})</h2>
    <div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead><tr className="text-xs text-neutral-500">{[t("Company","公司"),t("Type","类型"),t("Contact","联系人"),t("Bank details","银行资料"),t("Manage","管理")].map(x=><th key={x} className="p-2">{x}</th>)}</tr></thead>
     <tbody>{approved.filter(p=>p.party_type===kind||p.party_type==="both").map(p=><tr key={p.id} className="border-t dark:border-neutral-800"><td className="p-2"><div className="font-semibold">{p.company_name}</div><div className="text-xs">{p.address}</div></td><td className="p-2">{p.party_type}</td>
      <td className="p-2">{p.contact_name}<div className="text-xs">{p.email} {p.phone}</div></td>
      <td className="p-2">{p.bank_name}<div className="text-xs">{p.bank_account} · {p.bank_swift}</div></td>
      <td className="p-2"><button className={btn} onClick={()=>{setParty({party_type:p.party_type,company_name:p.company_name,address:p.address,contact_name:p.contact_name,email:p.email,phone:p.phone,bank_name:p.bank_name,bank_account:p.bank_account,bank_swift:p.bank_swift,root_id:p.root_id,assigned_approver_user_id:""});setActiveTab("config");window.scrollTo({top:0,behavior:"smooth"});}}>{t("Propose change","申请修改")}</button></td>
     </tr>)}</tbody></table></div>
   </section>)}
   </>}
  </>:<>
   {activeTab==="config"&&config.canConfigure===true&&<>
   <div role="tablist" aria-label={t("Finance configuration","财务配置")} className="flex flex-wrap gap-2 border-b pb-2 dark:border-neutral-800">
    {([["mailboxes",t("Connected company mailboxes","企业财务邮箱")],["ai",t("ModelBridge AI settings","ModelBridge AI 设置")],["calls",t("Recent ModelBridge calls","最近 ModelBridge 调用")],["banks",t("Company receiving accounts","公司收款账户")]] as const).map(([tab,label])=><button type="button" key={tab} role="tab" aria-selected={configTab===tab} className={btn+(configTab===tab?" bg-neutral-900 text-white dark:bg-white dark:text-black":"")} onClick={()=>setConfigTab(tab)}>{label}</button>)}
   </div>
   {configTab==="ai"&&<FinanceAiPanel key={entity+"-ai"} entityId={entity} lang={lang} mode="settings"/>}
   {configTab==="calls"&&<FinanceAiPanel key={entity+"-calls"} entityId={entity} lang={lang} mode="calls"/>}
   {configTab==="banks"&&<section className={card}>
    <h2 className="mb-2 font-semibold">{t("Company receiving accounts","公司收款账户")}</h2>
    <p className="mb-3 text-sm">{t("AR uses these registered accounts of the selected company. Only super administrators can register or disable accounts.","应收发票与当前公司登记的收款账户核对。仅超级管理员可登记或停用账户。")}</p>
    {(config.entityBanks||[]).map((b:Row)=><div key={b.id} className="flex flex-wrap items-center gap-3 border-t py-2 text-sm"><span>{b.bank_name} · {b.bank_account} · {b.bank_swift||"—"}</span>{config.canManageEntityBanks&&<button type="button" className={btn} disabled={busy} onClick={()=>{if(window.confirm(t("Disable this receiving account?","确认停用此收款账户？")))void run(()=>request(entity,"entity_bank_disable",{id:b.id}),t("Account disabled.","账户已停用。"));}}>{t("Disable","停用")}</button>}</div>)}
    {!config.entityBanks?.length&&<p className="text-sm text-neutral-500">{t("No receiving accounts registered.","尚未登记公司收款账户。")}</p>}
    {config.canManageEntityBanks&&<form className="mt-3 grid gap-2 sm:grid-cols-3" onSubmit={e=>{e.preventDefault();const form=e.currentTarget;const f=new FormData(form);if(!window.confirm(t("Register this independently verified receiving account?","确认登记已独立核实的公司收款账户？")))return;void run(async()=>{await request(entity,"entity_bank_add",{bank_name:f.get("bank_name"),bank_account:f.get("bank_account"),bank_swift:f.get("bank_swift")});form.reset();},t("Account registered.","账户已登记。"));}}>
     {([["bank_name",t("Bank name","银行名称")],["bank_account",t("Bank account","银行账号")],["bank_swift","SWIFT/BIC"]] as const).map(([name,label])=><label key={name} className="text-xs">{label}<input name={name} className={input} required={name!=="bank_swift"} disabled={busy}/></label>)}
     <button className={primary} disabled={busy}>{t("Register account","登记账户")}</button>
    </form>}
   </section>}
   {configTab==="mailboxes"&&<>
   <MailAccountsPanel entityId={entity} lang={lang}/>
   <details className={card}><summary className="cursor-pointer font-semibold">{t("Legacy Resend forwarding (optional)","旧版 Resend 转发（可选）")}</summary>
   <section className="mt-3">
    <h2 className="text-sm font-semibold">{t("Resend mailbox configuration","Resend 邮箱配置")}</h2>
    <p className="mb-3 mt-1 text-xs text-neutral-500">{t("Use Resend Inbound or forward to a receiving address. The webhook must point to /api/oa/finance/inbound. Imported invoices require review.","可使用 Resend 入站邮件或转发邮箱，回调地址为 /api/oa/finance/inbound。导入发票仍需人工审核。")}</p>
    <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();void run(()=>request(entity,"set_mailbox",{address:mailbox,receive_address:receiveAddress}),t("Finance mailbox saved.","财务邮箱已保存。"));}}>
     <div className="min-w-64 flex-1"><Field label={t("Incoming invoice mailbox","发票接收邮箱")} name="mailbox" value={mailbox} type="email" required onChange={setMailbox}/></div>
     <div className="min-w-64 flex-1"><Field label={t("Actual Resend receiving address (if forwarded)","Resend 接收地址（如转发）")} name="receive_address" value={receiveAddress} type="email" onChange={setReceiveAddress}/></div>
     <button className={btn} disabled={busy}>{t("Save mailbox","保存邮箱")}</button>
    </form>
    <p className="mt-3 text-xs text-neutral-500">{t("Resend inbound","Resend 入站邮件")}: {config.resendConfigured?t("configured","已配置"):t("not configured","未配置")}</p>
   </section></details>
   
   </>}
   </>}
   {activeTab==="data"&&<>
   <FinanceBalances rows={balances} lang={lang}/>
   <section className={card}><div className="mb-3 flex flex-wrap items-center justify-between gap-2">
    <h2 className="font-semibold">{directionFilter==="ar"?t("Accounts Receivable","应收账款"):directionFilter==="ap"?t("Accounts Payable","应付账款"):t("Needs classification","待分类")} ({shownInvoices.length})</h2>
    <div className="flex flex-wrap items-center gap-2">
     {( [["ar",t("Accounts receivable","应收账款")],["ap",t("Accounts payable","应付账款")],["unknown",t("Unclassified","待分类")]] as const).map(([v,label])=><button key={v} type="button" className={btn+(directionFilter===v?" font-bold underline":"")} disabled={busy} onClick={()=>{setDirectionFilter(v);setStatusFilter("all");}}>{label}</button>)}
     <select aria-label={t("Filter invoice status","筛选发票状态")} className={input+" max-w-52"} value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}>
      <option value="all">{t("All statuses","全部状态")}</option><option value="overpaid">{t("Overpaid","多付款待处理")}</option><option value="credit_note">{t("Credit Notes","贷项通知单")}</option><option value="possible_duplicate">{t("Possible duplicates","疑似重复")}</option><option value="needs_review">{t("Needs review","待审核")}</option>
      <option value="open">{directionFilter==="ar"?t("Unreceived","未收款"):t("Unpaid","未付款")}</option>
      <option value="partial">{directionFilter==="ar"?t("Partially received","部分收款"):t("Partially paid","部分付款")}</option>
      <option value="settlement_pending">{t("Proof pending approval","凭证待审核")}</option>
      <option value="settled">{directionFilter==="ar"?t("Received","已收款"):t("Paid","已付款")}</option>
      <option value="rejected">{t("Rejected","已拒绝")}</option>
     </select>
    </div>
   </div>
    {directionFilter!=="unknown"&&<div className="mb-3 flex flex-wrap items-center gap-3 rounded-md border border-dashed p-3 dark:border-neutral-700" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy)void importFiles(Array.from(e.dataTransfer.files),directionFilter==="ar"?"ar":"ap");}}>
      <label className={primary+(busy?" opacity-50 cursor-not-allowed":" cursor-pointer")}>
       {t("Upload invoice","上传发票")}
       <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp" className="sr-only" disabled={busy} onChange={e=>{const files=Array.from(e.currentTarget.files||[]);e.currentTarget.value="";void importFiles(files,directionFilter==="ar"?"ar":"ap");}}/>
      </label>
      <span className="text-xs text-neutral-500">{t("Select or drop files · PDF/JPG/PNG/WebP · 12 MB each · AI extraction and review","选择或拖入文件 · PDF/JPG/PNG/WebP · 每份不超过 12 MB · AI 识别后审核")}</span>
      </div>}
      {uploadRows.length>0&&<section aria-label={t("Invoice upload progress","发票上传进度")} className="mb-3 space-y-3 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700">
       <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-medium text-sm" role="status">{t("Processed","已处理")} {uploadRows.filter(row=>isUploadTerminal(row.state)).length}/{uploadRows.length} · {uploadRefreshing?t("Refreshing records…","正在刷新账单…"):uploadRows.every(row=>isUploadTerminal(row.state))?t("Batch finished","批次处理结束"):t("Processing files…","正在处理文件…")}</div>
        {!busy&&<button type="button" className={btn} onClick={()=>setUploadRows([])}>{t("Dismiss","关闭记录")}</button>}
       </div>
       <progress className="h-2 w-full accent-emerald-600" aria-label={t("Batch completion","批次完成进度")} value={uploadRows.filter(row=>isUploadTerminal(row.state)).length} max={uploadRows.length}/>
       <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-600 dark:text-neutral-300">
        <span>{t("Awaiting review","已导入待审核")} {uploadRows.filter(r=>r.state==="imported").length}</span>
        <span>{t("Manual extraction","需人工识别")} {uploadRows.filter(r=>r.state==="manual").length}</span>
        <span>{t("Already imported","已导入重复")} {uploadRows.filter(r=>r.state==="duplicate").length}</span>
        <span>{t("Errors","异常")} {uploadRows.filter(r=>r.state==="failed").length}</span>
       </div>
       <div className="max-h-80 space-y-2 overflow-y-auto">
        {uploadRows.map((row,index)=>{
         const label={queued:t("Queued","等待上传"),uploading:t("Uploading file","正在上传文件"),saving:t("Awaiting storage confirmation","等待服务器保存确认"),extracting:t("AI extraction / creating invoice…","正在 AI 识别 / 创建发票…"),imported:t("Imported · pending review","已导入 · 待审核"),manual:t("Imported · manual extraction needed","已导入 · 需人工识别"),duplicate:t("Document already imported","文件已导入 · 重复"),failed:t("Request error · check records","处理异常 · 请核对账单")}[row.state];
         const color=row.state==="failed"?"text-red-700 dark:text-red-300":row.state==="manual"?"text-amber-700 dark:text-amber-300":row.state==="imported"||row.state==="duplicate"?"text-emerald-700 dark:text-emerald-300":"text-neutral-700 dark:text-neutral-200";
         return <div key={index} className="space-y-1 rounded-md border border-neutral-200 p-2.5 dark:border-neutral-800">
          <div className="flex flex-wrap items-center justify-between gap-1"><span className="min-w-0 break-all text-sm font-medium">{index+1}. {row.name}</span><span className={"text-xs font-medium "+color}>{label}{row.direction==="unknown"?" · "+t("Unclassified","待分类"):""}</span></div>
          <div className="text-xs text-neutral-500 dark:text-neutral-400">{(row.size/1024/1024).toFixed(2)} MB{row.percent!==null?" · "+t("Upload","上传")+" "+row.percent+"%":""}</div>
          {(row.state==="uploading"||row.state==="saving")&&<progress className="h-2 w-full accent-emerald-600" aria-label={row.name+" "+t("Upload progress","上传进度")} max={100} value={row.percent??undefined}/>}
          {row.state==="extracting"&&<progress className="h-2 w-full accent-emerald-600" aria-label={t("Waiting for invoice import","等待发票导入")}/>}
          {row.error&&<div className="break-words text-xs text-red-700 dark:text-red-300">{financeError(lang,row.error)}{row.documentId&&<div>{t("File saved; import not confirmed. Check records before re-uploading.","文件已保存，但导入未确认，请先核对账单再重新上传。")}</div>}</div>}
         </div>;
        })}
       </div>
      </section>}
     <div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead><tr className="text-xs text-neutral-500">{[t("Invoice","发票"),t("Counterparty / Type","往来单位与类型"),t("Amount / Due","金额与到期日"),t("Bank check","银行校验"),t("Status","状态"),t("Actions","操作")].map(t=><th key={t} className="p-2">{t}</th>)}</tr></thead><tbody>
     {shownInvoices.map(i=><tr key={i.id} className={"border-t align-top "+(overdueDays(i.due_date,i.status)>0?"bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-200":"dark:border-neutral-800")}>
      <td className="p-2"><div className="font-medium">{i.document_kind==="credit_note"?t("Credit Note","贷项通知单")+" · ":""}{i.invoice_number||t("Unrecognized","未识别")}</div>{i.document_kind==="credit_note"&&<div className="text-xs">{t("Original invoice","原发票")}: {i.original_invoice_number||"—"}</div>}<div className="text-xs">{i.invoice_date||"—"}</div><a className="text-xs underline" href={fileUrl(entity,i.document_id)}>{i.document_kind==="credit_note"?t("Original Credit Note","原始贷项通知单"):t("Original invoice","原始发票")}</a></td>
      <td className="p-2">{i.approved_party_name||i.counterparty_name||t("Unmatched","未匹配")}<div className="text-xs">{String(i.direction).toUpperCase()} · {i.source==="manual"?t("Manual upload","手动上传"):t("Email","邮件")}</div>{i.source_mailbox&&<div className="text-xs text-neutral-500">{i.source_mailbox} · {i.source_provider}</div>}</td>
      <td className="p-2">{i.amount_minor!=null?amount(i.document_kind==="credit_note"?-i.amount_minor:i.amount_minor,i.currency):"—"}{i.document_kind!=="credit_note"&&["open","settlement_pending","settled"].includes(i.status)&&<div className="mt-1 text-xs space-y-1"><div>{i.direction==="ar"?t("Received","已收款"):t("Paid","已付款")}: {amount(i.paid_minor,i.currency)}</div>{Number(i.credit_minor)>0&&<><div>{t("Credit Note applied","贷项抵扣")}: {amount(i.credit_minor,i.currency)}</div><div>{t("Net invoice amount","抵扣后净额")}: {amount(Number(i.amount_minor)-Number(i.credit_minor),i.currency)}</div></>}<div className="font-medium">{t("Remaining","剩余")}: {amount(i.remaining_minor,i.currency)}</div>{Number(i.overpaid_minor)>0&&<div className="font-semibold text-amber-700 dark:text-amber-300">{i.direction==="ar"?t("Customer overpayment · unresolved","客户多付款 · 待处理"):t("Supplier overpayment · unresolved","多付供应商 · 待处理")}: {amount(i.overpaid_minor,i.currency)}</div>}{Number(i.pending_minor)>0&&<div>{t("Pending approval","待审核")}: {amount(i.pending_minor,i.currency)}</div>}</div>}{i.document_kind!=="credit_note"&&<div className="text-xs">{t("Due","到期日")} {i.due_date||"—"}{i.due_date_inferred===1&&<span className="ml-1 text-amber-700 dark:text-amber-300">{t("(estimated +30 days)","（推算 +30 天）")}</span>}</div>}{i.document_kind!=="credit_note"&&overdueDays(i.due_date,i.status)>0&&<div className="text-xs font-bold text-red-700 dark:text-red-300">{t("Overdue by","已逾期")} {overdueDays(i.due_date,i.status)} {t("days","天")}</div>}</td>
      <td className="p-2">{i.document_kind==="credit_note"?<span className="text-xs text-neutral-500">{t("No payment","不涉及付款")}</span>:i.direction==="ar"?<span className="text-xs text-neutral-500">{t("AR receiving bank account","应收发票收款账户")}</span>:<span className={i.bank_check==="mismatch"?"text-red-600 font-semibold":""}>{i.bank_check}</span>}<div className="text-xs">{i.invoice_bank_account||t("No account","无银行账号")}</div></td>
      <td className="p-2"><span className="font-medium">{i.document_kind==="credit_note"&&i.status==="settled"?t("Credit applied","已抵扣"):Number(i.overpaid_minor)>0?t("Overpaid · unresolved","已结清 · 多付款待处理"):i.document_kind!=="credit_note"&&i.status==="settled"&&Number(i.credit_minor)>0?t("Settled","已结清"):i.status==="open"?(Number(i.paid_minor)>0?(i.direction==="ar"?t("Partially received","部分收款"):t("Partially paid","部分付款")):(i.direction==="ar"?t("Unreceived","未收款"):t("Unpaid","未付款"))):i.status==="settlement_pending"?t("Proof pending approval","待核销审核"):i.status==="settled"?(i.direction==="ar"?t("Received","已收款"):t("Paid","已付款")):i.status==="needs_review"?t("Needs review","待审核"):i.status}</span>
       <div className="text-xs">{i.extraction_note||""}</div>
       {i.duplicate_status==="possible"&&<div role="alert" className="mt-2 rounded-md border border-amber-500 bg-amber-50 p-2 text-xs text-amber-950 dark:bg-amber-950 dark:text-amber-100">
        <div className="font-semibold">{t("Possible duplicate invoice","疑似重复发票")}</div>
        <div>{duplicateReasonLabel(i.duplicate_reason,lang)}</div>
        <div>{t("Linked invoice","关联发票")}: <strong>{i.duplicate_of_number||i.duplicate_of_invoice_id||"Existing invoice"}</strong> · {i.duplicate_of_status||"—"}</div>
        {i.duplicate_of_document_id&&<a className="underline" href={fileUrl(entity,i.duplicate_of_document_id)} target="_blank" rel="noopener noreferrer">{t("Compare original invoice","对照原始发票")}</a>}
        <div className="mt-1">{t("Not booked until reviewed. Confirm or clear with a reason.","审核前不计入账款。请确认重复或填写理由排除。")}</div>
       </div>}
       {i.duplicate_status==="dismissed"&&<div className="mt-1 text-xs text-neutral-600 dark:text-neutral-300">{t("Duplicate warning cleared","重复提示已人工排除")} · {i.duplicate_decision_note}</div>}
       {i.duplicate_status==="confirmed"&&<div className="mt-1 text-xs text-neutral-500">{t("Confirmed duplicate (excluded from ledger)","已确认重复（不予入账）")}</div>}
       {i.last_ai_outcome&&<div className="mt-1 rounded border p-2 text-xs dark:border-neutral-700">
        <div className="font-medium">{t("Latest AI","最近 AI 调用")}: {i.last_ai_outcome} · HTTP {i.last_ai_http_status??"—"} · {i.last_ai_response_status||"—"}</div>
        <div>{t("Output tokens","输出 Token")}: {i.last_ai_output_tokens??"—"} · {t("Reasoning tokens","推理 Token")}: {i.last_ai_reasoning_tokens??"—"} · {t("Reason","原因")}: {i.last_ai_finish_reason||"—"}</div>
        <div>{t("Response shape","响应格式")}: {i.last_ai_output_types||"—"}</div>
        {i.last_ai_request_id&&<div>{t("Request ID","请求 ID")}: {i.last_ai_request_id}</div>}
       </div>}
      </td>
      <td className="space-y-2 p-2">{i.status==="needs_review"?<>
       {i.duplicate_status==="possible"&&<div className="flex flex-col gap-1">
        <button type="button" className={btn+" border-amber-400"} disabled={busy} onClick={()=>{
         const note=window.prompt(t("Reason this invoice is a duplicate (required):","请填写确认重复的原因（必填）："));
         if(note===null)return;
         void run(()=>request(entity,"invoice_duplicate_confirm",{id:i.id,note}),t("Duplicate confirmed and excluded from AR/AP.","重复发票已确认，不计入应收应付。"));
        }}>{t("Confirm duplicate","确认重复")}</button>
        <button type="button" className={btn} disabled={busy} onClick={()=>{
         const note=window.prompt(t("Why is this a distinct invoice? (at least 8 characters):","请说明为何不是同一张发票（至少 8 个字）："));
         if(note===null)return;
         void run(()=>request(entity,"invoice_duplicate_dismiss",{id:i.id,note}),t("Duplicate warning cleared. Complete invoice review.","疑似重复提示已排除，请继续审核发票。"));
        }}>{t("Clear warning","排除重复")}</button>
       </div>}
       <button className={btn} disabled={busy} onClick={()=>{setReviewFeedback(null);setReviewSuccess("");setReview({id:i.id,document_kind:i.document_kind||"invoice",original_invoice_number:i.original_invoice_number||(i.document_kind==="credit_note"?i.invoice_number:"")||"",direction:i.direction==="unknown"?"ap":i.direction,party_root_id:i.party_root_id||"",counterparty_name:i.counterparty_name||"",invoice_number:i.invoice_number||"",invoice_date:i.invoice_date||"",due_date:i.due_date||"",currency:i.currency||"SGD",amount:major(i.amount_minor,i.currency),invoice_bank_account:i.invoice_bank_account||"",invoice_bank_name:i.invoice_bank_name||"",invoice_bank_swift:i.invoice_bank_swift||""});}}>{t("Review","审核")}</button>
       <button className={btn} disabled={busy} onClick={()=>void run(async()=>{try{const result=await request(entity,"invoice_reextract",{id:i.id});setReview({...emptyReview});return result;}finally{window.dispatchEvent(new Event("finance-ai-call-updated"));}},t("AI re-extraction completed; verify fields before confirming.","AI 重新识别已完成，请核对资料后再确认。"))}>{busy?t("Processing…","处理中…"):t("Re-extract AI","重新 AI 识别")}</button>
       <button className={btn} disabled={busy} onClick={()=>void run(()=>request(entity,"invoice_reject",{id:i.id}),t("Invoice rejected.","发票已拒绝。"))}>Reject</button>
      </>:i.status==="open"&&i.document_kind!=="credit_note"?<><ProofForm entity={entity} invoice={i} busy={busy} run={run} lang={lang}/>{config.canManageEntityBanks&&Number(i.paid_minor)===0&&Number(i.pending_minor)===0&&Number(i.credit_minor)===0&&<button type="button" className={btn} disabled={busy} onClick={()=>void withdrawFinance("invoice_withdraw",i.id)}>{t("Withdraw invoice review","撤回发票审核")}</button>}</>:null}{i.document_kind!=="credit_note"&&Number(i.paid_minor)>0&&<button type="button" className={btn} disabled={busy} onClick={()=>void showInvoiceProofs(i.id)}>{t("View receipt / payment proofs","查看收付款凭证")}</button>}</td>
     </tr>)}</tbody></table></div>
    {hasMoreInvoices&&<div className="mt-3 flex items-center justify-between gap-2">
     <p className="text-xs text-neutral-500">{t("Showing recent invoices. Load older records as needed; balances always cover all approved invoices.","当前显示近期导入的发票。可继续加载历史记录；余额统计始终包含全部已批准发票。")}</p>
     <button type="button" className={btn} disabled={busy} onClick={()=>void loadMoreInvoices()}>{t("Load older invoices","加载更早发票")}</button>
    </div>}
   </section>
   {reviewSuccess&&<div role="status" className="rounded-md border p-3 text-sm text-emerald-700 dark:text-emerald-300">{reviewSuccess}</div>}
   {review.id&&<section className={card}><h2 className="mb-3 font-semibold">{t("Review invoice","审核发票")} · {review.invoice_number||review.id}</h2>
    {invoices.find(i=>i.id===review.id)?.duplicate_status==="possible"&&<p role="alert" className="rounded-md border border-amber-400 p-3 text-sm text-amber-900 dark:text-amber-300">{t("Possible duplicate: compare the originals and resolve the warning before approving.","发现疑似重复发票：请先对照原件并处理重复提示，再批准入账。")}</p>}
    <form className="space-y-3" onSubmit={e=>{e.preventDefault();void submitInvoiceReview();}}>
     <div className="grid gap-3 sm:grid-cols-3">
      <label className="text-xs">{t("Document type","单据类型")}<select className={input+" mt-1"} value={review.document_kind} onChange={e=>setReview(s=>({...s,document_kind:e.target.value,original_invoice_number:s.original_invoice_number||s.invoice_number}))}><option value="invoice">Invoice</option><option value="credit_note">Credit Note</option></select></label>
      {isCreditReview&&<Field label={t("Original invoice number","原发票编号")} name="original_invoice_number" value={review.original_invoice_number} required onChange={v=>setReview(s=>({...s,original_invoice_number:v}))}/>}
      <label className="text-xs">AR / AP<select className={input+" mt-1"} value={review.direction} onChange={e=>setReview(s=>({...s,direction:e.target.value,party_root_id:""}))}><option value="ap">{t("AP / Payable","应付账款")}</option><option value="ar">{t("AR / Receivable","应收账款")}</option></select></label>
      <label className="text-xs">{t("Approved counterparty","已批准的往来单位")}<select className={input+" mt-1"} value={review.party_root_id} required onChange={e=>setReview(s=>({...s,party_root_id:e.target.value}))}><option value="">{t("Select...","请选择…")}</option>
       {approved.filter(p=>p.party_type==="both"||p.party_type===(review.direction==="ap"?"supplier":"customer")).map(p=><option key={p.root_id} value={p.root_id}>{p.company_name}</option>)}</select></label>
      {([[t("Invoice company name","发票公司名称"),"counterparty_name"],[t("Bank name","银行名称"),"invoice_bank_name"],[t("Bank account","银行账号"),"invoice_bank_account"],[t("SWIFT / BIC (USD only)","SWIFT / BIC（仅 USD 必填）"),"invoice_bank_swift"],[isCreditReview?t("Credit Note number","贷项通知单编号"):t("Invoice number","发票编号"),"invoice_number"],[t("Invoice date","开票日期"),"invoice_date"],[t("Due date","到期日"),"due_date"],[t("Currency","币种"),"currency"],[isCreditReview?t("Credit amount","抵扣金额"):t("Total amount","账单金额"),"amount"]] as const).filter(([,k])=>!isCreditReview||!["invoice_bank_name","invoice_bank_account","invoice_bank_swift","due_date"].includes(k)).map(([label,k])=><Field key={k} label={label} name={k} value={review[k]} type={k==="invoice_date"||k==="due_date"?"date":"text"} required={["counterparty_name","invoice_bank_name","invoice_bank_account","invoice_number","currency","amount"].includes(k)||(k==="invoice_bank_swift"&&review.currency.trim().toUpperCase()==="USD")} disabled={k==="amount"&&!reviewVerified} onChange={v=>setReview(s=>({...s,[k]:v}))}/>)}
     </div>
     <div role="status" className="rounded-lg border p-3 dark:border-neutral-800">
      <h3 className="mb-2 font-semibold">{isCreditReview?t("Credit Note · verify counterparty and original invoice","贷项通知单 · 核对往来单位及原发票"):review.direction==="ar"?t("Invoice vs approved customer and company receiving account","发票与已批准客户及本公司收款账户对照"):t("Invoice vs approved supplier","发票与已批准供应商资料对照")}</h3>
      <div className="overflow-x-auto"><table className="w-full text-left text-xs">
       <thead><tr>{[t("Field","项目"),t("Invoice value","发票值"),t("Approved value","已批准资料"),t("Result","结果")].map(label=><th key={label} className="p-2">{label}</th>)}</tr></thead>
       <tbody>{(isCreditReview?checks.filter(x=>x.field==="company_name"):checks).map(x=><tr key={x.field} className={"border-t "+(x.status==="mismatch"||x.status==="missing"?"bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200":"")}>
        <td className="p-2">{({company_name:review.direction==="ar"?t("Customer name","客户名称"):t("Supplier name","供应商名称"),bank_name:t("Bank name","银行名称"),bank_account:t("Bank account","银行账号"),bank_swift:"SWIFT/BIC"} as Record<string,string>)[x.field]}</td>
        <td className="p-2">{x.actual||"—"}</td><td className="p-2">{x.expected||"—"}</td>
        <td className="p-2 font-semibold">{({match:t("Match","一致"),mismatch:t("Mismatch","不一致"),missing:t("Missing","缺失"),not_required:t("Not required","无需校验")} as Record<string,string>)[x.status]}</td>
       </tr>)}</tbody>
      </table></div>
      <p className={"mt-2 text-sm "+(reviewVerified?"text-emerald-700 dark:text-emerald-300":"text-red-700 dark:text-red-300")}>{isCreditReview?t("The server deducts the credit even on a settled invoice; any overpayment is recorded separately. No bank verification for non-cash credit.","审核后自动抵扣，包括已结清发票；多付款单独登记，非现金贷项无需银行校验。"):review.direction==="ar"&&!config.entityBanks?.length?t("No company receiving account registered; ask a super administrator to configure it.","本公司尚无登记的收款账户，请超级管理员在财务配置中登记。"):reviewVerified?t("All required fields match. You may confirm the amount.","全部必填资料一致，可以确认金额。"):t("Resolve every mismatch before confirming the amount. SWIFT is required only for USD.","必须先解决全部不一致项才能确认金额。只有 USD 发票要求校验 SWIFT。")}</p>
     </div>
     {reviewFeedback!==null&&reviewFeedback.id===review.id&&<div role="alert" className="rounded-md border border-red-300 p-3 text-sm text-red-700 dark:text-red-300">{financeError(lang,reviewFeedback.error)}{lang==="zh"&&<div className="mt-1 text-xs break-words">{reviewFeedback.error}</div>}</div>}
     <button type="submit" className={primary} disabled={busy||!reviewVerified}>{busy?t("Processing…","处理中…"):isCreditReview?t("Approve and apply credit","审核并抵扣"):t("Confirm reviewed invoice","确认金额并审核入账")}</button><button type="button" className={btn+" ml-2"} disabled={busy} onClick={()=>{setReview({...emptyReview});setReviewFeedback(null);}}>{t("Cancel","取消")}</button>
    </form>
   </section>}
   <section id="finance-settlement-proofs" className={card}><h2 className="mb-3 font-semibold">{t("Receipt / payment proof approvals","收付款凭证审核")} ({settlements.length})</h2>{settlementInvoice&&<div className="mb-2 flex flex-wrap items-center gap-2 text-sm">{t("Showing selected invoice proofs","当前仅显示所选发票凭证")}<button type="button" className={btn} disabled={busy} onClick={()=>void showInvoiceProofs("")}>{t("Show all recent proofs","显示全部近期凭证")}</button></div>}
    <div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead><tr>{[t("Invoice","发票"),t("Type / Amount","类型与金额"),t("Evidence","凭证"),t("Approval","审核"),t("Action","操作")].map(x=><th key={x} className="p-2 text-xs text-neutral-500">{x}</th>)}</tr></thead><tbody>
     {settlements.map(s=><tr key={s.id} className="border-t align-top dark:border-neutral-800"><td className="p-2">{s.invoice_number||s.invoice_id}</td><td className="p-2">{String(s.direction).toUpperCase()} · {amount(s.amount_minor,s.currency)}<div className="text-xs text-neutral-500">{t("Invoice total","发票总额")}: {amount(s.invoice_amount_minor,s.currency)}</div></td>
      <td className="p-2"><a className="underline" href={fileUrl(entity,s.document_id)}>{s.proof_name||t("Bank proof","银行凭证")}</a></td>
      <td className="p-2">{s.reversed_at?t("Approval reversed","已撤回确认"):s.status==="pending"?t("Pending","待审核"):s.status==="approved"?t("Approved","已批准"):s.status==="rejected"?t("Rejected","已拒绝"):s.status}<div className="text-xs text-neutral-500">{s.decided_at||s.submitted_at}</div><div className="text-xs text-neutral-500">{t("Submitted by","提交人")}: {s.submitter_name||s.submitter_email||s.submitted_by}</div>{s.reversed_at&&<div className="text-xs text-amber-700 dark:text-amber-300">{t("Reversed","撤回")}: {s.reversed_at} · {s.reversal_reason}</div>}</td>
      <td className="p-2">{s.status==="pending"?<div className="space-y-2">
       <div className="flex flex-wrap gap-2">
        {assignee(s.approver_user_id,"settlement_assign",s.id,s.submitted_by)}
        <button type="button" className={primary} disabled={busy||!!s.decision_block_reason} onClick={()=>void decideSettlement(s,true)}>{t("Approve","批准")} {s.direction==="ar"?t("receipt","收款"):t("payment","付款")}</button>
        <button type="button" className={btn} disabled={busy||!!s.decision_block_reason} onClick={()=>void decideSettlement(s,false)}>{t("Reject","拒绝")}</button>
       </div>
       {s.self_review_allowed&&!s.decision_block_reason&&<p className="text-xs text-neutral-500">{t("Super administrator self-review permitted; recorded in the audit log.","超级管理员可自审，操作将记入审计日志。")}</p>}
        {s.decision_block_reason&&<p className="text-xs text-amber-700 dark:text-amber-300">{s.decision_block_reason==="own_submission"?t("You submitted this proof. Another administrator must approve it.","此凭证由当前账号提交，须由另一名管理员审核。"):s.decision_block_reason==="assigned_other"?t("Only the assigned administrator may review this proof.","此凭证已指派给其他管理员，仅指定审批人可审核。"):t("The invoice is no longer awaiting settlement approval.","关联发票不再处于待核销审核状态。")}</p>}
       {settlementFeedback!==null&&settlementFeedback.id===s.id&&<p role="alert" className="text-sm text-red-700 dark:text-red-300">{financeError(lang,settlementFeedback.error)}</p>}
      </div>:s.can_reverse?<button type="button" className={btn} disabled={busy} onClick={()=>void withdrawFinance("settlement_reverse",s.id)}>{s.direction==="ar"?t("Reverse receipt approval","撤回收款确认"):t("Reverse payment approval","撤回付款确认")}</button>:null}</td>
     </tr>)}</tbody></table></div>
   </section>
   </>}
  </>}
 </div>;
}