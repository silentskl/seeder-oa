"use client";

import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { TravelView, TravelApprovals } from "./travel-view";

type AnyRow = Record<string, any>;
type MedicalInsuranceSummary = {year:number;currency:string;entitlementMinor:number;reimbursedMinor:number;pendingMinor:number;availableMinor:number;overLimitMinor:number};
type Bootstrap = {
  viewer: { id:string; name?:string|null; email:string; role:string };
  admin: boolean;
  isManager: boolean;
  employee: AnyRow;
  leaveSummary: {year:number;entitlement:number;used:number;pending:number;available:number};
  medicalInsuranceSummary: MedicalInsuranceSummary;
  settings: AnyRow;
  currencies: string[];
  expenseCategories: string[];
};

export type OaTab = "overview"|"leave"|"travel"|"expenses"|"payslips"|"approvals"|"employees"|"payroll"|"settings";
type Tab = OaTab;

const DEFAULT_EXPENSE_CATEGORIES = ["Travel","Meals","Transport","Accommodation","Office","Telecom","Client entertainment","Medical Insurance","Other"];
const MEDICAL_INSURANCE_CATEGORY = "Medical Insurance";

const field = "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 outline-none focus:border-neutral-500 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100";
const button = "inline-flex items-center justify-center rounded-lg px-3 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50";
const primary = `${button} bg-neutral-900 text-white hover:bg-neutral-700 dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-200`;
const secondary = `${button} border border-neutral-300 bg-white text-neutral-800 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100 dark:hover:bg-neutral-900`;
const danger = `${button} border border-red-300 bg-white text-red-700 hover:bg-red-50 dark:border-red-900 dark:bg-neutral-950 dark:text-red-300`;

function currencyDigits(currency:string):number{
  try{
    const digits=new Intl.NumberFormat("en",{style:"currency",currency}).resolvedOptions().maximumFractionDigits ?? 2;
    return typeof digits==="number"?digits:2;
  }catch{return 2;}
}
function money(minor:number|string|null|undefined,currency:string){ const n=Number(minor||0); const d=currencyDigits(currency||"SGD"); try{return new Intl.NumberFormat("en",{style:"currency",currency:currency||"SGD",minimumFractionDigits:d,maximumFractionDigits:d}).format(n/(10**d));}catch{return `${currency} ${(n/(10**d)).toFixed(d)}`;} }
function amountInput(minor:number|string|null|undefined,currency:string){ const d=currencyDigits(currency||"SGD"); return (Number(minor||0)/(10**d)).toFixed(d); }
type PayslipCustomField = {name:string;amount:string;type:"contribution"|"deduction"};
type ParsedPayslipCustomField = {name:string;type:"contribution"|"deduction"|"legacy";amountMinor?:number;value?:string};
function parsePayslipCustomFields(value:any):ParsedPayslipCustomField[]{
  try{
    const raw=typeof value==="string"?JSON.parse(value):value;
    if(!Array.isArray(raw)) return [];
    return raw.slice(0,20).map((x:any):ParsedPayslipCustomField|null=>{
      const name=String(x?.name||"").trim();
      const type=x?.type==="deduction"?"deduction":x?.type==="contribution"?"contribution":null;
      const amountMinor=Number(x?.amount_minor);
      if(type&&Number.isSafeInteger(amountMinor)&&amountMinor>=0) return {name:name||"Custom payroll item",type,amountMinor};
      const legacyValue=String(x?.value||"").trim();
      if(name||legacyValue) return {name:name||"Custom field",type:"legacy",value:legacyValue};
      return null;
    }).filter((x:any):x is ParsedPayslipCustomField=>Boolean(x));
  }catch{return [];}
}
function currencyStep(currency:string){const d=currencyDigits(currency||"SGD");return d===0?"1":`0.${"0".repeat(Math.max(0,d-1))}1`;}
function formatDate(value:any){ if(!value)return "—"; return String(value).slice(0,10); }
function statusClass(status:string){
  if(["approved","published","paid","sent"].includes(status)) return "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300";
  if(["rejected","void","cancelled","failed"].includes(status)) return "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300";
  return "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300";
}
function Status({value}:{value:string}){ return <span className={`rounded-full px-2 py-1 text-xs font-medium ${statusClass(value)}`}>{value}</span>; }
function Card({children,className=""}:{children:ReactNode;className?:string}){ return <div className={`rounded-xl border border-neutral-200 bg-white p-4 shadow-sm dark:border-neutral-800 dark:bg-neutral-950 ${className}`}>{children}</div>; }
function Label({children}:{children:ReactNode}){ return <label className="mb-1 block text-xs font-medium uppercase tracking-wide text-neutral-500">{children}</label>; }
function CurrencySelect({name,defaultValue,currencies,value,onChange,disabled=false}:{name:string;defaultValue:string;currencies:string[];value?:string;onChange?:(value:string)=>void;disabled?:boolean}){
  const selected=value??defaultValue;
  const options=Array.from(new Set([selected,defaultValue,...currencies].filter(Boolean)));
  if(value!==undefined) return <select required name={name} value={selected} onChange={(e:any)=>onChange?.(String(e.target.value))} disabled={disabled} className={field}>{options.map(c=><option key={c} value={c}>{c}</option>)}</select>;
  return <select required name={name} defaultValue={defaultValue} disabled={disabled} className={field}>{options.map(c=><option key={c} value={c}>{c}</option>)}</select>;
}
function Empty({children="Nothing here yet."}:{children?:ReactNode}){ return <div className="rounded-lg border border-dashed border-neutral-300 p-8 text-center text-sm text-neutral-500 dark:border-neutral-700">{children}</div>; }
function ErrorBox({message}:{message:string}){ return <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">{message}</div>; }
function ApprovalProgress({steps}:{steps:any[]}){
  if(!steps?.length)return null;
  return <div className="mt-3 rounded-lg bg-neutral-50 p-2 dark:bg-neutral-900"><div className="mb-2 text-xs font-medium uppercase tracking-wide text-neutral-500">Approval flow</div><div className="flex flex-wrap gap-2">{steps.map((s:any)=><div key={s.id} className="flex items-center gap-2 rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs dark:border-neutral-800 dark:bg-neutral-950"><span>Step {s.step_no}: {s.approver_type==="manager"?(s.assigned_user_name||"Manager"):"Admin"}</span><Status value={s.status}/>{s.decided_by_name&&<span className="text-neutral-500">by {s.decided_by_name}</span>}</div>)}</div></div>;
}

async function readOaResponse(res:Response){
  const contentType=res.headers.get("content-type")||"";
  if(!contentType.toLowerCase().includes("application/json")){
    const destination=res.redirected?` Redirected to ${new URL(res.url).pathname}.`:"";
    throw new Error(`OA API returned HTTP ${res.status} (${contentType||"unknown content type"}) instead of JSON.${destination} Check the Worker route, /api/oa deployment and authentication redirects.`);
  }
  const json=await res.json();
  if(!res.ok||!json.ok)throw new Error(json.error||`OA API HTTP ${res.status}`);
  return json.data;
}
// Only UI selection state. Server authorizes this Entity again on every request.
// Workspace is remounted on each switch to discard sensitive previous-Entity state.
let selectedOaEntityId="legacy-primary";
function oaFileUrl(id:string){return `/api/oa/files/${encodeURIComponent(id)}?entity_id=${encodeURIComponent(selectedOaEntityId)}`;}

function ExpenseAttachments({claim}:{claim:AnyRow}){
  const items:any[]=Array.isArray(claim.items)?claim.items:[];
  const linkedIds=new Set(items.flatMap(item=>(item.documents||[]).map((doc:any)=>String(doc.id))));
  const legacyId=claim.receipt_file_id ? String(claim.receipt_file_id) : "";
  const legacyOnly=!!legacyId&&!linkedIds.has(legacyId);
  const count=linkedIds.size+(legacyOnly?1:0);
  return <details className="mt-2 min-w-[180px] text-xs">
    <summary className="cursor-pointer font-medium text-neutral-700 dark:text-neutral-200">Attachments ({count}) · Details</summary>
    <div className="mt-2 space-y-2">
      {items.map(item=><div key={item.id} className="rounded border border-neutral-200 p-2 dark:border-neutral-800">
        <div className="font-medium">{item.category} · {money(item.original_amount_minor,item.original_currency)}</div>
        <div className="break-words whitespace-pre-wrap">{item.description}</div>
        <div className="text-neutral-500">{formatDate(item.expense_date)} · Reimburse {money(item.reimbursement_amount_minor,claim.reimbursement_currency)}</div>
        <div className="mt-1 flex flex-wrap gap-2">{(item.documents||[]).map((doc:any)=><a key={doc.id} className="break-all underline" href={oaFileUrl(String(doc.id))}>{doc.name||"Document"}</a>)}</div>
      </div>)}
      {legacyOnly&&<a className="break-all underline" href={oaFileUrl(legacyId)}>{claim.receipt_name||"Receipt"}</a>}
      {count===0&&<div className="text-neutral-500">No attachments.</div>}
    </div>
  </details>;
}

async function api(resource:string){
  const res=await fetch(`/api/oa?resource=${encodeURIComponent(resource)}&entity_id=${encodeURIComponent(selectedOaEntityId)}`,{cache:"no-store"});
  return readOaResponse(res);
}
async function act(action:string,data:AnyRow={}){
  const res=await fetch("/api/oa",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action,...data,entity_id:selectedOaEntityId})});
  return readOaResponse(res);
}
async function upload(file:File,kind:string,ownerUserId?:string){
  const form=new FormData(); form.set("file",file); form.set("kind",kind);form.set("entity_id",selectedOaEntityId); if(ownerUserId) form.set("ownerUserId",ownerUserId);
  const res=await fetch("/api/oa/files/upload",{method:"POST",body:form});
  return readOaResponse(res) as Promise<{id:string;name:string}>;
}

type EntityOption={id:string;display_name:string;role:"admin"|"manager"|"employee"};
type ManageEntity={id:string;display_name:string;legal_name:string;active:number};
async function entityRequest(action:string,data:AnyRow={}){
  const res=await fetch("/api/oa/entities",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({action,...data})});
  return readOaResponse(res);
}
function EntityManagement({reload}:{reload:()=>Promise<void>}){
  const [data,setData]=useState<{manageable:ManageEntity[];platformAdmin:boolean;multiEntityEnabled:boolean}|null>(null);
  const [selected,setSelected]=useState("");
  const [members,setMembers]=useState<any[]>([]);
  const [protectedUserId,setProtectedUserId]=useState<string|null>(null);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const refresh=useCallback(async()=>{
    const res=await fetch("/api/oa/entities?scope=manage",{cache:"no-store"});
    const d=await readOaResponse(res);
    setData(d);
    return d;
  },[]);
  useEffect(()=>{refresh().catch(e=>setError(e.message));},[refresh]);
  async function operate(fn:()=>Promise<unknown>){
    setError("");setNotice("");
    try{await fn();await refresh();setNotice("Entity information updated.");await reload();}
    catch(e){setError(e instanceof Error?e.message:String(e))}
  }
  async function loadMembers(id:string){
    setSelected(id);setError("");
    if(!id)return;
    try{const d=await entityRequest("listMembers",{entityId:id});setMembers(d.members||[]);setProtectedUserId(d.protectedUserId||null)}
    catch(e){setError(e instanceof Error?e.message:String(e))}
  }
  if(!data)return <div className="p-4">{error?<ErrorBox message={error}/>: "Loading companies…"}</div>;
  return <div className="grid gap-4 p-2">
    <h2 className="text-lg font-semibold">Entity management</h2>
    {!data.multiEntityEnabled&&<p className="rounded-lg border border-amber-300 p-3 text-sm">Company management is locked until the multi-Entity security acceptance is complete. Existing OA data remains protected.</p>}
    {error&&<ErrorBox message={error}/>}
    {notice&&<p className="text-sm text-emerald-700">{notice}</p>}
    <div className="grid gap-3 md:grid-cols-2">
      <Card><h3 className="mb-2 font-medium">Companies</h3>
        {(data.manageable||[]).map(e=><button key={e.id} type="button" className="block w-full rounded-md border p-2 text-left text-sm" onClick={()=>loadMembers(e.id)}>{e.display_name}{e.active!==1?" (Inactive)":""}</button>)}
      </Card>
      {data.platformAdmin&&<Card><h3 className="font-medium">Create company</h3>
        <form className="mt-3 grid gap-2" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void operate(()=>entityRequest("createEntity",{legalName:f.get("legalName"),displayName:f.get("displayName"),registrationNo:f.get("registrationNo"),baseCurrency:f.get("baseCurrency")}))}}>
          <input className={field} name="legalName" required placeholder="Legal company name"/>
          <input className={field} name="displayName" required placeholder="Display name"/>
          <input className={field} name="registrationNo" placeholder="Registration number"/>
          <input className={field} name="baseCurrency" defaultValue="SGD" maxLength={3} required aria-label="Base currency"/>
          <button className={button} type="submit" disabled={!data.multiEntityEnabled}>Create Entity</button>
        </form>
      </Card>}
    </div>
    {selected&&<Card>
      <h3 className="font-medium">Company settings · {data.manageable.find(x=>x.id===selected)?.display_name||selected}</h3>
      <form key={selected} className="my-3 flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void operate(()=>entityRequest("updateEntity",{entityId:selected,displayName:f.get("displayName")}))}}>
        <input name="displayName" className={field+" flex-1"} defaultValue={data.manageable.find(x=>x.id===selected)?.display_name||""} aria-label="Company display name" required/>
        <button type="submit" className={button} disabled={!data.multiEntityEnabled}>Update name</button>
      </form>
      <h3 className="font-medium">Members</h3>
      <div className="mt-2 grid gap-2 text-sm">{members.map(m=><div key={m.user_id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2">
        <span>{m.name||m.email} · {m.role}{m.active===0?" (inactive)":""}{m.user_id===protectedUserId?" · Original super administrator (protected)":""}</span>
        <div className="flex flex-wrap gap-2">
          <select aria-label={"Role for "+(m.name||m.email)} className={field} defaultValue={m.role} id={"role-"+m.user_id} disabled={!data.multiEntityEnabled||m.user_id===protectedUserId}>
            <option value="employee">Employee</option><option value="manager">Manager</option><option value="admin">Entity Admin</option>
          </select>
          <button type="button" className={button} disabled={!data.multiEntityEnabled||m.user_id===protectedUserId} onClick={()=>void operate(async()=>{
            const role=(document.getElementById("role-"+m.user_id) as HTMLSelectElement)?.value||m.role;
            await entityRequest("setMember",{entityId:selected,userId:m.user_id,role,active:m.active===1});
            await loadMembers(selected);
          })}>Save</button>
          <button type="button" className={secondary} disabled={!data.multiEntityEnabled||m.user_id===protectedUserId} onClick={()=>void operate(async()=>{
            await entityRequest("setMember",{entityId:selected,userId:m.user_id,role:m.role,active:m.active!==1});
            await loadMembers(selected);
          })}>{m.active===1?"Deactivate":"Reactivate"}</button>
        </div>
      </div>)}</div>
      <form className="mt-3 grid gap-2 sm:grid-cols-3" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void operate(async()=>{await entityRequest("setMember",{entityId:selected,userEmail:f.get("userEmail"),role:f.get("role"),active:f.get("active")==="true"});await loadMembers(selected);})}}>
        <input name="userEmail" className={field} type="email" required placeholder="Existing user email"/>
        <select name="role" className={field}><option value="employee">Employee</option><option value="manager">Manager</option><option value="admin">Entity Admin</option></select>
        <select name="active" className={field}><option value="true">Active</option><option value="false">Deactivate</option></select>
        <button type="submit" className={button} disabled={!data.multiEntityEnabled}>Save membership</button>
      </form>
    </Card>}
  </div>;
}
export function OaConsole({initialTab="overview"}:{initialTab?:OaTab}={}){
  const [entities,setEntities]=useState<EntityOption[]|null>(null);
  const [entityId,setEntityId]=useState("legacy-primary");
  const [manage,setManage]=useState(false);
  const [error,setError]=useState("");
  const reload=useCallback(async()=>{
    const res=await fetch("/api/oa/entities",{cache:"no-store"});
    const data=await readOaResponse(res);
    const options=(data.entities||[]) as EntityOption[];
    if(!options.length)throw new Error("No active OA Entity membership");
    const saved=typeof window!=="undefined"?window.sessionStorage.getItem("oa.selectedEntity"):null;
    const chosen=options.some(e=>e.id===selectedOaEntityId)?selectedOaEntityId:
      options.some(e=>e.id===saved)?saved!:options[0].id;
    selectedOaEntityId=chosen;
    setEntityId(chosen);
    setEntities(options);
  },[]);
  useEffect(()=>{reload().catch(e=>setError(e.message));},[reload]);
  if(!entities)return <div className="mx-auto max-w-7xl p-5">{error?<ErrorBox message={error}/>: "Loading Entity membership…"}</div>;
  return <div>
    <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 pt-4">
      <label className="text-sm font-medium" htmlFor="oa-entity-switch">Company</label>
      <select id="oa-entity-switch" className={field+" max-w-sm"} value={entityId} onChange={e=>{
        const next=e.target.value;
        if(!entities.some(x=>x.id===next))return;
        selectedOaEntityId=next;
        window.sessionStorage.setItem("oa.selectedEntity",next);
        setEntityId(next);
        setManage(false);
      }}>{entities.map(e=><option key={e.id} value={e.id}>{e.display_name}</option>)}</select>
      {entities.some(e=>e.role==="admin")&&<button type="button" className={button} onClick={()=>setManage(x=>!x)}>{manage?"Back to OA":"Manage Entities"}</button>}
    </div>
    {manage?<div className="mx-auto max-w-7xl p-4"><EntityManagement reload={reload}/></div>:<OaWorkspace key={entityId} initialTab={initialTab}/>}
  </div>;
}

function OaWorkspace({initialTab="overview"}:{initialTab?:OaTab}={}){
  const [boot,setBoot]=useState<Bootstrap|null>(null);
  const [tab,setTab]=useState<Tab>(initialTab);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const refresh=useCallback(async()=>{ setError(""); try{setBoot(await api("bootstrap"));}catch(e){setError(e instanceof Error?e.message:String(e));}},[]);
  useEffect(()=>{refresh();},[refresh]);
  useEffect(()=>{setTab(initialTab);},[initialTab]);
  const run=useCallback(async<T,>(fn:()=>Promise<T>,message?:string)=>{setBusy(true);setError("");setNotice("");try{const out=await fn();if(message)setNotice(message);await refresh();return out;}catch(e){setError(e instanceof Error?e.message:String(e));throw e;}finally{setBusy(false);}},[refresh]);

  if(!boot) return <div className="mx-auto max-w-7xl p-6">{error?<ErrorBox message={error}/>:<div className="text-sm text-neutral-500">Loading Office…</div>}</div>;

  const tabs:{id:Tab;label:string;show:boolean}[]=[
    {id:"overview",label:"Overview",show:true},{id:"leave",label:"Leave",show:true},{id:"travel",label:"Travel",show:true},{id:"expenses",label:"Expenses",show:true},{id:"payslips",label:"Payslips",show:true},
    {id:"approvals",label:"Approvals",show:boot.admin||boot.isManager},{id:"employees",label:"Employees",show:boot.admin},{id:"payroll",label:"Payroll",show:boot.admin},{id:"settings",label:"Settings",show:boot.admin},
  ];

  return <div className="mx-auto w-full max-w-7xl p-4 md:p-6">
    <div className="mb-5 flex flex-col gap-2 md:flex-row md:items-end md:justify-between">
      <div><div className="text-xs font-medium uppercase tracking-[0.2em] text-neutral-500">Office</div><h1 className="text-2xl font-semibold text-neutral-950 dark:text-white">Employee self-service</h1><p className="mt-1 text-sm text-neutral-500">Leave, business travel, reimbursements and payslips on Cloudflare.</p></div>
      <div className="text-sm text-neutral-500">{boot.viewer.name||boot.viewer.email} · {boot.employee?.department||"No department"}</div>
    </div>
    <div className="mb-5 flex gap-1 overflow-x-auto rounded-xl border border-neutral-200 bg-neutral-50 p-1 dark:border-neutral-800 dark:bg-neutral-900">
      {tabs.filter(x=>x.show).map(x=><button key={x.id} className={`whitespace-nowrap rounded-lg px-3 py-2 text-sm ${tab===x.id?"bg-white font-medium text-neutral-950 shadow-sm dark:bg-neutral-800 dark:text-white":"text-neutral-500 hover:text-neutral-900 dark:hover:text-white"}`} onClick={()=>setTab(x.id)}>{x.label}</button>)}
    </div>
    {error&&<div className="mb-4"><ErrorBox message={error}/></div>}
    {notice&&<div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">{notice}</div>}
    {tab==="overview"&&<Overview boot={boot} setTab={setTab}/>} 
    {tab==="leave"&&<LeaveView boot={boot} busy={busy} run={run}/>} 
     {tab==="travel"&&<TravelView entityId={selectedOaEntityId} employee={boot.employee} viewer={boot.viewer} currencies={boot.currencies}/>} 
    {tab==="expenses"&&<ExpenseView boot={boot} busy={busy} run={run}/>} 
    {tab==="payslips"&&<PayslipView/>} 
    {tab==="approvals"&&(boot.admin||boot.isManager)&&<Approvals busy={busy} run={run} admin={boot.admin}/>} 
    {tab==="employees"&&boot.admin&&<Employees boot={boot} busy={busy} run={run}/>} 
    {tab==="payroll"&&boot.admin&&<Payroll boot={boot} busy={busy} run={run}/>} 
    {tab==="settings"&&boot.admin&&<Settings boot={boot} busy={busy} run={run}/>} 
  </div>;
}

function Overview({boot,setTab}:{boot:Bootstrap;setTab:(t:Tab)=>void}){
  const s=boot.leaveSummary;
  const medical=boot.medicalInsuranceSummary;
  const medicalCards:[string,string][]=[
    ["Total allowance",money(medical.entitlementMinor,medical.currency)],
    ["Reimbursed",money(medical.reimbursedMinor,medical.currency)],
    ["Pending",money(medical.pendingMinor,medical.currency)],
    ["Available",money(medical.availableMinor,medical.currency)],
  ];
  return <div className="space-y-4">
    <div><div className="mb-2 flex items-center justify-between gap-2"><h2 className="font-semibold">Annual leave · {s.year}</h2><span className="text-xs text-neutral-500">Calendar-year entitlement</span></div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {[["Annual entitlement",s.entitlement],["Used",s.used],["Pending",s.pending],["Available",s.available]].map(([label,value])=><Card key={String(label)}><div className="text-xs uppercase tracking-wide text-neutral-500">{label}</div><div className="mt-2 text-3xl font-semibold">{value as number}<span className="ml-1 text-sm font-normal text-neutral-400">days</span></div></Card>)}
    </div></div>
    <div><div className="mb-2 flex items-center justify-between gap-2"><h2 className="font-semibold">Medical insurance claim · {medical.year}</h2><span className="text-xs text-neutral-500">Tracked in payroll currency · {medical.currency}</span></div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {medicalCards.map(([label,value])=><Card key={label}><div className="text-xs uppercase tracking-wide text-neutral-500">{label}</div><div className="mt-2 text-2xl font-semibold">{value}</div></Card>)}
    </div>{medical.overLimitMinor>0&&<div className="mt-2"><ErrorBox message={`Medical Insurance claims exceed the annual allowance by ${money(medical.overLimitMinor,medical.currency)}. New Medical Insurance claims are blocked until the committed total is within the allowance.`}/></div>}</div>
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      <Card><h2 className="font-semibold">Request leave</h2><p className="mt-1 text-sm text-neutral-500">Annual, sick, unpaid or compassionate leave.</p><button className={`${primary} mt-4`} onClick={()=>setTab("leave")}>New leave request</button></Card>
      <Card><h2 className="font-semibold">Business travel</h2><p className="mt-1 text-sm text-neutral-500">Request approval for flights, hotel stays and other travel budgets.</p><button className={`${primary} mt-4`} onClick={()=>setTab("travel")}>New travel application</button></Card>
       <Card><h2 className="font-semibold">Submit expense</h2><p className="mt-1 text-sm text-neutral-500">Claims can use a different transaction and reimbursement currency. Medical Insurance claims are reimbursed and tracked in payroll currency.</p><button className={`${primary} mt-4`} onClick={()=>setTab("expenses")}>New expense claim</button></Card>
      <Card><h2 className="font-semibold">Payslips</h2><p className="mt-1 text-sm text-neutral-500">Your published salary records and private attachments.</p><button className={`${primary} mt-4`} onClick={()=>setTab("payslips")}>View payslips</button></Card>
    </div>
    <Card><div className="mb-3 flex items-center justify-between gap-2"><h2 className="font-semibold">My employment details</h2><span className="text-xs text-neutral-500">Managed by HR / Admin · read only</span></div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-sm"><div><div className="text-neutral-500">Employee no.</div><div className="font-medium">{boot.employee?.employee_no||"—"}</div></div><div><div className="text-neutral-500">Department / title</div><div className="font-medium">{boot.employee?.department||"—"} · {boot.employee?.job_title||"—"}</div></div><div><div className="text-neutral-500">Manager</div><div className="font-medium">{boot.employee?.manager_name||"—"}</div></div><div><div className="text-neutral-500">Join date</div><div className="font-medium">{formatDate(boot.employee?.join_date)}</div></div><div><div className="text-neutral-500">Annual leave</div><div className="font-medium">{boot.employee?.annual_leave_days??0} days / year</div></div><div><div className="text-neutral-500">Medical insurance allowance</div><div className="font-medium">{money(boot.employee?.medical_insurance_limit_minor,boot.employee?.payroll_currency||boot.settings?.base_currency||"SGD")} / year</div></div><div><div className="text-neutral-500">Base salary</div><div className="font-medium">{money(boot.employee?.base_salary_minor,boot.employee?.payroll_currency||boot.settings?.base_currency||"SGD")} / {boot.employee?.salary_period||"monthly"}</div></div><div><div className="text-neutral-500">Payroll currency</div><div className="font-medium">{boot.employee?.payroll_currency||boot.settings?.base_currency||"SGD"}</div></div><div><div className="text-neutral-500">Reimbursement currency</div><div className="font-medium">{boot.employee?.reimbursement_currency||boot.settings?.base_currency||"SGD"}</div></div></div>{(boot.employee?.legal_name||boot.employee?.personal_email||boot.employee?.phone||boot.employee?.nationality||boot.employee?.work_location)&&<div className="mt-4 grid gap-3 border-t border-neutral-200 pt-4 text-sm dark:border-neutral-800 sm:grid-cols-2 lg:grid-cols-4"><div><div className="text-neutral-500">Legal name</div><div className="font-medium">{boot.employee?.legal_name||"—"}</div></div><div><div className="text-neutral-500">Personal email</div><div className="font-medium">{boot.employee?.personal_email||"—"}</div></div><div><div className="text-neutral-500">Phone</div><div className="font-medium">{boot.employee?.phone||"—"}</div></div><div><div className="text-neutral-500">Nationality / location</div><div className="font-medium">{boot.employee?.nationality||"—"} · {boot.employee?.work_location||"—"}</div></div></div>}</Card>
  </div>;
}

function LeaveView({boot,busy,run}:{boot:Bootstrap;busy:boolean;run:any}){
  const [data,setData]=useState<any>(null); const [localError,setLocalError]=useState("");
  const load=useCallback(()=>api("leave").then(setData).catch(e=>setLocalError(e.message)),[]); useEffect(()=>{load();},[load]);
  const submit=async(e:FormEvent<HTMLFormElement>)=>{e.preventDefault();const f=new FormData(e.currentTarget);const file=f.get("file") as File;try{await run(async()=>{let attachmentFileId:string|undefined;if(file?.size) attachmentFileId=(await upload(file,"leave_attachment")).id;return act("createLeave",{leaveTypeCode:f.get("leaveTypeCode"),startDate:f.get("startDate"),endDate:f.get("endDate"),dayPart:f.get("dayPart"),reason:f.get("reason"),attachmentFileId});},"Leave request submitted.");(e.target as HTMLFormElement).reset();await load();}catch{}};
  if(!data)return <>{localError?<ErrorBox message={localError}/>:<div className="text-sm text-neutral-500">Loading leave…</div>}</>;
  return <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
    <Card><h2 className="font-semibold">New leave request</h2><p className="mt-1 text-xs text-neutral-500">Weekends and configured public holidays are excluded automatically.</p><form onSubmit={submit} className="mt-4 space-y-3">
      <div><Label>Leave type</Label><select name="leaveTypeCode" className={field}>{data.types.map((t:any)=><option key={t.code} value={t.code}>{t.name}</option>)}</select></div>
      <div className="grid grid-cols-2 gap-2"><div><Label>Start</Label><input required type="date" name="startDate" className={field}/></div><div><Label>End</Label><input required type="date" name="endDate" className={field}/></div></div>
      <div><Label>Day</Label><select name="dayPart" className={field}><option value="full">Full day</option><option value="am">Half day · AM</option><option value="pm">Half day · PM</option></select></div>
      <div><Label>Reason</Label><textarea name="reason" rows={3} className={field}/></div>
      <div><Label>Attachment (optional)</Label><input type="file" name="files" multiple accept="application/pdf,image/jpeg,image/png,image/webp" className={field}/></div>
      <button disabled={busy} className={primary}>Submit request</button>
    </form></Card>
    <div className="space-y-4"><div className="grid grid-cols-4 gap-2">{[["Entitlement",data.summary.entitlement],["Used",data.summary.used],["Pending",data.summary.pending],["Available",data.summary.available]].map(x=><Card key={x[0] as string}><div className="text-xs text-neutral-500">{x[0]}</div><div className="mt-1 text-xl font-semibold">{x[1]}</div></Card>)}</div>
      <Card><h2 className="mb-3 font-semibold">My requests</h2>{!data.requests.length?<Empty/>:<div className="space-y-2">{data.requests.map((r:any)=><div key={r.id} className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800"><div className="flex flex-wrap items-start justify-between gap-2"><div><div className="font-medium">{r.leave_type_name} · {r.business_days} day{r.business_days===1?"":"s"}</div><div className="text-sm text-neutral-500">{formatDate(r.start_date)} → {formatDate(r.end_date)} · {r.day_part}</div></div><Status value={r.status}/></div>{r.reason&&<p className="mt-2 text-sm">{r.reason}</p>}<ApprovalProgress steps={(data.approvalSteps||[]).filter((s:any)=>s.entity_id===r.id)}/><div className="mt-2 flex gap-2">{r.attachment_file_id&&<a className={secondary} href={`${oaFileUrl(r.attachment_file_id)}`}>Attachment</a>}{r.status==="submitted"&&<button disabled={busy} className={danger} onClick={()=>run(()=>act("cancelLeave",{id:r.id}),"Leave request cancelled.").then(load).catch(()=>{})}>Cancel</button>}</div></div>)}</div>}</Card>
    </div>
  </div>;
}

function ExpenseView({boot,busy,run}:{boot:Bootstrap;busy:boolean;run:any}){
  type DraftItem={id:string;expenseDate:string;category:string;description:string;amount:string;originalCurrency:string;files:File[]};
  const [data,setData]=useState<{claims:any[];approvalSteps:any[];medicalInsuranceSummary?:MedicalInsuranceSummary;categorySummary?:{year:number;rows:any[]};categories?:string[]}>({claims:[],approvalSteps:[]});
  const load=useCallback(()=>api("expenses").then(setData),[]);
  useEffect(()=>{load();},[load]);
  const categories=data.categories||boot.expenseCategories||DEFAULT_EXPENSE_CATEGORIES;
  const reimbursementDefault=boot.employee?.reimbursement_currency||boot.settings?.base_currency||"SGD";
  const payrollCurrency=boot.employee?.payroll_currency||boot.settings?.base_currency||"SGD";
  const medical=data.medicalInsuranceSummary||boot.medicalInsuranceSummary;
  const [reimbursementCurrency,setReimbursementCurrency]=useState(reimbursementDefault);
  const [items,setItems]=useState<DraftItem[]>([]);
  const [editing,setEditing]=useState<string|null>(null);
  const [editorKey,setEditorKey]=useState(0);
  const [view,setView]=useState<"totals"|"history"|"categories">("totals");
  const [managedCategories,setManagedCategories]=useState<{name:string;active:number;sort_order:number}[]>([]);
  const [newCategory,setNewCategory]=useState("");
  const [categoryMessage,setCategoryMessage]=useState("");
  const loadCategories=useCallback(()=>api("expenseCategories").then(setManagedCategories),[]);
  useEffect(()=>{if(view==="categories"&&boot.admin)loadCategories().catch(e=>setCategoryMessage(String(e)));},[view,boot.admin,loadCategories]);
  const manageCategory=async(operation:string,name:string)=>{setCategoryMessage("");try{await run(()=>act("manageExpenseCategory",{operation,name}),"Category updated.");await Promise.all([load(),loadCategories()]);if(operation==="add")setNewCategory("");}catch(e){setCategoryMessage(e instanceof Error?e.message:String(e));}};
  const [draftError,setDraftError]=useState("");
  const empty=():DraftItem=>({id:crypto.randomUUID(),expenseDate:new Date().toISOString().slice(0,10),category:categories[0]||"Travel",description:"",amount:"",originalCurrency:reimbursementDefault,files:[]});
  const [formItem,setFormItem]=useState<DraftItem>(empty);
  const [pickedFiles,setPickedFiles]=useState<File[]>([]);
  const openItem=(item:DraftItem)=>{setEditing(item.id);setFormItem({...item});setPickedFiles([...item.files]);setEditorKey(x=>x+1);setDraftError("");};
  const resetEditor=()=>{setEditing(null);setFormItem(empty());setPickedFiles([]);setEditorKey(x=>x+1);setDraftError("");};
  const addOrSave=()=>{
    if(!formItem.description.trim()||!formItem.expenseDate||!Number.isFinite(Number(formItem.amount))||Number(formItem.amount)<=0){setDraftError("Enter an expense date, description and a positive amount.");return;}
    if(formItem.category===MEDICAL_INSURANCE_CATEGORY && reimbursementCurrency!==payrollCurrency){setDraftError("Medical Insurance requires the payroll reimbursement currency.");return;}
    const updated={...formItem,description:formItem.description.trim(),files:pickedFiles};
    setItems(prev=>editing?prev.map(item=>item.id===editing?updated:item):[...prev,updated]);
    resetEditor();
  };
  const submitClaim=async()=>{
    if(!items.length||busy)return;
    if(editing){setDraftError("Save the expense currently being edited before submitting the claim.");return;}
    if(!window.confirm('Submit this claim with '+items.length+' expense item(s) for approval?'))return;
    const hasMedical=items.some(item=>item.category===MEDICAL_INSURANCE_CATEGORY);
    if(hasMedical && (items.some(item=>item.category!==MEDICAL_INSURANCE_CATEGORY)||reimbursementCurrency!==payrollCurrency)){
      setDraftError("Medical Insurance must be a separate claim using the payroll currency.");return;
    }
    try{
      await run(async()=>{
        const prepared=[];
        for(const item of items){
          if(item.files.length>20)throw new Error("Maximum 20 documents per expense item");
          const documentIds=[];
          for(const file of item.files)documentIds.push((await upload(file,"receipt")).id);
          prepared.push({expenseDate:item.expenseDate,category:item.category,description:item.description,amount:item.amount,originalCurrency:item.originalCurrency,documentIds});
        }
        return act("createExpenseClaim",{reimbursementCurrency,items:prepared});
      },"Claim submitted with all expense items.");
      setItems([]);resetEditor();await load();
    }catch{}
  };
  const draftTotal=items.reduce((total,item)=>total+Number(item.amount||0),0);
  return <div className="space-y-4">
    <div className="grid gap-4 lg:grid-cols-[380px_1fr]">
      <Card><h2 className="font-semibold">{editing?"Edit expense item":"Add expense to claim"}</h2><p className="mt-1 text-xs text-neutral-500">Items stay in this claim draft until you submit the entire claim.</p>
        <div key={editorKey} className="mt-4 space-y-3">
          <div><Label>Expense date</Label><input required type="date" value={formItem.expenseDate} onChange={e=>setFormItem(x=>({...x,expenseDate:e.target.value}))} className={field}/></div>
          <div><Label>Category</Label><select value={formItem.category} onChange={e=>setFormItem(x=>({...x,category:e.target.value}))} className={field}>{categories.map(c=><option key={c} value={c}>{c}</option>)}</select></div>
          <div><Label>Description</Label><textarea value={formItem.description} onChange={e=>setFormItem(x=>({...x,description:e.target.value}))} rows={3} className={field}/></div>
          <div className="grid grid-cols-[1fr_140px] gap-2"><div><Label>Amount</Label><input inputMode="decimal" value={formItem.amount} onChange={e=>setFormItem(x=>({...x,amount:e.target.value}))} className={field}/></div><div><Label>Expense currency</Label><CurrencySelect name="expenseCurrency" defaultValue={reimbursementDefault} value={formItem.originalCurrency} onChange={v=>setFormItem(x=>({...x,originalCurrency:v}))} currencies={boot.currencies}/></div></div>
          <div><Label>Documents (multiple)</Label><input type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" className={field} onChange={e=>setPickedFiles(prev=>[...prev,...Array.from(e.target.files||[])])}/>{pickedFiles.length>0&&<div className="mt-2 space-y-1">{pickedFiles.map((file,i)=><div key={i} className="flex items-center justify-between gap-2 text-xs"><span className="truncate">{file.name}</span><button type="button" className={secondary} onClick={()=>setPickedFiles(x=>x.filter((_,j)=>j!==i))}>Remove</button></div>)}</div>}</div>
          {draftError&&<ErrorBox message={draftError}/>}
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} className={primary} onClick={addOrSave}>{editing?"Save expense":"Add expense"}</button>{editing&&<button type="button" className={secondary} onClick={resetEditor}>Cancel edit</button>}</div>
        </div>
      </Card>
      <div className="space-y-4">
        <Card><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">Current claim · Expense items</h2><p className="text-xs text-neutral-500">{items.length} item(s) · Select an item to edit on the left</p></div><span className="text-sm font-semibold">{items.length} items</span></div>
          {!items.length?<Empty>Add your first expense using the form on the left.</Empty>:<div className="mt-3 space-y-2">{items.map((item,i)=><div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800"><button type="button" className="min-w-0 flex-1 text-left" onClick={()=>openItem(item)}><div className="font-medium">{i+1}. {item.category} · {money(Math.round(Number(item.amount)*100),item.originalCurrency)}</div><div className="text-xs text-neutral-500">{item.expenseDate} · {item.description} · {item.files.length} document(s)</div></button><button type="button" className={danger} onClick={()=>{setItems(x=>x.filter(v=>v.id!==item.id));if(editing===item.id)resetEditor();}}>Remove</button></div>)}</div>}
          <div className="mt-4 border-t border-neutral-200 pt-3 dark:border-neutral-800"><Label>Claim reimbursement currency</Label><CurrencySelect name="reimbursementCurrency" defaultValue={reimbursementDefault} value={reimbursementCurrency} onChange={setReimbursementCurrency} currencies={boot.currencies}/><p className="mt-1 text-xs text-neutral-500">Each item uses its own expense date for historical FX conversion. Mixed currencies are converted when submitted.</p><div className="mt-3 flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-neutral-500">Expense amounts before FX: {items.length} item(s){items.length&&items.every(x=>x.originalCurrency===items[0].originalCurrency)?' · '+money(Math.round(draftTotal*100),items[0].originalCurrency):' · mixed currencies'}</span><button type="button" disabled={busy||!items.length} className={primary} onClick={submitClaim}>Submit claim ({items.length} expenses)</button></div></div>
        </Card>
        <Card><div className="mb-3 flex items-center justify-between gap-2"><h2 className="font-semibold">Medical Insurance · {medical.year}</h2><span className="text-xs text-neutral-500">Payroll currency · {medical.currency}</span></div><div className="grid grid-cols-2 gap-2 lg:grid-cols-4">{[["Total allowance",medical.entitlementMinor],["Reimbursed",medical.reimbursedMinor],["Pending",medical.pendingMinor],["Available",medical.availableMinor]].map(([label,value])=><div key={String(label)} className="rounded-lg bg-neutral-50 p-3 dark:bg-neutral-900"><div className="text-xs text-neutral-500">{label}</div><div className="mt-1 font-semibold">{money(Number(value),medical.currency)}</div></div>)}</div></Card>
      </div>
    </div>
    <Card><div className="mb-4 flex flex-wrap gap-2"><button type="button" className={view==="totals"?primary:secondary} onClick={()=>setView("totals")}>Expense totals by category</button><button type="button" className={view==="history"?primary:secondary} onClick={()=>setView("history")}>Claim history ({data.claims.length})</button>{boot.admin&&<button type="button" className={view==="categories"?primary:secondary} onClick={()=>setView("categories")}>Category management</button>}</div>
    {view==="categories"?<div className="space-y-4"><p className="text-sm text-neutral-500">Manage categories available for new expenses. Deactivated categories remain in historical claims and reports. Medical Insurance cannot be deactivated.</p><form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();if(newCategory.trim())manageCategory("add",newCategory.trim());}}><input aria-label="New category name" className={field+" max-w-sm"} placeholder="New category name" maxLength={100} value={newCategory} onChange={e=>setNewCategory(e.target.value)}/><button type="submit" className={primary} disabled={busy||!newCategory.trim()}>Add category</button></form>{categoryMessage&&<p role="alert" className="text-sm text-red-600">{categoryMessage}</p>}<div className="divide-y divide-neutral-200 dark:divide-neutral-800">{managedCategories.map(c=><div key={c.name} className="flex items-center justify-between gap-3 py-3"><div><span className="font-medium">{c.name}</span><span className="ml-2 text-xs text-neutral-500">{c.active?"Active":"Inactive"}</span></div><button type="button" className={secondary} disabled={busy||(c.name==="Medical Insurance"&&!!c.active)} onClick={()=>manageCategory(c.active?"deactivate":"activate",c.name)}>{c.active?"Deactivate":"Activate"}</button></div>)}</div></div>:view==="totals"?<><p className="mb-3 text-xs text-neutral-500">{data.categorySummary?.year||new Date().getUTCFullYear()} · Reimbursed = paid; pending = submitted + approved</p>{!(data.categorySummary?.rows||[]).length?<Empty>No current-year expense totals yet.</Empty>:<div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead><tr><th className="p-2">Category</th><th className="p-2">Currency</th><th className="p-2 text-right">Reimbursed</th><th className="p-2 text-right">Pending</th><th className="p-2 text-right">Claims</th></tr></thead><tbody>{data.categorySummary!.rows.map((x:any)=><tr key={x.category+'-'+x.reimbursement_currency} className="border-t dark:border-neutral-800"><td className="p-2">{x.category}</td><td className="p-2">{x.reimbursement_currency}</td><td className="p-2 text-right">{money(x.reimbursed_minor,x.reimbursement_currency)}</td><td className="p-2 text-right">{money(x.pending_minor,x.reimbursement_currency)}</td><td className="p-2 text-right">{x.claim_count}</td></tr>)}</tbody></table></div>}</>:!data.claims.length?<Empty>No submitted claims yet.</Empty>:<div className="space-y-3">{data.claims.map(r=><div key={r.id} className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="font-medium">Claim · {money(r.reimbursement_amount_minor,r.reimbursement_currency)}</div><div className="text-xs text-neutral-500">Expense date {formatDate(r.expense_date)} · {r.items?.length||1} item(s) · Payment: {r.status==="paid"?"Paid":"Not paid"}</div></div><Status value={r.status}/></div><ExpenseAttachments claim={r}/><ApprovalProgress steps={(data.approvalSteps||[]).filter((step:any)=>step.entity_id===r.id)}/>{r.status==="submitted"&&<button type="button" disabled={busy} className={danger} onClick={()=>run(()=>act("cancelExpense",{id:r.id}),"Claim cancelled.").then(load).catch(()=>{})}>Cancel claim</button>}</div>)}</div>}
    </Card>
  </div>;
}

function PayslipView(){
  const [rows,setRows]=useState<any[]>([]); const [error,setError]=useState(""); useEffect(()=>{api("payslips").then(setRows).catch(e=>setError(e.message));},[]);
  if(error)return <ErrorBox message={error}/>;
  return <div className="space-y-3">{!rows.length?<Empty>No published payslips yet.</Empty>:rows.map(p=>{const customFields=parsePayslipCustomFields(p.custom_fields_json);return <Card key={p.id}><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="text-xs uppercase tracking-wide text-neutral-500">{formatDate(p.period_start)} → {formatDate(p.period_end)}</div><div className="mt-1 text-xl font-semibold">Net {money(p.net_minor,p.currency)}</div><div className="text-sm text-neutral-500">Paid {formatDate(p.pay_date)}</div></div><Status value={p.status}/></div><div className="mt-4 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4"><PayLine label="Base salary" value={money(p.base_salary_minor,p.currency)}/><PayLine label="Allowances" value={money(p.allowances_minor,p.currency)}/><PayLine label="Bonus" value={money(p.bonus_minor,p.currency)}/><PayLine label="Commission" value={money(p.commission_minor,p.currency)}/><PayLine label="Gross" value={money(p.gross_minor,p.currency)}/><PayLine label="Employee contribution" value={money(p.employee_contribution_minor,p.currency)}/><PayLine label="Employer contribution" value={money(p.employer_contribution_minor,p.currency)}/><PayLine label="Tax" value={money(p.tax_minor,p.currency)}/><PayLine label="Other deductions" value={money(p.other_deductions_minor,p.currency)}/>{customFields.map((x,i)=><PayLine key={`${p.id}-custom-${i}`} label={x.type==="legacy"?x.name:`${x.type==="contribution"?"Contribution":"Deduction"} · ${x.name}`} value={x.type==="legacy"?(x.value||"—"):`${x.type==="contribution"?"+":"-"}${money(x.amountMinor||0,p.currency)}`}/>)}</div>{p.currency!==p.reporting_currency&&<div className="mt-3 text-xs text-neutral-500">Reporting equivalent: {money(p.net_reporting_minor,p.reporting_currency)} · FX {Number(p.fx_rate_to_reporting).toFixed(6)} · {p.fx_source} · {p.fx_rate_date}</div>}{p.note&&<div className="mt-3 rounded-lg bg-neutral-50 p-3 text-sm dark:bg-neutral-900"><div className="text-xs text-neutral-500">Note</div><div className="mt-1 whitespace-pre-wrap">{p.note}</div></div>}<div className="mt-3 grid gap-2 rounded-lg border border-neutral-200 p-3 text-sm dark:border-neutral-800 sm:grid-cols-3"><div><div className="text-xs text-neutral-500">Employee ID</div><div className="font-medium">{p.employee_no_snapshot||p.current_employee_no||"—"}</div></div><div><div className="text-xs text-neutral-500">Join date</div><div className="font-medium">{formatDate(p.join_date_snapshot||p.current_join_date)}</div></div><div><div className="text-xs text-neutral-500">Employee</div><div className="font-medium">{p.employee_name_snapshot||p.current_name||"—"}</div></div></div><div className="mt-3 flex flex-wrap gap-2"><a className={primary} href={`/api/oa/payslips/${p.id}/pdf?entity_id=${encodeURIComponent(selectedOaEntityId)}`}>Download PDF</a>{p.attachment_file_id&&<a className={secondary} href={`${oaFileUrl(p.attachment_file_id)}`}>Original attachment</a>}</div></Card>})}</div>;
}

function PayLine({label,value}:{label:string;value:string}){return <div className="rounded-lg bg-neutral-50 p-2 dark:bg-neutral-900"><div className="text-xs text-neutral-500">{label}</div><div className="font-medium">{value}</div></div>}

function Approvals({busy,run,admin}:{busy:boolean;run:any;admin:boolean}){
  const [data,setData]=useState<{leave:any[];expenses:any[];approvedExpenses?:any[];expenseRecords?:any[];expenseCategories?:string[];settings?:any}>({leave:[],expenses:[],approvedExpenses:[],expenseRecords:[]}); const load=useCallback(()=>api("approvals").then(setData),[]); useEffect(()=>{load();},[load]);
  const decide=(action:string,id:string)=>{const rejecting=action.startsWith("reject");const note=window.prompt(rejecting?"Reason for rejection (recommended):":"Approval note (optional):","");if(note===null)return;return run(()=>act(action,{id,note}),rejecting?"Request rejected.":"Approval step completed.").then(load).catch(()=>{});};
  const [selectedExpenses,setSelectedExpenses]=useState<string[]>([]);
  const [batchBusy,setBatchBusy]=useState(false);
  const [batchResult,setBatchResult]=useState("");
  const pendingIds=Array.from(new Set(data.expenses.map(r=>String(r.id))));
  const selectedPending=selectedExpenses.filter(id=>pendingIds.includes(id));
  const approveSelected=async()=>{
    if(!selectedPending.length || busy || batchBusy)return;
    if(!window.confirm(`Approve the current approval step for ${selectedPending.length} selected expense claim(s)?`))return;
    setBatchBusy(true);setBatchResult("");
    let succeeded=0;const failures:string[]=[];
    try{
      for(const id of selectedPending){
        try{await act("approveExpense",{id,note:"Batch approved"});succeeded++;}
        catch(error){failures.push(`${id}: ${error instanceof Error?error.message:String(error)}`);}
      }
      setSelectedExpenses(failures.map(x=>x.split(":")[0]));
      setBatchResult(`Approved ${succeeded} of ${selectedPending.length} current steps.${failures.length?` Failed: ${failures.join("; ")}`:""}`);
    }finally{try{await load();}finally{setBatchBusy(false);}}
  };
  const stepLabel=(r:any)=>`Step ${r.step_no} · ${r.approver_type==="manager"?"Manager approval":"Admin approval"}`;
  const [recordRange,setRecordRange]=useState("last3");
  const [recordFrom,setRecordFrom]=useState("");
  const [recordTo,setRecordTo]=useState("");
  const [recordUser,setRecordUser]=useState("ALL");
  const [recordStatus,setRecordStatus]=useState("ALL");
  const [history,setHistory]=useState<{records:any[];employees?:{id:string;label:string}[];totals:{category:string;currency:string;minor:number;count:number}[];total:number;page:number;pageSize:number}>({records:[],totals:[],total:0,page:1,pageSize:25});
  const [historyPage,setHistoryPage]=useState(1);
  const [historyError,setHistoryError]=useState("");
  const recordUsers=history.employees||[];
  const recordDates=useMemo(()=>{
    if(recordRange==="all")return {from:"",to:""};
    if(recordRange==="custom")return {from:recordFrom,to:recordTo};
    const today=new Date();const end=new Date(today.getFullYear(),today.getMonth(),today.getDate());
    const from=new Date(end);
    if(recordRange==="lastMonth"){from.setDate(1);from.setMonth(from.getMonth()-1);const to=new Date(end.getFullYear(),end.getMonth(),0);const iso=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");return {from:iso(from),to:iso(to)};}
    from.setMonth(from.getMonth()-(recordRange==="last6"?6:3));
    const iso=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
    return {from:iso(from),to:iso(end)};
  },[recordRange,recordFrom,recordTo]);
  const loadHistory=useCallback(async()=>{
    const q=new URLSearchParams({resource:"expenseHistory",entity_id:selectedOaEntityId,page:String(historyPage),userId:recordUser,status:recordStatus});
    if(recordDates.from)q.set("from",recordDates.from);
    if(recordDates.to)q.set("to",recordDates.to);
    try{const res=await fetch("/api/oa?"+q.toString(),{cache:"no-store"});setHistory(await readOaResponse(res));setHistoryError("");}
    catch(e){setHistoryError(e instanceof Error?e.message:String(e));}
  },[historyPage,recordUser,recordStatus,recordDates]);
  useEffect(()=>{if(admin)loadHistory();},[loadHistory,data,admin]);
  useEffect(()=>{setHistoryPage(1);},[recordUser,recordStatus,recordDates]);
  const filteredRecords=history.records;
  const categoryTotals=history.totals;
  const categories=data.expenseCategories||DEFAULT_EXPENSE_CATEGORIES;
  const changeCategory=(id:string,category:string)=>run(()=>act("updateExpenseCategory",{id,category}),"Expense category updated.").then(()=>Promise.all([load(),loadHistory()])).catch(()=>{});
  return <div className="space-y-4"><TravelApprovals entityId={selectedOaEntityId}/><Card><div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="font-semibold">Approval workflow</h2><p className="mt-1 text-sm text-neutral-500">Leave: {String(data.settings?.leave_approval_flow||"manager_admin").replace("manager_admin","Manager → Admin").replace("manager","Manager only").replace("admin","Admin only")} · Expenses: {String(data.settings?.expense_approval_flow||"manager_admin").replace("manager_admin","Manager → Admin").replace("manager","Manager only").replace("admin","Admin only")}</p></div></div></Card><div className="grid gap-4 xl:grid-cols-2"><Card><h2 className="mb-3 font-semibold">Pending leave approvals</h2>{!data.leave.length?<Empty/>:<div className="space-y-2">{data.leave.map(r=><div key={`${r.id}-${r.step_no}`} className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800"><div className="flex flex-wrap justify-between gap-2"><div><div className="font-medium">{r.name||r.email} · {r.leave_type_name}</div><div className="text-sm text-neutral-500">{formatDate(r.start_date)} → {formatDate(r.end_date)} · {r.business_days} day(s)</div></div><span className="rounded-full bg-neutral-100 px-2 py-1 text-xs dark:bg-neutral-900">{stepLabel(r)}</span></div>{r.reason&&<p className="mt-2 text-sm">{r.reason}</p>}<div className="mt-3 flex gap-2">{r.attachment_file_id&&<a className={secondary} href={`${oaFileUrl(r.attachment_file_id)}`}>Attachment</a>}<button disabled={busy} className={primary} onClick={()=>decide("approveLeave",r.id)}>Approve step</button><button disabled={busy} className={danger} onClick={()=>decide("rejectLeave",r.id)}>Reject</button></div></div>)}</div>}</Card>
  <div className="space-y-4"><Card><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">Pending expense approvals</h2><div className="flex flex-wrap items-center gap-2"><button className={secondary} disabled={busy||batchBusy||!pendingIds.length} onClick={()=>setSelectedExpenses(selectedPending.length===pendingIds.length?[]:pendingIds)}>{pendingIds.length>0&&selectedPending.length===pendingIds.length?"Deselect all":"Select all"}</button><button className={primary} disabled={busy||batchBusy||!selectedPending.length} onClick={approveSelected}>{batchBusy?"Approving...":`Approve selected (${selectedPending.length})`}</button></div></div>{batchResult&&<p role="status" className="mb-3 text-sm">{batchResult}</p>}{!data.expenses.length?<Empty/>:<div className="space-y-2">{data.expenses.map(r=><div key={`${r.id}-${r.step_no}`} className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800"><div className="flex justify-between gap-2"><div className="flex items-start gap-3"><input type="checkbox" aria-label={`Select expense from ${r.name||r.email}`} className="mt-1 h-4 w-4" checked={selectedPending.includes(String(r.id))} disabled={busy||batchBusy} onChange={e=>setSelectedExpenses(prev=>e.target.checked?Array.from(new Set([...prev,String(r.id)])):prev.filter(id=>id!==String(r.id)))}/><div><div className="font-medium">{r.name||r.email} · {r.category} · {money(r.original_amount_minor,r.original_currency)}</div><div className="text-sm text-neutral-500">Reimburse {money(r.reimbursement_amount_minor,r.reimbursement_currency)} · {formatDate(r.expense_date)}</div></div></div><span className="rounded-full bg-neutral-100 px-2 py-1 text-xs dark:bg-neutral-900">{stepLabel(r)}</span></div><p className="mt-2 text-sm">{r.description}</p><ExpenseAttachments claim={r}/><div className="mt-3 flex flex-wrap gap-2"><button disabled={busy} className={primary} onClick={()=>decide("approveExpense",r.id)}>Approve step</button><button disabled={busy} className={danger} onClick={()=>decide("rejectExpense",r.id)}>Reject</button></div></div>)}</div>}</Card>{(data.approvedExpenses?.length||0)>0&&<Card><h2 className="mb-3 font-semibold">Approved expenses awaiting payment</h2><div className="space-y-2">{data.approvedExpenses!.map(r=><div key={r.id} className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800"><div className="font-medium">{r.name||r.email} · {r.category} · {money(r.reimbursement_amount_minor,r.reimbursement_currency)}</div><div className="text-sm text-neutral-500">{formatDate(r.expense_date)} · {r.description}</div><ExpenseAttachments claim={r}/><div className="mt-3 flex gap-2"><button disabled={busy} className={primary} onClick={()=>run(()=>act("markExpensePaid",{id:r.id}),"Expense marked paid.").then(load).catch(()=>{})}>Mark paid</button></div></div>)}</div></Card>}</div></div>
  {admin&&<Card><div className="mb-3"><h2 className="font-semibold">Expense claim records · Admin category correction</h2><p className="mt-1 text-xs text-neutral-500">Admin can correct the category for any claim status. Category totals update from the corrected value. Changing a claim to Medical Insurance records its allowance value in the employee payroll currency using expense-date FX; this correction does not rewrite the claim's original reimbursement amount.</p></div><div className="mb-4 space-y-3 rounded-xl border border-neutral-200 p-3 dark:border-neutral-800"><div className="flex flex-wrap items-end gap-3"><label className="min-w-[160px] flex-1 text-xs font-medium">Date range<select className={field+" mt-1"} value={recordRange} onChange={e=>setRecordRange(e.target.value)}><option value="lastMonth">Last month</option><option value="last3">Last 3 months</option><option value="last6">Last 6 months</option><option value="all">All dates</option><option value="custom">Custom range</option></select></label><label className="min-w-[170px] flex-1 text-xs font-medium">Employee<select className={field+" mt-1"} value={recordUser} onChange={e=>setRecordUser(e.target.value)}><option value="ALL">ALL</option>{recordUsers.map(u=><option key={u.id} value={u.id}>{u.label}</option>)}</select></label><label className="min-w-[140px] flex-1 text-xs font-medium">Status<select className={field+" mt-1"} value={recordStatus} onChange={e=>setRecordStatus(e.target.value)}><option value="ALL">All statuses</option>{["submitted","approved","paid","rejected","cancelled"].map(status=><option key={status} value={status}>{status}</option>)}</select></label>{recordRange==="custom"&&<><label className="text-xs font-medium">From<input type="date" className={field+" mt-1"} value={recordFrom} onChange={e=>setRecordFrom(e.target.value)}/></label><label className="text-xs font-medium">To<input type="date" className={field+" mt-1"} min={recordFrom||undefined} value={recordTo} onChange={e=>setRecordTo(e.target.value)}/></label></>}</div><p className="text-xs text-neutral-500">{recordDates.from||"Any date"} – {recordDates.to||"Any date"} · {history.total} claim(s) · Totals use reimbursement amounts, grouped by corrected claim category and currency.</p>{historyError&&<p role="alert" className="text-sm text-red-600">{historyError}</p>}<div><h3 className="mb-2 text-sm font-semibold">Category summary</h3>{!categoryTotals.length?<p className="text-sm text-neutral-500">No claims in the selected range.</p>:<div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead><tr className="text-xs text-neutral-500"><th className="p-2">Category</th><th className="p-2">Claims</th><th className="p-2">Currency</th><th className="p-2 text-right">Total amount</th></tr></thead><tbody>{categoryTotals.map(t=><tr key={t.category+"-"+t.currency} className="border-t border-neutral-200 dark:border-neutral-800"><td className="p-2">{t.category}</td><td className="p-2">{t.count}</td><td className="p-2">{t.currency}</td><td className="p-2 text-right font-semibold">{money(t.minor,t.currency)}</td></tr>)}</tbody></table></div>}</div></div><div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead className="text-xs text-neutral-500"><tr><th className="p-2">Employee</th><th className="p-2">Date</th><th className="p-2">Claim</th><th className="p-2">Status</th><th className="p-2">Attachments</th><th className="p-2 min-w-[210px]">Category</th></tr></thead><tbody>{filteredRecords.map(r=><tr key={r.id} className="border-t border-neutral-100 align-top dark:border-neutral-800"><td className="p-2"><div className="font-medium">{r.name||r.email}</div><div className="text-xs text-neutral-500">{r.email}</div></td><td className="p-2 whitespace-nowrap">{formatDate(r.expense_date)}</td><td className="p-2"><div>{money(r.reimbursement_amount_minor,r.reimbursement_currency)}</div><div className="max-w-[320px] truncate text-xs text-neutral-500" title={r.description}>{r.description}</div></td><td className="p-2"><Status value={r.status}/></td><td className="p-2"><ExpenseAttachments claim={r}/></td><td className="p-2"><select disabled={busy} value={r.category} onChange={(e:any)=>changeCategory(r.id,String(e.target.value))} className={field}>{Array.from(new Set([r.category,...categories].filter(Boolean))).map(x=><option key={x} value={x}>{x}</option>)}</select></td></tr>)}</tbody></table></div><div className="mt-3 flex items-center justify-between gap-3"><span className="text-xs text-neutral-500">Page {history.page} of {Math.max(1,Math.ceil(history.total/history.pageSize))} · {history.total} records</span><div className="flex gap-2"><button className={secondary} disabled={historyPage<=1} onClick={()=>setHistoryPage(p=>Math.max(1,p-1))}>Previous</button><button className={secondary} disabled={historyPage*history.pageSize>=history.total} onClick={()=>setHistoryPage(p=>p+1)}>Next</button></div></div></Card>}
  </div>;
}

function Employees({boot,busy,run}:{boot:Bootstrap;busy:boolean;run:any}){
  const [rows,setRows]=useState<any[]>([]);
  const [inviteEmail,setInviteEmail]=useState("");
  const [inviteRole,setInviteRole]=useState<"employee"|"manager"|"admin">("employee");
  const [inviteLink,setInviteLink]=useState("");
  const [inviteFeedback,setInviteFeedback]=useState("");
  const [inviteError,setInviteError]=useState("");
  const [inviteBusy,setInviteBusy]=useState(false);
  const load=useCallback(()=>api("employees").then(setRows),[]);
  useEffect(()=>{load().catch(e=>setInviteError(e.message));},[load]);
  async function enrollExisting(){
    setInviteBusy(true);setInviteError("");setInviteFeedback("");setInviteLink("");
    try{
      await entityRequest("setMember",{entityId:selectedOaEntityId,userEmail:inviteEmail.trim(),role:inviteRole,active:true});
      await act("syncEmployees");
      await load();
      setInviteFeedback("Existing user enrolled in this company.");
      setInviteEmail("");
    }catch(e){setInviteError(e instanceof Error?e.message:String(e))}
    finally{setInviteBusy(false)}
  }
  async function invite(sendEmail:boolean){
    setInviteBusy(true);setInviteError("");setInviteFeedback("");setInviteLink("");
    try{
      const res=await fetch("/api/oa/invitations",{method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({action:"create",entityId:selectedOaEntityId,email:inviteEmail.trim(),role:inviteRole,sendEmail})});
      const data=await readOaResponse(res);
      setInviteLink(data.url);
      setInviteFeedback(data.emailSent?"Invitation sent to "+data.email:
        data.emailError||"Invitation link created. Copy it and share securely.");
      setInviteEmail("");
    }catch(e){setInviteError(e instanceof Error?e.message:String(e))}
    finally{setInviteBusy(false)}
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="font-semibold">Employees</h2><p className="text-sm text-neutral-500">Company-scoped staff records, payroll and leave entitlements. Add an existing account or invite a new user.</p></div>
      <button disabled={busy||inviteBusy} className={secondary} onClick={()=>run(()=>act("syncEmployees"),"Enrolled users synced.").then(load).catch(()=>{})}>Sync company employees</button>
    </div>
    <Card><h3 className="font-semibold">Add employee / Invite employee</h3>
      <p className="mt-1 text-xs text-neutral-500">Only this company is affected. Existing users can be added directly; new users join using a single-use email invitation.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_180px]">
        <label className="grid gap-1 text-sm">Employee email<input type="email" className={field} placeholder="employee@company.com" value={inviteEmail} onChange={e=>setInviteEmail(e.target.value)} required/></label>
        <label className="grid gap-1 text-sm">Company role<select className={field} value={inviteRole} onChange={e=>setInviteRole(e.target.value as "employee"|"manager"|"admin")}><option value="employee">Employee</option><option value="manager">Manager</option><option value="admin">Entity Admin</option></select></label>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={secondary} disabled={inviteBusy||busy||!inviteEmail.trim()} onClick={()=>void enrollExisting()}>Add existing user</button>
        <button type="button" className={secondary} disabled={inviteBusy||busy||!inviteEmail.trim()} onClick={()=>void invite(false)}>Generate invitation link</button>
        <button type="button" className={primary} disabled={inviteBusy||busy||!inviteEmail.trim()} onClick={()=>void invite(true)}>Send email invitation</button>
      </div>
      {inviteError&&<div className="mt-3"><ErrorBox message={inviteError}/></div>}
      {inviteFeedback&&<p className="mt-3 text-sm text-emerald-700">{inviteFeedback}</p>}
      {inviteLink&&<div className="mt-3 flex flex-wrap items-center gap-2">
        <input className={field+" min-w-0 flex-1"} aria-label="Invitation URL" readOnly value={inviteLink}/>
        <button className={secondary} onClick={()=>void navigator.clipboard.writeText(inviteLink)}>Copy link</button>
      </div>}
    </Card>
    {!rows.length?<Empty/>:<div className="space-y-3">{rows.map(r=><EmployeeEditor key={r.id} row={r} employees={rows} base={boot.settings?.base_currency||"SGD"} currencies={boot.currencies} busy={busy} save={(payload:any)=>run(()=>act("updateEmployee",payload),"Employee updated.").then(load)}/>)}</div>}
  </div>;
}
function EmployeeEditor({row,employees,base,currencies,busy,save}:{row:any;employees:any[];base:string;currencies:string[];busy:boolean;save:(p:any)=>Promise<any>}){
  const [open,setOpen]=useState(false);
  const [payrollCurrency,setPayrollCurrency]=useState(row.payroll_currency||base);
  return <Card><div className="flex flex-wrap items-center justify-between gap-2"><div><div className="font-medium">{row.name||row.email}</div><div className="text-sm text-neutral-500">{row.email} · {row.department||"No department"} · {row.job_title||"No title"}</div></div><div className="flex flex-wrap items-center gap-2"><span className="text-xs text-neutral-500">{row.annual_leave_days??0} days leave · Medical {money(row.medical_insurance_limit_minor,row.payroll_currency||base)} / year · Salary {money(row.base_salary_minor,payrollCurrency)} / {row.salary_period||"monthly"}</span><button className={secondary} onClick={()=>setOpen(!open)}>{open?"Close":"Edit HR profile"}</button></div></div>{open&&<form className="mt-4 space-y-5 border-t border-neutral-200 pt-4 dark:border-neutral-800" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);save({userId:row.id,employeeNo:f.get("employeeNo"),department:f.get("department"),jobTitle:f.get("jobTitle"),managerUserId:f.get("managerUserId"),joinDate:f.get("joinDate"),annualLeaveDays:f.get("annualLeaveDays"),medicalInsuranceLimit:f.get("medicalInsuranceLimit"),payrollCurrency:f.get("payrollCurrency"),reimbursementCurrency:f.get("reimbursementCurrency"),baseSalary:f.get("baseSalary"),salaryPeriod:f.get("salaryPeriod"),salaryEffectiveDate:f.get("salaryEffectiveDate"),legalName:f.get("legalName"),personalEmail:f.get("personalEmail"),phone:f.get("phone"),address:f.get("address"),nationality:f.get("nationality"),dateOfBirth:f.get("dateOfBirth"),employmentType:f.get("employmentType"),workLocation:f.get("workLocation"),active:f.get("active")==="on"}).then(()=>setOpen(false)).catch(()=>{});}}>
    <div><h3 className="text-sm font-semibold">Employment</h3><div className="mt-3 grid gap-3 md:grid-cols-3"><div><Label>Employee no.</Label><input name="employeeNo" defaultValue={row.employee_no||""} className={field}/></div><div><Label>Department</Label><input name="department" defaultValue={row.department||""} className={field}/></div><div><Label>Job title</Label><input name="jobTitle" defaultValue={row.job_title||""} className={field}/></div><div><Label>Manager</Label><select name="managerUserId" defaultValue={row.manager_user_id||""} className={field}><option value="">No manager</option>{employees.filter(x=>x.id!==row.id).map(x=><option key={x.id} value={x.id}>{x.name||x.email}</option>)}</select></div><div><Label>Join date</Label><input required type="date" name="joinDate" defaultValue={row.join_date||new Date().toISOString().slice(0,10)} className={field}/></div><div><Label>Employment type</Label><select name="employmentType" defaultValue={row.employment_type||"full_time"} className={field}><option value="full_time">Full-time</option><option value="part_time">Part-time</option><option value="contract">Contract</option><option value="intern">Intern</option><option value="other">Other</option></select></div><div><Label>Work location</Label><input name="workLocation" defaultValue={row.work_location||""} placeholder="Singapore" className={field}/></div><div><Label>Annual leave entitlement</Label><input required type="number" step="0.5" min="0" max="365" name="annualLeaveDays" defaultValue={row.annual_leave_days??14} className={field}/><p className="mt-1 text-xs text-neutral-500">Days per calendar year.</p></div><div className="flex items-end"><label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={row.active!==0}/> Active employee</label></div></div></div>
    <div className="border-t border-neutral-200 pt-4 dark:border-neutral-800"><h3 className="text-sm font-semibold">Salary & reimbursement</h3><div className="mt-3 grid gap-3 md:grid-cols-3"><div><Label>Base salary ({payrollCurrency})</Label><input required type="number" min="0" step={currencyStep(payrollCurrency)} name="baseSalary" inputMode="decimal" defaultValue={amountInput(row.base_salary_minor,row.payroll_currency||base)} className={field}/></div><div><Label>Payroll currency</Label><CurrencySelect name="payrollCurrency" value={payrollCurrency} onChange={setPayrollCurrency} defaultValue={row.payroll_currency||base} currencies={currencies}/></div><div><Label>Salary basis</Label><select name="salaryPeriod" defaultValue={row.salary_period||"monthly"} className={field}><option value="monthly">Monthly</option><option value="annual">Annual</option></select></div><div><Label>Salary effective date</Label><input type="date" name="salaryEffectiveDate" defaultValue={row.salary_effective_date||""} className={field}/></div><div><Label>Reimbursement currency</Label><CurrencySelect name="reimbursementCurrency" defaultValue={row.reimbursement_currency||base} currencies={currencies}/></div><div><Label>Annual Medical Insurance allowance ({payrollCurrency})</Label><input required type="number" min="0" step={currencyStep(payrollCurrency)} name="medicalInsuranceLimit" inputMode="decimal" defaultValue={amountInput(row.medical_insurance_limit_minor,row.payroll_currency||base)} className={field}/><p className="mt-1 text-xs text-neutral-500">Calendar-year claim limit. Its currency always follows Payroll currency.</p></div></div></div>
    <div className="border-t border-neutral-200 pt-4 dark:border-neutral-800"><div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold">Personal details</h3><span className="text-xs text-neutral-500">Visible only to the employee and Admin</span></div><div className="mt-3 grid gap-3 md:grid-cols-3"><div><Label>Legal name</Label><input name="legalName" defaultValue={row.legal_name||""} className={field}/></div><div><Label>Personal email</Label><input type="email" name="personalEmail" defaultValue={row.personal_email||""} className={field}/></div><div><Label>Phone</Label><input name="phone" defaultValue={row.phone||""} className={field}/></div><div><Label>Nationality</Label><input name="nationality" defaultValue={row.nationality||""} className={field}/></div><div><Label>Date of birth</Label><input type="date" name="dateOfBirth" defaultValue={row.date_of_birth||""} className={field}/></div><div className="md:col-span-3"><Label>Address</Label><textarea name="address" rows={2} defaultValue={row.address||""} className={field}/></div></div></div>
    <div className="flex items-center justify-between gap-3"><p className="text-xs text-neutral-500">Employees cannot modify these fields themselves.</p><button disabled={busy} className={primary}>Save employee</button></div>
  </form>}</Card>;
}

function Payroll({boot,busy,run}:{boot:Bootstrap;busy:boolean;run:any}){
  const [employees,setEmployees]=useState<any[]>([]);
  const [rows,setRows]=useState<any[]>([]);
  const [customFields,setCustomFields]=useState<PayslipCustomField[]>([]);
  const [customEditor,setCustomEditor]=useState<{index:number|null;name:string;amount:string;type:"contribution"|"deduction"}|null>(null);
  const [selectedUserId,setSelectedUserId]=useState("");
  const [payrollCurrency,setPayrollCurrency]=useState(boot.settings?.base_currency||"SGD");
  const [baseSalary,setBaseSalary]=useState("0");
  const [periodMonth,setPeriodMonth]=useState("");
  const [periodStart,setPeriodStart]=useState("");
  const [periodEnd,setPeriodEnd]=useState("");
  const load=useCallback(async()=>{setEmployees(await api("employees"));setRows(await api("admin-payslips"));},[]); useEffect(()=>{load();},[load]);
  const active=employees.filter(x=>x.active!==0);
  const selectedEmployee=active.find(x=>x.id===selectedUserId)||null;
  const selectEmployee=(userId:string)=>{setSelectedUserId(userId);const employee=active.find(x=>x.id===userId);if(!employee){setPayrollCurrency(boot.settings?.base_currency||"SGD");setBaseSalary("0");return;}const c=String(employee.payroll_currency||boot.settings?.base_currency||"SGD");setPayrollCurrency(c);setBaseSalary(amountInput(employee.base_salary_minor,c));};
  const openAddCustomField=()=>{if(customFields.length<20)setCustomEditor({index:null,name:"",amount:"",type:"contribution"});};
  const openEditCustomField=(index:number)=>{const current=customFields[index];if(current)setCustomEditor({index,name:current.name,amount:current.amount,type:current.type});};
  const saveCustomField=()=>{if(!customEditor)return;const editor=customEditor;const name=editor.name.trim();const amount=editor.amount.trim();const numeric=Number(amount);if(!name||amount===""||!Number.isFinite(numeric)||numeric<0)return;setCustomFields(v=>editor.index===null?[...v,{name,amount,type:editor.type}]:v.map((x,i)=>i===editor.index?{name,amount,type:editor.type}:x));setCustomEditor(null);};
  const removeCustomField=(index:number)=>setCustomFields(v=>v.filter((_,i)=>i!==index));
  const choosePeriodMonth=(value:string)=>{setPeriodMonth(value);if(!/^\d{4}-\d{2}$/.test(value))return;const year=Number(value.slice(0,4)),month=Number(value.slice(5,7));if(!Number.isInteger(year)||!Number.isInteger(month)||month<1||month>12)return;const lastDay=new Date(Date.UTC(year,month,0)).getUTCDate();setPeriodStart(`${value}-01`);setPeriodEnd(`${value}-${String(lastDay).padStart(2,"0")}`);};
  const submit=async(e:FormEvent<HTMLFormElement>)=>{e.preventDefault();const form=e.currentTarget;const f=new FormData(form);const userId=String(f.get("userId"));const file=f.get("file") as File;const cleanCustomFields=customFields.map(x=>({name:x.name.trim(),amount:x.amount.trim(),type:x.type})).filter(x=>x.name||x.amount);try{await run(async()=>{let attachmentFileId:string|undefined;if(file?.size) attachmentFileId=(await upload(file,"payslip",userId)).id;return act("createPayslip",{userId,periodStart:f.get("periodStart"),periodEnd:f.get("periodEnd"),payDate:f.get("payDate"),currency:payrollCurrency,baseSalary:f.get("baseSalary"),allowances:f.get("allowances"),bonus:f.get("bonus"),commission:f.get("commission"),employeeContribution:f.get("employeeContribution"),employerContribution:f.get("employerContribution"),tax:f.get("tax"),otherDeductions:f.get("otherDeductions"),customFields:cleanCustomFields,note:f.get("note"),attachmentFileId});},"Draft payslip created.");form.reset();setSelectedUserId("");setPayrollCurrency(boot.settings?.base_currency||"SGD");setBaseSalary("0");setPeriodMonth("");setPeriodStart("");setPeriodEnd("");setCustomFields([]);setCustomEditor(null);await load();}catch{}};
  const moneyFields:[string,string][]=[["Allowances","allowances"],["Bonus","bonus"],["Commission","commission"],["Employee contribution","employeeContribution"],["Employer contribution","employerContribution"],["Tax","tax"],["Other deductions","otherDeductions"]];
  return <div className="grid gap-4 xl:grid-cols-[460px_1fr]"><Card><h2 className="font-semibold">Create payslip</h2><p className="mt-1 text-xs text-neutral-500">Choose the payroll currency for every payslip. All monetary lines below use that selected currency. Reporting equivalent uses {boot.settings?.base_currency||"SGD"} with a locked FX snapshot.</p><form onSubmit={submit} className="mt-4 space-y-3"><div><Label>Employee</Label><select required name="userId" value={selectedUserId} onChange={(e:any)=>selectEmployee(String(e.target.value))} className={field}><option value="">Select employee</option>{active.map(x=><option key={x.id} value={x.id}>{x.name||x.email}</option>)}</select><p className="mt-1 text-xs text-neutral-500">Selecting an employee loads the HR payroll currency and base salary automatically. Employee ID and join date are snapshotted into the payslip.</p></div>{selectedEmployee&&<div className="grid gap-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-sm dark:border-neutral-800 dark:bg-neutral-900 sm:grid-cols-2"><div><div className="text-xs text-neutral-500">Employee ID</div><div className="font-medium">{selectedEmployee.employee_no||"Not set"}</div></div><div><div className="text-xs text-neutral-500">Join date</div><div className="font-medium">{formatDate(selectedEmployee.join_date)}</div></div><div><div className="text-xs text-neutral-500">Job title</div><div className="font-medium">{selectedEmployee.job_title||"—"}</div></div><div><div className="text-xs text-neutral-500">HR base salary</div><div className="font-medium">{money(selectedEmployee.base_salary_minor,selectedEmployee.payroll_currency||payrollCurrency)}</div></div></div>}<div className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800"><div><Label>Period month (quick select)</Label><input type="month" value={periodMonth} onChange={(e:any)=>choosePeriodMonth(String(e.target.value))} className={field}/><p className="mt-1 text-xs text-neutral-500">Selecting a month automatically fills the first and last calendar day. You can still edit the dates below for a custom payroll period.</p></div><div className="mt-3 grid grid-cols-2 gap-2"><div><Label>Period start</Label><input required type="date" name="periodStart" value={periodStart} onChange={(e:any)=>{setPeriodStart(String(e.target.value));setPeriodMonth("");}} className={field}/></div><div><Label>Period end</Label><input required type="date" name="periodEnd" value={periodEnd} onChange={(e:any)=>{setPeriodEnd(String(e.target.value));setPeriodMonth("");}} className={field}/></div></div></div><div className="grid grid-cols-2 gap-2"><div><Label>Pay date</Label><input required type="date" name="payDate" className={field}/></div><div><Label>Payroll currency</Label><CurrencySelect name="currency" value={payrollCurrency} onChange={setPayrollCurrency} defaultValue={boot.settings?.base_currency||"SGD"} currencies={boot.currencies}/></div></div>
  <div className="grid gap-3 sm:grid-cols-2"><div><Label>Base salary ({payrollCurrency})</Label><input required type="number" min="0" step={currencyStep(payrollCurrency)} name="baseSalary" inputMode="decimal" value={baseSalary} onChange={(e:any)=>setBaseSalary(String(e.target.value))} className={field}/><p className="mt-1 text-xs text-neutral-500">Loaded from HR when the employee is selected. Editing changes this payslip only.</p></div>{moneyFields.map(([l,n])=><div key={n}><Label>{l} ({payrollCurrency})</Label><input required type="number" min="0" step={currencyStep(payrollCurrency)} name={n} inputMode="decimal" defaultValue="0" className={field}/></div>)}</div>
  <div className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="text-sm font-medium">Custom payroll items</div><div className="mt-1 text-xs text-neutral-500">Each item has a name, numeric amount and Contribution (+) or Deduction (-) type. Editing opens in a full-width dialog so long item names remain easy to enter.</div></div><button type="button" className={secondary} disabled={customFields.length>=20} onClick={openAddCustomField}>Add item</button></div>{customFields.length>0&&<div className="mt-3 space-y-2">{customFields.map((x,i)=><div key={i} className="flex flex-col gap-2 rounded-lg bg-neutral-50 p-3 dark:bg-neutral-900 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><div className="break-words text-sm font-medium">{x.name}</div><div className="mt-1 text-xs text-neutral-500">{x.type==="contribution"?"Contribution (+)":"Deduction (-)"} · {payrollCurrency} {x.amount}</div></div><div className="flex shrink-0 gap-2"><button type="button" className={secondary} onClick={()=>openEditCustomField(i)}>Edit</button><button type="button" className={danger} onClick={()=>removeCustomField(i)}>Remove</button></div></div>)}</div>}<div className="mt-2 text-xs text-neutral-500">Currency: {payrollCurrency}. Maximum 20 custom items per payslip.</div></div>
  {customEditor&&<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-label="Edit custom payroll item" onMouseDown={(e:any)=>{if(e.target===e.currentTarget)setCustomEditor(null);}}><div className="w-full max-w-lg rounded-xl border border-neutral-200 bg-white p-5 shadow-xl dark:border-neutral-800 dark:bg-neutral-950"><div className="flex items-center justify-between gap-3"><div><h3 className="font-semibold">{customEditor.index===null?"Add custom payroll item":"Edit custom payroll item"}</h3><p className="mt-1 text-xs text-neutral-500">Currency: {payrollCurrency}</p></div><button type="button" className={secondary} onClick={()=>setCustomEditor(null)}>Close</button></div><div className="mt-4 space-y-3"><div><Label>Name</Label><input autoFocus maxLength={100} placeholder="e.g. Housing allowance" value={customEditor.name} onChange={(e:any)=>setCustomEditor(v=>v?{...v,name:String(e.target.value)}:v)} className={field}/></div><div><Label>Amount ({payrollCurrency})</Label><input type="number" min="0" step={currencyStep(payrollCurrency)} inputMode="decimal" placeholder="0.00" value={customEditor.amount} onChange={(e:any)=>setCustomEditor(v=>v?{...v,amount:String(e.target.value)}:v)} className={field}/></div><div><Label>Type</Label><select value={customEditor.type} onChange={(e:any)=>setCustomEditor(v=>v?{...v,type:e.target.value==="deduction"?"deduction":"contribution"}:v)} className={field}><option value="contribution">Contribution (+)</option><option value="deduction">Deduction (-)</option></select></div><div className="flex justify-end gap-2 pt-2"><button type="button" className={secondary} onClick={()=>setCustomEditor(null)}>Cancel</button><button type="button" className={primary} disabled={!customEditor.name.trim()||customEditor.amount.trim()===""||!Number.isFinite(Number(customEditor.amount))||Number(customEditor.amount)<0} onClick={saveCustomField}>Save item</button></div></div></div></div>}
  <div><Label>Note</Label><textarea name="note" rows={2} className={field}/></div><div><Label>Original payslip PDF/image (optional)</Label><input type="file" name="file" accept="application/pdf,image/jpeg,image/png,image/webp" className={field}/></div><button disabled={busy||!active.length} className={primary}>Create draft</button></form></Card>
  <Card><h2 className="mb-3 font-semibold">Payroll records</h2>{!rows.length?<Empty/>:<div className="space-y-2">{rows.map(p=>{const custom=parsePayslipCustomFields(p.custom_fields_json);return <div key={p.id} className="rounded-lg border border-neutral-200 p-3 dark:border-neutral-800"><div className="flex flex-wrap justify-between gap-2"><div><div className="font-medium">{p.name||p.email} · Net {money(p.net_minor,p.currency)} <span className="text-xs font-normal text-neutral-500">({p.currency})</span></div><div className="text-sm text-neutral-500">{formatDate(p.period_start)} → {formatDate(p.period_end)} · pay {formatDate(p.pay_date)}</div></div><Status value={p.status}/></div>{custom.length>0&&<div className="mt-2 flex flex-wrap gap-2">{custom.map((x,i)=><span key={i} className="rounded-md bg-neutral-50 px-2 py-1 text-xs dark:bg-neutral-900"><span className="text-neutral-500">{x.type==="legacy"?x.name:`${x.type==="contribution"?"Contribution":"Deduction"} · ${x.name}`}:</span> {x.type==="legacy"?(x.value||"—"):`${x.type==="contribution"?"+":"-"}${money(x.amountMinor||0,p.currency)}`}</span>)}</div>}<div className="mt-2 text-xs text-neutral-500">Employee ID: {p.employee_no_snapshot||p.current_employee_no||"—"} · Join date: {formatDate(p.join_date_snapshot||p.current_join_date)} · Payroll currency: {p.currency} · Reporting: {money(p.net_reporting_minor,p.reporting_currency)} · FX {Number(p.fx_rate_to_reporting).toFixed(6)} ({p.fx_source}, {p.fx_rate_date})</div><div className="mt-3 flex flex-wrap gap-2"><a className={secondary} href={`/api/oa/payslips/${p.id}/pdf?entity_id=${encodeURIComponent(selectedOaEntityId)}`}>Download PDF</a>{p.attachment_file_id&&<a className={secondary} href={`${oaFileUrl(p.attachment_file_id)}`}>Attachment</a>}{p.status==="draft"&&<button disabled={busy} className={primary} onClick={()=>run(()=>act("publishPayslip",{id:p.id}),"Payslip published.").then(load).catch(()=>{})}>Publish</button>}{p.status!=="void"&&<button disabled={busy} className={danger} onClick={()=>run(()=>act("voidPayslip",{id:p.id}),"Payslip voided.").then(load).catch(()=>{})}>Void</button>}</div></div>})}</div>}</Card></div>;
}

function Settings({boot,busy,run}:{boot:Bootstrap;busy:boolean;run:any}){
  const [data,setData]=useState<any>(null); const load=useCallback(()=>api("settings").then(setData),[]); useEffect(()=>{load();},[load]);
  if(!data)return <div className="text-sm text-neutral-500">Loading settings…</div>;
  const save=(e:FormEvent<HTMLFormElement>)=>{e.preventDefault();const f=new FormData(e.currentTarget);run(()=>act("updateSettings",{companyName:f.get("companyName"),baseCurrency:f.get("baseCurrency"),defaultAnnualLeaveDays:f.get("defaultAnnualLeaveDays"),leaveApprovalFlow:f.get("leaveApprovalFlow"),expenseApprovalFlow:f.get("expenseApprovalFlow")}),"OA settings saved.").then(load).catch(()=>{});};
  const saveEmail=(e:FormEvent<HTMLFormElement>)=>{e.preventDefault();const f=new FormData(e.currentTarget);run(()=>act("updateEmailSettings",{emailEnabled:f.get("emailEnabled")==="on",emailProvider:f.get("emailProvider"),emailFromName:f.get("emailFromName"),emailFromAddress:f.get("emailFromAddress"),emailReplyTo:f.get("emailReplyTo"),emailApiKey:f.get("emailApiKey"),clearEmailApiKey:f.get("clearEmailApiKey")==="on"}),"Email settings saved.").then(load).catch(()=>{});};
  const testEmail=(e:FormEvent<HTMLFormElement>)=>{e.preventDefault();const f=new FormData(e.currentTarget);run(()=>act("testEmail",{to:f.get("to")}),"Test email sent.").then(load).catch(()=>{});};
  const addHoliday=(e:FormEvent<HTMLFormElement>)=>{e.preventDefault();const form=e.currentTarget;const f=new FormData(form);run(()=>act("addHoliday",{holidayDate:f.get("holidayDate"),name:f.get("name")}),"Holiday saved.").then(()=>{form.reset();return load();}).catch(()=>{});};
  const email=data.email||{};
  return <div className="space-y-4">
    <div className="grid gap-4 xl:grid-cols-2">
      <div className="space-y-4">
        <Card><h2 className="font-semibold">OA settings</h2><form onSubmit={save} className="mt-4 space-y-3"><div><Label>Company name</Label><input name="companyName" defaultValue={data.settings?.company_name||"Company"} className={field}/></div><div><Label>Reporting / base currency</Label><CurrencySelect name="baseCurrency" defaultValue={data.settings?.base_currency||boot.settings?.base_currency||"SGD"} currencies={boot.currencies}/><p className="mt-1 text-xs text-neutral-500">Salary and expense source currencies remain unchanged; this controls reporting equivalents.</p></div><div><Label>Default annual leave days</Label><input required type="number" min="0" max="365" step="0.5" name="defaultAnnualLeaveDays" defaultValue={data.settings?.default_annual_leave_days??14} className={field}/></div><div><Label>Leave approval workflow</Label><select name="leaveApprovalFlow" defaultValue={data.settings?.leave_approval_flow||"manager_admin"} className={field}><option value="manager_admin">Manager → Admin</option><option value="manager">Manager only</option><option value="admin">Admin only</option></select><p className="mt-1 text-xs text-neutral-500">If Manager is required but an employee has no manager, the request falls back to Admin.</p></div><div><Label>Expense approval workflow</Label><select name="expenseApprovalFlow" defaultValue={data.settings?.expense_approval_flow||"manager_admin"} className={field}><option value="manager_admin">Manager → Admin</option><option value="manager">Manager only</option><option value="admin">Admin only</option></select></div><button disabled={busy} className={primary}>Save settings</button></form></Card>
        <Card><h2 className="font-semibold">FX provider</h2><p className="mt-2 text-sm">Frankfurter · free public API · no API key required.</p><p className="mt-1 text-xs text-neutral-500">Rates are cached in D1 and every financial record stores its own rate/date/source snapshot.</p></Card>
      </div>
      <div className="space-y-4">
        <Card><h2 className="font-semibold">Public holidays</h2><form onSubmit={addHoliday} className="mt-3 grid grid-cols-[150px_1fr_auto] gap-2"><input required type="date" name="holidayDate" className={field}/><input required name="name" placeholder="Holiday name" className={field}/><button disabled={busy} className={secondary}>Add</button></form><div className="mt-3 space-y-1">{data.holidays.map((h:any)=><div key={h.id} className="flex items-center justify-between rounded-lg bg-neutral-50 px-3 py-2 text-sm dark:bg-neutral-900"><span>{h.holiday_date} · {h.name}</span><button disabled={busy} className="text-xs text-red-600" onClick={()=>run(()=>act("deleteHoliday",{id:h.id}),"Holiday removed.").then(load).catch(()=>{})}>Delete</button></div>)}</div></Card>
        <Card><h2 className="font-semibold">Recent FX cache</h2>{!data.fxCache.length?<Empty>No FX rates cached yet.</Empty>:<div className="mt-3 space-y-1 text-xs">{data.fxCache.map((x:any)=><div key={`${x.base_currency}-${x.quote_currency}-${x.requested_date}`} className="flex justify-between rounded bg-neutral-50 p-2 dark:bg-neutral-900"><span>{x.base_currency}/{x.quote_currency} · request {x.requested_date}</span><span>{Number(x.rate).toFixed(6)} · {x.provider_date}</span></div>)}</div>}</Card>
      </div>
    </div>

    <Card><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold">Email delivery</h2><p className="mt-1 text-sm text-neutral-500">Resend is used for approval notifications and account password recovery. The approval-email switch below does not disable password-reset emails.</p></div><div className="flex gap-2"><span className={`rounded-full px-2 py-1 text-xs ${email.email_enabled?"bg-emerald-100 text-emerald-800":"bg-neutral-100 text-neutral-600"}`}>{email.email_enabled?"Enabled":"Disabled"}</span><span className={`rounded-full px-2 py-1 text-xs ${email.email_api_key_configured?"bg-emerald-100 text-emerald-800":"bg-amber-100 text-amber-800"}`}>{email.email_api_key_configured?"API key configured":"API key missing"}</span></div></div>
      {!email.settings_master_key_configured&&<div className="mt-4"><ErrorBox message="OA_SETTINGS_MASTER_KEY is not configured on this Worker. Set it before saving a Resend API key."/></div>}
      <form onSubmit={saveEmail} className="mt-4 grid gap-3 lg:grid-cols-2" key={`${email.email_enabled}-${email.email_from_address}-${email.email_api_key_configured}`}>
        <div className="lg:col-span-2 flex items-center gap-2"><input id="emailEnabled" type="checkbox" name="emailEnabled" defaultChecked={Boolean(email.email_enabled)} className="h-4 w-4"/><label htmlFor="emailEnabled" className="text-sm font-medium">Enable approval email notifications</label></div>
        <div><Label>Email provider</Label><select name="emailProvider" defaultValue={email.email_provider||"resend"} className={field}><option value="resend">Resend</option></select></div>
        <div><Label>From name</Label><input name="emailFromName" defaultValue={email.email_from_name||data.settings?.company_name||"OA Notifications"} className={field}/></div>
        <div><Label>From email address</Label><input type="email" name="emailFromAddress" defaultValue={email.email_from_address||""} placeholder="oa@yourdomain.com" className={field}/><p className="mt-1 text-xs text-neutral-500">Use an address on a domain verified in Resend.</p></div>
        <div><Label>Reply-To (optional)</Label><input type="email" name="emailReplyTo" defaultValue={email.email_reply_to||""} placeholder="hr@yourdomain.com" className={field}/></div>
        <div className="lg:col-span-2"><Label>Resend API key</Label><input type="password" autoComplete="new-password" name="emailApiKey" placeholder={email.email_api_key_configured?"Configured — leave blank to keep existing key":"re_..."} className={field}/><p className="mt-1 text-xs text-neutral-500">The key is encrypted before it is stored in D1 and is never returned to the browser. The same sender and key are used for password-reset emails.</p></div>
        {email.email_api_key_configured&&<div className="lg:col-span-2 flex items-center gap-2"><input id="clearEmailApiKey" type="checkbox" name="clearEmailApiKey" className="h-4 w-4"/><label htmlFor="clearEmailApiKey" className="text-sm text-red-700">Remove the currently stored API key</label></div>}
        <div className="lg:col-span-2"><button disabled={busy||!email.settings_master_key_configured} className={primary}>Save email settings</button></div>
      </form>
      <form onSubmit={testEmail} className="mt-5 flex flex-col gap-2 border-t border-neutral-200 pt-4 sm:flex-row dark:border-neutral-800"><input required type="email" name="to" defaultValue={boot.viewer.email} className={field} placeholder="Test recipient"/><button disabled={busy||!email.email_enabled} className={secondary}>Send test email</button></form>
    </Card>

    <Card><h2 className="font-semibold">Recent email delivery log</h2><p className="mt-1 text-xs text-neutral-500">Latest 50 approval, test, and password-recovery email attempts. Approval-email failures never roll back the leave/expense transaction.</p>{!data.emailLog?.length?<div className="mt-3"><Empty>No email notifications have been attempted yet.</Empty></div>:<div className="mt-3 overflow-x-auto"><table className="min-w-full text-left text-xs"><thead className="text-neutral-500"><tr><th className="p-2">Time</th><th className="p-2">Recipient</th><th className="p-2">Subject</th><th className="p-2">Status</th><th className="p-2">Error</th></tr></thead><tbody>{data.emailLog.map((x:any)=><tr key={x.id} className="border-t border-neutral-100 dark:border-neutral-800"><td className="p-2 whitespace-nowrap">{String(x.created_at||"")}</td><td className="p-2">{x.recipient_email}</td><td className="p-2">{x.subject}</td><td className="p-2"><Status value={x.status}/></td><td className="p-2 max-w-[320px] truncate text-red-600" title={x.error||""}>{x.error||"—"}</td></tr>)}</tbody></table></div>}</Card>
  </div>;
}

