"use client";

import {useCallback,useEffect,useState} from "react";

export type FinanceLanguage="en"|"zh";
export const financeTr=(language:FinanceLanguage,english:string,chinese:string)=>
 language==="zh"?chinese:english;
const key="oa.language";
const eventName="oa-language-changed";
function readLanguage():FinanceLanguage{
 if(typeof window==="undefined")return "en";
 try{
  const stored=window.localStorage.getItem(key);
  if(stored==="en"||stored==="zh")return stored;
 }catch{ /* private browsing can disable storage */ }
 const dom=document.documentElement.lang.toLowerCase();
 if(dom.startsWith("zh"))return "zh";
 return navigator.language.toLowerCase().startsWith("zh")?"zh":"en";
}
export function useFinanceLanguage():[FinanceLanguage,(lang:FinanceLanguage)=>void]{
 const [language,setLanguage]=useState<FinanceLanguage>("en");
 useEffect(()=>{
  const sync=()=>setLanguage(readLanguage());
  sync();
  window.addEventListener(eventName,sync);
  window.addEventListener("storage",sync);
  return ()=>{window.removeEventListener(eventName,sync);window.removeEventListener("storage",sync);};
 },[]);
 const update=useCallback((next:FinanceLanguage)=>{
  try{window.localStorage.setItem(key,next);}catch{}
  document.documentElement.lang=next==="zh"?"zh-CN":"en";
  setLanguage(next);
  window.dispatchEvent(new Event(eventName));
 },[]);
 return [language,update];
}
export function financeError(language:FinanceLanguage,message:string):string{
 if(language==="en")return message;
 const known=[
  [/Invalid credit note amount/i,"贷项抵扣金额无效：必须大于零且符合币种小数位要求"],
  [/Invalid YYYY-MM-DD date/i,"日期无效，请选择正确的年月日"],
  [/Credit note requires one matching/i,"未找到唯一匹配的已审核原发票，请核对公司、往来单位、币种及原发票编号"],
  [/Credit note exceeds|Credit note cannot be applied/i,"贷项抵扣失败：可能已抵扣、超出发票净额或原发票有待审核收付款凭证"],
  [/Withdrawal reason must contain/i,"撤回原因至少8个字符"],
  [/Withdrawal or reversal not permitted|Settlement reversal not permitted|Invoice withdrawal not permitted/i,"无法撤回，请确认没有待审核凭证；撤回发票前必须无有效收付款及贷项"],
  [/Credit note requires its number/i,"请填写贷项通知单编号和原发票编号"],
  [/Credit note counterparty/i,"贷项通知单往来单位与已批准资料不一致"],
  [/Duplicate invoice number|duplicate normalized invoice number/i,"已存在相同发票编号，无法重复入账"],
  [/Invoice review mismatch|correct all required counterparty details/i,"发票与已批准往来单位或本公司收款账户资料不一致，请先更正全部必填校验项"],
  [/Bank account verification required/i,"银行账户验证未通过"],
  [/Invoice was already reviewed|Invoice is not awaiting review/i,"发票已被审核或不再处于待审核状态"],
  [/Cannot approve or reject your own proof submission/i,"普通管理员不能审核自己提交的收付款凭证，请由另一名管理员审核。"],
  [/Assignee must be an active different Entity admin/i,"审批人必须是有权限的管理员；仅超级管理员可以指派自己审核自己的凭证。"],
  [/Assigned administrator only/i,"此凭证已指派，仅指定管理员可以审核。"],
  [/Settlement amount must be positive and no greater than remaining balance/i,"本次收付款金额必须大于零且不能超过剩余余额。"],
  [/Invalid settlement amount/i,"本次收付款金额或小数位无效。"],
  [/Settlement amount or invoice state changed/i,"凭证金额或发票状态已变化，系统正在重新加载最新数据。"],
  [/Settlement is (?:no longer|not) pending|Settlement approval conflict/i,"凭证状态已变化，系统正在重新加载最新数据，请核对当前状态。"],
  [/Bank account mismatch: settlement approval blocked|Bank account changed: supplier payment requires re-verification/i,"供应商银行账号未通过复核，请重新验证后再批准付款。"],
  [/Finance permissions temporarily unavailable/i,"财务权限暂时无法验证，请重试"],
  [/Unauthorized|Forbidden/i,"没有执行此操作的权限"],
  [/Failed to fetch|NetworkError/i,"网络请求失败"],
  [/Possible duplicate invoice/i,"检测到疑似重复发票，请先处理排重提示"],
  [/missing|not found/i,"找不到所需数据"],
  [/invalid/i,"数据格式无效"]
 ] as const;
 for(const [regex,translation] of known)if(regex.test(message))return translation;
 return "操作未成功，请检查输入或联系管理员。";
}
