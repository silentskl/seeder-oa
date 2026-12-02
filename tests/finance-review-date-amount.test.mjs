import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"..");
const app=path.resolve(process.argv[2]||".");
const ts=createRequire(path.join(app,"package.json"))("typescript");
const read=p=>fs.readFileSync(path.join(root,p),"utf8");
const src=read("overlay/lib/oa/finance-dates.ts");
const mod={exports:{}};
new Function("exports",ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(mod.exports);
const {normalizeInvoiceDate:d,validIsoDate}=mod.exports;
for(const [raw,normalized,order,expected] of [
 ["03/11/2026","2026-03-11","","2026-11-03"],
 ["03-11-2026","2026-03-11","DMY","2026-11-03"],
 ["03.11.2026","2026-03-11","DMY","2026-11-03"],
 ["03/11/2026","2026-03-11","MDY","2026-03-11"],
 ["11/23/2026","","","2026-11-23"],
 ["23/11/2026","","MDY","2026-11-23"],
 ["2026-11-03","2026-03-11","MDY","2026-11-03"],
 ["31/02/2026","2026-02-28","","null"],
 ["29/02/2024","","","2024-02-29"],
 ["3 November 2026","2026-11-03","","2026-11-03"],
 ["","2026-11-03","","2026-11-03"]
])assert.equal(d(raw,normalized,order),expected==="null"?null:expected);
assert.equal(validIsoDate("2026-02-30"),null);
assert.equal(validIsoDate("2026-11-03-extra"),null);
const api=read("overlay/app/api/oa/finance/route.ts");
const amountLine=api.split("\n").find(l=>l.includes(".test(raw)")&&l.includes("Invalid credit note amount"));
assert.ok(amountLine);
const expression=amountLine.match(/if\(!\/(.*?)\/\.test\(raw\)/);
assert.ok(expression);
const rx=new RegExp(expression[1]);
for(const value of ["4.47","-4.47","1","0.01"])assert.ok(rx.test(value),value);
for(const value of ["abc","4.4.7","4e2","","1,000"])assert.ok(!rx.test(value),value);
const ui=read("overlay/components/oa/finance-console.tsx");
assert.ok(ui.includes("reviewFeedback.id===review.id")&&ui.includes("setReviewSuccess(message)")&&ui.includes("void submitInvoiceReview()"));
for(const [name,source,kind] of [["finance-console.tsx",ui,ts.ScriptKind.TSX],["route.ts",api,ts.ScriptKind.TS],["finance-ai.ts",read("overlay/lib/oa/finance-ai.ts"),ts.ScriptKind.TS]]){
 const diagnostics=ts.createSourceFile(name,source,ts.ScriptTarget.Latest,true,kind).parseDiagnostics;
 assert.deepEqual(diagnostics.map(x=>ts.flattenDiagnosticMessageText(x.messageText,"\n")),[],name);
}
console.log("PASS date order, calendar validity, credit amount grammar and review feedback wiring");
