// Calendar dates, not instants. Ambiguous numeric dates default to DMY.
export function validIsoDate(value:unknown):string|null{
 const s=String(value??"").trim();
 if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s))return null;
 const time=Date.parse(s+"T00:00:00.000Z");
 return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===s?s:null;
}
function iso(year:string,month:string,day:string){
 return validIsoDate(year+"-"+month.padStart(2,"0")+"-"+day.padStart(2,"0"));
}
export function normalizeInvoiceDate(raw:unknown,normalized:unknown,order:unknown):string|null{
 const text=String(raw??"").trim();
 const fallback=String(normalized??"").trim();
 const source=text||fallback;
 const ymd=source.match(/^([0-9]{4})[-/.]([0-9]{1,2})[-/.]([0-9]{1,2})$/);
 if(ymd)return iso(ymd[1],ymd[2],ymd[3]);
 const numeric=source.match(/^([0-9]{1,2})([-/.])([0-9]{1,2})\2([0-9]{4})$/);
 if(numeric){
  const [,first,,second,year]=numeric;
  if(Number(first)>12&&Number(second)>12)return null;
  const mdy=Number(first)<=12&&(Number(second)>12||String(order??"").trim().toUpperCase()==="MDY"&&Number(first)<=12&&Number(second)<=12);
  return mdy?iso(year,first,second):iso(year,second,first);
 }
 // Named-month and other nonnumeric formats: use the model's ISO result.
 return validIsoDate(fallback);
}
