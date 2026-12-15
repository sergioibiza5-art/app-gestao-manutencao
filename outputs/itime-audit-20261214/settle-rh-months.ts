import {loadEnvConfig} from "@next/env";
import {readFileSync,writeFileSync,existsSync} from "node:fs";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import {Prisma} from "@prisma/client";
import {getPrisma} from "@/lib/prisma";
import {bankManageScope} from "@/lib/time-bank-service";
import {bankBalance,decimalBankMinutes} from "@/lib/time-bank";
loadEnvConfig(process.cwd());
const out="outputs/itime-audit-20261214",batch="rh-months-zero-20261215",source="C:/OneDrive/OneDrive - Oasipor - Medicalwear/9. Produção/4. RH/2. Horas extra/HORAS RH_Produção_10.2026.xlsx";
const columns={E:"2026-03",F:"2026-04",G:"2026-05",H:"2026-07",I:"2026-09"};
const rowCodes:Record<number,string>={5:"50",7:"60",10:"65",12:"67",13:"88",14:"89",15:"91",16:"1001",17:"1002",18:"1005",19:"1016",20:"1017",21:"1018",23:"1021",25:"1025",27:"1027"};
const aliases:Record<number,string>={6:"Alexandra Rocha",8:"Maria Inês Barbosa",9:"Núria Rodriguez",11:"Márcia Lourenço",22:"Daniel Quintino",24:"Bruno Pereira",26:"Carina Fernandes"};
const except=new Set(["50","88","89","91"]);
const json=(v:unknown)=>JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const uuid=(s:string)=>{const h=createHash("sha256").update(s).digest("hex").slice(0,32);return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;};
async function main(){const db=getPrisma();try{
 const bytes=readFileSync(source),hash=createHash("sha256").update(bytes).digest("hex");assert.equal(hash,"b47c838f4ae4a1f08413b2f2f33dcd15a9728c82f93804690db8b5962b616d8c");
 const sheet=XLSX.read(bytes,{type:"buffer"}).Sheets.Folha1;
 const actor=await db.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true,productionCoordinator:false},select:{id:true,name:true,role:true,productionCoordinator:true}});
 const users=await db.user.findMany({where:bankManageScope(actor),select:{id:true,name:true,attendanceCode:true,departmentId:true,timeBankProfile:true}});
 const matched=[],unmatched=[];
 for(let row=5;row<=27;row++){
  if(except.has(rowCodes[row]))continue;
  const found=rowCodes[row]?users.filter(u=>u.attendanceCode===rowCodes[row]):users.filter(u=>u.name===aliases[row]);
  assert(found.length<=1);if(!found.length){unmatched.push({row,name:sheet[`A${row}`]?.v,expected:aliases[row]??rowCodes[row]});continue;}
  matched.push({row,user:found[0]});
 }
 const ids=matched.map(m=>m.user.id),days=await db.attendanceDay.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}}),moves=await db.timeBankMovement.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
 const excluded=users.filter(u=>except.has(u.attendanceCode??""));assert.equal(excluded.length,4);
 const excludedDays=await db.attendanceDay.findMany({where:{userId:{in:excluded.map(u=>u.id)}},orderBy:{id:"asc"}}),excludedMoves=await db.timeBankMovement.findMany({where:{userId:{in:excluded.map(u=>u.id)}},orderBy:{id:"asc"}});
 const plans=matched.map(m=>({...m,months:Object.entries(columns).map(([col,month])=>{
  const cell=col+m.row,v=sheet[cell]?.v,number=v==null?null:String(v).replace(",",".").match(/\d+(?:\.\d+)?/)?.[0];
  const paid=number==null?0:decimalBankMinutes(number),own=moves.filter(x=>x.userId===m.user.id&&x.day.startsWith(month));
  assert.equal(own.filter(x=>x.kind==="PAYMENT").reduce((n,x)=>n-x.minutes,0),paid,`Pagamento não conciliado ${m.user.name} ${cell}`);
  const net=own.reduce((n,x)=>n+x.minutes,0);return {month,cell,sourceValue:v??null,paid,net,offset:-net,dayCount:days.filter(d=>d.userId===m.user.id&&d.day.startsWith(month)).length};
 })}));
 const baseline=`${out}/${batch}-baseline.json`;
 if(!process.argv.includes("--apply")){
  writeFileSync(baseline,JSON.stringify({batch,at:new Date(),hash,matched,unmatched,days,moves,plans,excluded,excludedDays,excludedMoves},null,2));
  console.log(JSON.stringify({matched:plans.map(p=>({name:p.user.name,code:p.user.attendanceCode,months:p.months})),unmatched,otherAccountNames:users.filter(u=>!rowCodes[0]&&!ids.includes(u.id)&&!except.has(u.attendanceCode??"")).map(u=>({name:u.name,code:u.attendanceCode}))},null,2));return;
 }
 assert(existsSync(baseline));const before=JSON.parse(readFileSync(baseline,"utf8"));const results=[];
 for(const p of plans){
  const result=await db.$transaction(async tx=>{
   await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('department-configuration'))`;
   await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('time-bank-person'),hashtext(${p.user.id}))`;
   await tx.user.findFirstOrThrow({where:{id:actor.id,role:"ADMIN",active:true,productionCoordinator:false},select:{id:true}});
   const current=await tx.user.findFirstOrThrow({where:{id:p.user.id,...bankManageScope(actor)},select:{id:true,name:true,attendanceCode:true,departmentId:true,timeBankProfile:true}});assert.deepEqual(json(current),before.matched.find((m:any)=>m.user.id===p.user.id).user);
   const oldDays=await tx.attendanceDay.findMany({where:{userId:p.user.id},orderBy:{id:"asc"}}),oldMoves=await tx.timeBankMovement.findMany({where:{userId:p.user.id},orderBy:{id:"asc"}});
   const prior=oldMoves.filter(m=>m.kind==="MONTH_SETTLEMENT");if(prior.some(m=>m.reason.includes(batch))){assert.equal(prior.filter(m=>m.reason.includes(batch)).length,5);return {name:p.user.name,mode:"already-applied"};}
   assert.deepEqual(json(oldDays),before.days.filter((d:any)=>d.userId===p.user.id));assert.deepEqual(json(oldMoves),before.moves.filter((m:any)=>m.userId===p.user.id));
   for(const month of p.months){
    const last=new Date(Date.UTC(2026,Number(month.month.slice(5)),0)).toISOString().slice(0,10);
    const reason=`${batch}; Mês liquidado pelo RH e colocado integralmente a zero por instrução expressa do administrador: créditos, débitos e pagamentos neutralizados. Origem Folha1!${month.cell}: ${month.sourceValue??"vazio; ignorar apuramento da aplicação"}. Pagamento considerado ${month.paid} min. Picagens e movimentos anteriores preservados. SHA256 ${hash}.`;
    await tx.timeBankMovement.create({data:{requestId:uuid(`${batch}:${p.user.id}:${month.month}`),userId:p.user.id,day:last,minutes:month.offset,kind:"MONTH_SETTLEMENT",reason,actorId:actor.id,actorName:actor.name}});
    const affected=oldDays.filter(d=>d.day.startsWith(month.month));
    const count=await tx.attendanceDay.updateMany({where:{id:{in:affected.map(d=>d.id)}},data:{status:"SETTLED",revision:{increment:1}}});assert.equal(count.count,affected.length);
    await tx.timeBankEvent.create({data:{userId:p.user.id,action:"Mês liquidado pelo RH",reason,actorId:actor.id,actorName:actor.name,before:json({month:month.month,net:month.net,days:affected}),after:json({month:month.month,net:0,offset:month.offset,paid:month.paid,status:"SETTLED"})}});
   }
   const newDays=await tx.attendanceDay.findMany({where:{userId:p.user.id},orderBy:{id:"asc"}}),newMoves=await tx.timeBankMovement.findMany({where:{userId:p.user.id},orderBy:{id:"asc"}});
   for(const old of oldMoves)assert.deepEqual(newMoves.find(m=>m.id===old.id),old);
   for(const old of oldDays){const next=newDays.find(d=>d.id===old.id)!;if(Object.values(columns).some(m=>old.day.startsWith(m))){for(const k of Object.keys(old) as (keyof typeof old)[])if(!["status","revision","updatedAt"].includes(k))assert.deepEqual(next[k],old[k]);assert.equal(next.status,"SETTLED");}else assert.deepEqual(next,old);}
   for(const month of p.months)assert.equal(newMoves.filter(m=>m.day.startsWith(month.month)).reduce((n,m)=>n+m.minutes,0),0);
   assert.deepEqual(await tx.timeBankProfile.findUnique({where:{userId:p.user.id}}),current.timeBankProfile);
   return {name:p.user.name,code:p.user.attendanceCode,months:5,daysSettled:p.months.reduce((n,m)=>n+m.dayCount,0),before:bankBalance(current.timeBankProfile,oldMoves),after:bankBalance(current.timeBankProfile,newMoves)};
  },{timeout:60000});results.push(result);writeFileSync(`${out}/${batch}-result.json`,JSON.stringify({at:new Date(),results,unmatched},null,2));console.log(JSON.stringify(result));
 }
 assert.deepEqual(json(await db.attendanceDay.findMany({where:{userId:{in:excluded.map(u=>u.id)}},orderBy:{id:"asc"}})),before.excludedDays);
 assert.deepEqual(json(await db.timeBankMovement.findMany({where:{userId:{in:excluded.map(u=>u.id)}},orderBy:{id:"asc"}})),before.excludedMoves);
 console.log("PASS: quatro exceções intactas; movimentos anteriores e meses não abrangidos preservados; 60 meses com saldo líquido zero.");
}finally{await db.$disconnect();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
