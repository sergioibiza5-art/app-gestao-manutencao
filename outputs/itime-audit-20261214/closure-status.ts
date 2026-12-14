import {loadEnvConfig} from "@next/env";
import {readFileSync,writeFileSync} from "node:fs";
import {getPrisma} from "@/lib/prisma";
import {readIntervals,bankBalance} from "@/lib/time-bank";
loadEnvConfig(process.cwd());
const out="outputs/itime-audit-20261214";
const codes=(JSON.parse(readFileSync(`${out}/staff-confirmed-shifts-verification.json`,"utf8")) as {people:{code:string}[]}).people.map(p=>p.code);
async function main(){
 const db=getPrisma();try{
  const users=await db.user.findMany({where:{attendanceCode:{in:codes}},select:{id:true,name:true,attendanceCode:true,department:{select:{name:true}},timeBankProfile:true},orderBy:{name:"asc"}});
  const days=await db.attendanceDay.findMany({where:{userId:{in:users.map(u=>u.id)},day:{gte:"2026-01-01",lte:"2026-11-30"}},orderBy:{day:"asc"}});
  const movements=await db.timeBankMovement.findMany({where:{userId:{in:users.map(u=>u.id)}},select:{id:true,userId:true,dayId:true,day:true,kind:true,minutes:true,reason:true}});
  const pending=days.filter(d=>d.status!=="APPROVED").map(d=>{
   const person=users.find(p=>p.id===d.userId)!;
   const calc=d.calculation as {error?:string;reviewReason?:string;credit?:number;debit?:number}|null;
   const intervals=readIntervals(d.intervals);
   const category=!intervals.length?"Sem picagens":intervals.some(i=>!i.start||!i.end)?"Picagens incompletas":calc?.error?"Erro / pausa por corrigir":calc?.reviewReason?"Justificação por confirmar":(calc?.debit??0)>0?"Horas em falta":(calc?.credit??0)>0?"Crédito por confirmar":"Saldo zero por rever";
   return {id:d.id,name:person.name,code:person.attendanceCode,department:person.department?.name,day:d.day,status:d.status,category,kind:d.kind,proposed:d.proposedMinutes,approved:d.approvedMinutes,observation:(d.raw as {observation?:string}).observation,notes:d.notes,calculation:calc,intervals};
  });
  const unusualLunch=days.filter(d=>d.status==="APPROVED").flatMap(d=>{
   const normal=readIntervals(d.intervals).filter(i=>!i.returned);if(normal.length<3||d.lunchAfter===null)return [];
   const chosen=normal[d.lunchAfter];if(!chosen)return [];
   if(chosen.end>="10:30"&&chosen.end<="14:30")return [];
   const alternatives=normal.slice(0,-1).map((i,n)=>({after:n,end:i.end,next:normal[n+1].start})).filter(g=>g.end>="10:30"&&g.end<="14:30");if(!alternatives.length)return [];
   return [{name:users.find(p=>p.id===d.userId)!.name,day:d.day,approved:d.approvedMinutes,selectedAfter:d.lunchAfter,intervals:normal,alternatives}];
  });
  const people=users.map(p=>({name:p.name,code:p.attendanceCode,department:p.department?.name,pending:pending.filter(d=>d.code===p.attendanceCode).length,opening:p.timeBankProfile?.openingMinutes??null,openingThrough:p.timeBankProfile?.openingThrough??null,balanceThroughNovember:bankBalance(p.timeBankProfile,movements.filter(m=>m.userId===p.id&&m.day<="2026-11-30")).available,postNovemberMovements:movements.filter(m=>m.userId===p.id&&m.day>"2026-11-30").length}));
  const groups=(rows:typeof pending)=>Object.fromEntries([...new Set(rows.map(d=>d.category))].map(k=>[k,rows.filter(d=>d.category===k).length]));
  const result={at:new Date().toISOString(),summary:{trackedPeople:users.length,productionPeople:people.filter(p=>p.department==="Produção").length,totalPending:pending.length,productionPending:pending.filter(d=>d.department==="Produção").length,productionCategories:groups(pending.filter(d=>d.department==="Produção")),allCategories:groups(pending),missingOpenings:people.filter(p=>p.opening===null).map(p=>p.name),unusualApprovedLunches:unusualLunch.length},people,pending,unusualLunch};
  writeFileSync(`${out}/closure-status.json`,JSON.stringify(result,null,2));
  console.log(JSON.stringify({summary:result.summary,people:people.map(({name,department,pending})=>({name,department,pending})),unusualLunch},null,2));
 }finally{await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
