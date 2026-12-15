import {loadEnvConfig} from "@next/env";
import {writeFileSync,readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {getPrisma} from "@/lib/prisma";
import {bankManageScope,reviewBankDay,approveBankDays} from "@/lib/time-bank-service";
import {assessBankDay,readIntervals,readWorkSchedules,workScheduleForDate,bankBalance} from "@/lib/time-bank";
loadEnvConfig(process.cwd());
const out="outputs/itime-audit-20261214",batch="review-confirmable-reopened-20261215";
async function main(){const db=getPrisma();try{
 const actor=await db.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true,productionCoordinator:false},select:{id:true,name:true,role:true,productionCoordinator:true}});
 const events=await db.timeBankEvent.findMany({where:{action:"Dia reaberto para validar regra de entrada",reason:{contains:"reopen-entry-exclusions-20261215"}},select:{dayId:true}});
 const rows=await db.attendanceDay.findMany({where:{OR:[{id:{in:events.flatMap(e=>e.dayId?[e.dayId]:[])}},{user:{attendanceCode:"1016"},day:"2026-05-19"}],user:bankManageScope(actor)},include:{user:{select:{name:true,attendanceCode:true,timeBankProfile:true}}},orderBy:[{userId:"asc"},{day:"asc"}]});
 const plans=rows.filter(r=>r.status!=="APPROVED"||(r.user.attendanceCode==="1016"&&r.day==="2026-05-19"&&!r.scheduleStart)).map(row=>{
  const intervals=readIntervals(row.intervals),ordinary=![0,6].includes(new Date(row.day+"T12:00:00Z").getUTCDay())&&!["REST","HOLIDAY"].includes(row.kind);
  const habitual=workScheduleForDate(readWorkSchedules(row.user.timeBankProfile?.workSchedules),row.day);
  // The administrator already confirmed 08:30-17:00 on May 5-12; May 4 retains its explicit different shift.
  const nilzaGap=row.user.attendanceCode==="1016"&&row.day>="2026-05-05"&&row.day<"2026-05-20";
  const start=row.scheduleStart??habitual?.start??(nilzaGap?"08:30":null),end=row.scheduleEnd??habitual?.end??(nilzaGap?"17:00":null);
  const assessment=assessBankDay({...row,intervals,scheduleStart:start,scheduleEnd:end});
  const unexplainedRest=row.kind==="REST"&&!intervals.length&&![0,6].includes(new Date(row.day+"T12:00:00Z").getUTCDay())&&!row.notes.includes("Folga");
  const reason=unexplainedRest?"Dia útil sem picagens nem indicação de folga":ordinary&&(!start||!end)?"Falta horário confirmado ou picagens de origem": "error" in assessment.calculation?assessment.calculation.error:assessment.calculation.reviewReason??null;
  return {row,start,end,amount:assessment.proposedMinutes,skip:reason,override:row.scheduleOverride||(!habitual&&nilzaGap)};
 });
 const summary=plans.map(p=>({id:p.row.id,name:p.row.user.name,day:p.row.day,previous:p.row.approvedMinutes,next:p.amount,schedule:[p.start,p.end],skip:p.skip}));
 if(!process.argv.includes("--apply")){
  const moves=await db.timeBankMovement.findMany({where:{userId:{in:[...new Set(rows.map(r=>r.userId))]}}});
  writeFileSync(`${out}/${batch}-baseline.json`,JSON.stringify({at:new Date(),rows,moves,summary},null,2));
  console.log(JSON.stringify({confirmable:summary.filter(p=>!p.skip),remainingCount:summary.filter(p=>p.skip).length},null,2));return;
 }
 const baseline=JSON.parse(readFileSync(`${out}/${batch}-baseline.json`,"utf8"));
 const results=[];
 for(const p of plans.filter(p=>!p.skip)){
  const expected=baseline.rows.find((r:{id:string})=>r.id===p.row.id);assert(expected);assert.equal(expected.revision,p.row.revision,"Alterado desde a revisão; preservar alteração do utilizador");
  const why=`${batch}; Pedido expresso para rever e aprovar pelas regras combinadas. Preservadas picagens e correções manuais. ${p.override&&!p.row.scheduleOverride?"Horário 08:30-17:00 confirmado pelos dias adjacentes já corrigidos pelo administrador.":"Horário e pausas existentes preservados."}`;
  await reviewBankDay(actor,p.row.id,p.row.revision,{intervals:readIntervals(p.row.intervals),kind:p.row.kind,morningOnly:p.row.morningOnly,justifiedMinutes:p.row.justifiedMinutes,lunchMinutes:p.row.lunchMinutes,lunchAfter:p.row.lunchAfter,notes:p.row.notes,reason:why,scheduleOverride:p.override,scheduleStart:p.start??undefined,scheduleEnd:p.end??undefined});
  let saved=await db.attendanceDay.findUniqueOrThrow({where:{id:p.row.id}});
  assert.equal(saved.proposedMinutes,p.amount);
  if(saved.status!=="APPROVED"){assert.equal(saved.status,"READY");await approveBankDays(actor,[{id:saved.id,revision:saved.revision}]);saved=await db.attendanceDay.findUniqueOrThrow({where:{id:saved.id}});}
  assert.equal(saved.status,"APPROVED");assert.equal(saved.approvedMinutes,p.amount);
  for(const key of ["raw","rawHash","intervals","morningOnly","justifiedMinutes","lunchMinutes","lunchAfter","sourceName","importId","notes"] as const)assert.deepEqual(saved[key],p.row[key]);
  const moves=await db.timeBankMovement.findMany({where:{dayId:saved.id,kind:"DAY"}});assert.equal(moves.reduce((n,m)=>n+m.minutes,0),saved.approvedMinutes);
  results.push({name:p.row.user.name,day:saved.day,before:p.row.approvedMinutes,after:saved.approvedMinutes,difference:saved.approvedMinutes-p.row.approvedMinutes});
 }
 const profiles=await db.timeBankProfile.findMany({where:{userId:{in:[...new Set(rows.map(r=>r.userId))]}}});
 for(const r of rows)assert.deepEqual(profiles.find(p=>p.userId===r.userId)??null,r.user.timeBankProfile);
 const moves=await db.timeBankMovement.findMany({where:{userId:{in:[...new Set(rows.map(r=>r.userId))]}}});
 for(const old of baseline.moves)assert.deepEqual(JSON.parse(JSON.stringify(moves.find(m=>m.id===old.id))),old,"Movimento anterior alterado");
 const balances=profiles.map(profile=>({userId:profile.userId,before:bankBalance(profile,baseline.moves.filter((m:{userId:string})=>m.userId===profile.userId)),after:bankBalance(profile,moves.filter(m=>m.userId===profile.userId))}));
 const report={at:new Date(),approved:results,remaining:summary.filter(p=>p.skip),balances,preservedOldMovements:true,preservedProfiles:true};
 writeFileSync(`${out}/${batch}-result.json`,JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
}finally{await db.$disconnect();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
