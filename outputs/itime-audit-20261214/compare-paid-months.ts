import {loadEnvConfig} from "@next/env";
import {readFileSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import * as XLSX from "xlsx";
import {getPrisma} from "@/lib/prisma";
import {assessBankDay,readIntervals,decimalBankMinutes,bankTime} from "@/lib/time-bank";
loadEnvConfig(process.cwd());
const path="C:/OneDrive/OneDrive - Oasipor - Medicalwear/9. Produção/4. RH/2. Horas extra/HORAS RH_Produção_10.2026.xlsx";
async function main(){const db=getPrisma();try{
 const bytes=readFileSync(path),hash=createHash("sha256").update(bytes).digest("hex"),book=XLSX.read(bytes,{type:"buffer",cellDates:true}),sheet=book.Sheets["Folha1"];
 if(!sheet)throw new Error("Folha1 não encontrada");
 console.log(JSON.stringify({headers:XLSX.utils.sheet_to_json(sheet,{header:1,range:2,blankrows:false}).slice(0,2)}));
 const payments=await db.timeBankMovement.findMany({where:{kind:"PAYMENT",reason:{contains:"HORAS RH_Produção_10.2026.xlsx"}},include:{user:{select:{id:true,name:true,attendanceCode:true,department:{select:{name:true}}}}},orderBy:[{userId:"asc"},{day:"asc"}]});
 const ids=[...new Set(payments.map(p=>p.userId))],days=await db.attendanceDay.findMany({where:{userId:{in:ids},day:{gte:"2026-01-01",lte:"2026-11-30"}}});
 const result=payments.map(p=>{
  const cell=p.reason.match(/Folha1!([A-Z]+\d+)/)?.[1];if(!cell)throw new Error("Referência de origem em falta");
  const v=sheet[cell]?.v;if(v==null)throw new Error(`Célula vazia: ${cell}`);
  const match=String(v).replace(",",".").match(/\d+(?:\.\d+)?/);if(!match)throw new Error(`Valor inválido: ${cell}`);
  const paid=decimalBankMinutes(match[0]);if(paid!==-p.minutes)throw new Error(`Pagamento diverge da origem: ${cell}`);
  const month=p.day.slice(0,7),rows=days.filter(d=>d.userId===p.userId&&d.day.startsWith(month));
  let credit=0,debit=0,approvedCredit=0,approvedDebit=0;const unresolved:string[]=[];
  for(const d of rows){const a=assessBankDay({...d,intervals:readIntervals(d.intervals)});if("error" in a.calculation||a.calculation.reviewReason){unresolved.push(d.day);continue;}credit+=a.calculation.credit;debit+=a.calculation.debit;if(d.status==="APPROVED"){approvedCredit+=a.calculation.credit;approvedDebit+=a.calculation.debit;}}
  return {name:p.user.name,code:p.user.attendanceCode,department:p.user.department?.name,sourceName:sheet[`A${cell.match(/\d+/)![0]}`]?.v,cell,sourceValue:v,month,paid,paidText:bankTime(paid),credit,creditText:bankTime(credit),debit,net:credit-debit,approvedCredit,approvedDebit,difference:credit-paid,differenceText:bankTime(credit-paid),days:rows.length,pending:rows.filter(d=>d.status!=="APPROVED").length,unresolved,otherContract:String(v).includes("outro contrato")};
 });
 const registered=new Set(result.map(r=>r.cell)),other=[];
 for(let row=5;row<=27;row++)for(const col of ["E","F","G","H","I"]){const address=col+row,cell=sheet[address];if(cell?.v&&!registered.has(address))other.push({cell:address,value:cell.v,name:sheet[`A${row}`]?.v});}
 const totals={paid:result.reduce((n,r)=>n+r.paid,0),credit:result.reduce((n,r)=>n+r.credit,0),debit:result.reduce((n,r)=>n+r.debit,0),pending:result.reduce((n,r)=>n+r.pending,0),unresolved:result.reduce((n,r)=>n+r.unresolved.length,0)};
 const report={at:new Date(),source:path,hash,result,other,totals};
 writeFileSync("outputs/itime-audit-20261214/paid-months-comparison.json",JSON.stringify(report,null,2));
 console.log(JSON.stringify(report,null,2));
 const esc=(v:unknown)=>String(v).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll('"',"&quot;");
 const html=`<!doctype html><html lang="pt"><meta charset="utf-8"><title>Conferência de meses pagos</title><style>body{font:14px Arial;margin:32px;color:#19232b}table{border-collapse:collapse;width:100%}td,th{padding:9px;border-bottom:1px solid #ccd3d9;text-align:left}th{background:#edf1f4}h1{font-size:24px}p{line-height:1.6}.num{white-space:nowrap}</style><h1>Conferência de meses pagos em 2026</h1><p>Consulta de ${esc(new Date().toISOString())}. Sem alterações no banco de horas ou no Excel. Apenas pagamentos já associados a utilizadores da aplicação. Extras calculados pelas regras atuais, incluindo propostas ainda não aprovadas quando calculáveis. Débitos apresentados separadamente. Diferença = extras calculados menos horas pagas. Não demonstra o mês em que o trabalho pago foi efetivamente prestado.</p><table><thead><tr>${["Pessoa","Mês","Excel: pago","App: extras","App: faltas","Diferença","Dias pendentes","Observação"].map(h=>`<th>${h}</th>`).join("")}</tr></thead><tbody>${result.map(r=>`<tr><td>${esc(r.name)}</td><td>${r.month}</td><td class="num">${bankTime(r.paid)}</td><td class="num">${r.days?bankTime(r.credit):"Sem picagens"}</td><td class="num">${r.days?bankTime(r.debit):"—"}</td><td class="num">${r.days?bankTime(r.difference):"Não comparável"}</td><td>${r.pending}</td><td>${r.otherContract?"Outro contrato. ":""}${r.unresolved.length?`${r.unresolved.length} dia(s) sem cálculo confirmado. `:""}${esc(r.cell)}</td></tr>`).join("")}</tbody></table><p>Origem: ${esc(path)}. SHA256: ${hash}. Os restantes pagamentos da folha, sem associação neste levantamento, não foram incluídos nos totais.</p></html>`;
 writeFileSync("outputs/itime-audit-20261214/conferencia-meses-pagos.html",html);
}finally{await db.$disconnect();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
