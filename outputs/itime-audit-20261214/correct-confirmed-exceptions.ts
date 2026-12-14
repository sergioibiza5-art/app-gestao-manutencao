import { loadEnvConfig } from "@next/env";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/prisma";
import { bankManageScope } from "@/lib/time-bank-service";
import { calculateBankDay, readIntervals, bankBalance, bankTime } from "@/lib/time-bank";

loadEnvConfig(process.cwd());
const out="outputs/itime-audit-20261214",batch="confirmed-ezequiel-mafalda-20261214-v1";
const json=(v:unknown)=>JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue;
const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const requestId=(key:string)=>{const h=hash(`${batch}:${key}`).slice(0,32);return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;};
const why={early:"Confirmação expressa do administrador: Ezequiel 22/01/2026, 06:47-07:03 é extra separado integral de 16 minutos; 08:14-12:05 e 12:51-17:11 são trabalho normal. Almoço de janeiro 60 minutos, pausa real 46 minutos. Originais preservados.",
 evening:"Confirmação expressa do administrador: Mafalda 06/05/2026, acrescentar 19:00-19:20 como extra EO não registado no ponto. Horário indicativo fornecido pelo administrador, não uma picagem importada. Originais preservados.",
 absence:"Confirmação expressa do administrador: Mafalda 13/04/2026 faltou de manhã, descontar exatamente 4 horas como compensação parcial. Ajuste de -04:00 separado do cálculo automático do dia, sem alterar picagens, pagamentos ou duplicar débitos."};
async function main(){
 const db=getPrisma();
 try{
  const apply=process.argv.includes("--apply");
  const result=await db.$transaction(async tx=>{
   if(!apply)await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
   await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('department-configuration'))`;
   const actor=await tx.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true,productionCoordinator:false},select:{id:true,name:true,role:true,productionCoordinator:true}});
   const people=await tx.user.findMany({where:{attendanceCode:{in:["67","50"]},...bankManageScope(actor)},select:{id:true,name:true,attendanceCode:true,timeBankProfile:true},orderBy:{id:"asc"}});assert.equal(people.length,2);
   for(const p of people)await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('time-bank-person'),hashtext(${p.id}))`;
   const ids=people.map(p=>p.id),ezequiel=people.find(p=>p.attendanceCode==="67")!,mafalda=people.find(p=>p.attendanceCode==="50")!;
   const days=await tx.attendanceDay.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
   const movements=await tx.timeBankMovement.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
   const marker=await tx.timeBankEvent.findFirst({where:{userId:mafalda.id,action:"Três exceções confirmadas corrigidas",reason:batch}});
   if(marker)return {mode:"already-applied",result:marker.after};
   const early=days.find(d=>d.userId===ezequiel.id&&d.day==="2026-01-22")!;
   const evening=days.find(d=>d.userId===mafalda.id&&d.day==="2026-05-06")!;
   const absence=days.find(d=>d.userId===mafalda.id&&d.day==="2026-04-13")!;
   assert(early&&evening&&absence);
   const earlyIntervals=readIntervals(early.intervals);
   assert.deepEqual(earlyIntervals.map(i=>[i.start,i.end]),[["06:47","07:03"],["08:14","12:05"],["12:51","17:11"]]);
   earlyIntervals[0].returned=true;earlyIntervals[1].returned=false;earlyIntervals[2].returned=false;
   const eveningIntervals=readIntervals(evening.intervals);
   assert(!eveningIntervals.some(i=>i.start<"19:20"&&i.end>"19:00"),"Período indicado sobrepõe-se a trabalho já registado");
   eveningIntervals.push({start:"19:00",end:"19:20",returned:true});eveningIntervals.sort((a,b)=>a.start.localeCompare(b.start));
   const earlyCalc=calculateBankDay({...early,intervals:earlyIntervals,lunchAfter:0});
   const eveningCalc=calculateBankDay({...evening,intervals:eveningIntervals});
   assert.equal(earlyCalc.credit,16);assert.equal(earlyCalc.debit,3);assert.equal(earlyCalc.delta,13);
   assert.equal(eveningCalc.delta-evening.approvedMinutes,20);
   assert.equal(absence.approvedMinutes,0);
   assert(!movements.some(m=>m.userId===mafalda.id&&m.day==="2026-04-13"&&m.kind==="ADJUSTMENT"),"Já existe ajuste nesse dia; conferir antes de descontar");
   const snapshot={people,days,movements};
   const summary={early:{day:early.day,before:early.approvedMinutes,credit:earlyCalc.credit,debit:earlyCalc.debit,after:earlyCalc.delta,difference:earlyCalc.delta-early.approvedMinutes},evening:{day:evening.day,before:evening.approvedMinutes,after:eveningCalc.delta,difference:eveningCalc.delta-evening.approvedMinutes},absence:{day:absence.day,adjustment:-240},beforeHash:hash(snapshot)};
   if(!apply){writeFileSync(`${out}/confirmed-exceptions-preview.json`,JSON.stringify({batch,at:new Date(),summary,snapshot},null,2));return {mode:"preview",...summary};}
   assert(process.argv.includes("--three-explicit-user-corrections"));
   const preview=JSON.parse(readFileSync(`${out}/confirmed-exceptions-preview.json`,"utf8")) as {summary:{beforeHash:string}};assert.equal(hash(snapshot),preview.summary.beforeHash,"Dados mudaram desde a conferência");
   if(!existsSync(`${out}/confirmed-exceptions-baseline.json`))writeFileSync(`${out}/confirmed-exceptions-baseline.json`,JSON.stringify({batch,at:new Date(),summary,snapshot},null,2));
   const now=new Date();
   for(const plan of [{old:early,intervals:earlyIntervals,lunchAfter:0,calc:earlyCalc,reason:why.early},{old:evening,intervals:eveningIntervals,lunchAfter:evening.lunchAfter,calc:eveningCalc,reason:why.evening}]){
    assert(!people.find(p=>p.id===plan.old.userId)!.timeBankProfile?.openingThrough||plan.old.day>people.find(p=>p.id===plan.old.userId)!.timeBankProfile!.openingThrough!);
    const saved=await tx.attendanceDay.update({where:{id:plan.old.id,revision:plan.old.revision},data:{intervals:json(plan.intervals),lunchAfter:plan.lunchAfter,calculation:json(plan.calc),proposedMinutes:plan.calc.delta,approvedMinutes:plan.calc.delta,status:"APPROVED",approvedAt:now,approvedById:actor.id,approvedByName:actor.name,notes:[plan.old.notes,plan.reason].filter(Boolean).join("\n"),revision:{increment:1}}});
    const diff=plan.calc.delta-plan.old.approvedMinutes;
    if(diff)await tx.timeBankMovement.create({data:{requestId:requestId(plan.old.id),userId:plan.old.userId,dayId:plan.old.id,day:plan.old.day,minutes:diff,kind:"DAY",reason:plan.reason,actorId:actor.id,actorName:actor.name}});
    await tx.timeBankEvent.create({data:{userId:plan.old.userId,dayId:plan.old.id,action:"Exceção de horas confirmada e retificada",reason:plan.reason,actorId:actor.id,actorName:actor.name,before:json(plan.old),after:json(saved)}});
   }
   const absenceSaved=await tx.attendanceDay.update({where:{id:absence.id,revision:absence.revision},data:{notes:[absence.notes,why.absence].filter(Boolean).join("\n"),revision:{increment:1}}});
   await tx.timeBankMovement.create({data:{requestId:requestId("partial-compensation-2026-04-13"),userId:mafalda.id,day:"2026-04-13",minutes:-240,kind:"ADJUSTMENT",reason:why.absence,actorId:actor.id,actorName:actor.name}});
   await tx.timeBankEvent.create({data:{userId:mafalda.id,dayId:absence.id,action:"Compensação parcial de quatro horas confirmada",reason:why.absence,actorId:actor.id,actorName:actor.name,before:json(absence),after:json(absenceSaved)}});
   const afterDays=await tx.attendanceDay.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}}),afterMoves=await tx.timeBankMovement.findMany({where:{userId:{in:ids}},orderBy:{id:"asc"}});
   for(const old of days){const current=afterDays.find(d=>d.id===old.id)!;assert(current);assert.deepEqual(current.raw,old.raw);assert.equal(current.rawHash,old.rawHash);if(![early.id,evening.id,absence.id].includes(old.id))assert.deepEqual(current,old);assert.equal(afterMoves.filter(m=>m.dayId===old.id&&m.kind==="DAY").reduce((n,m)=>n+m.minutes,0),current.approvedMinutes);}
   for(const m of movements)assert.deepEqual(afterMoves.find(x=>x.id===m.id),m);
   assert.equal(afterMoves.length,movements.length+3);
   const profiles=await tx.timeBankProfile.findMany({where:{userId:{in:ids}}});for(const p of people)assert.deepEqual(profiles.find(s=>s.userId===p.id),p.timeBankProfile);
   const balances=people.map(p=>({name:p.name,before:bankBalance(p.timeBankProfile,movements.filter(m=>m.userId===p.id)).available,after:bankBalance(p.timeBankProfile,afterMoves.filter(m=>m.userId===p.id)).available}));
   for(const b of balances){assert(b.before!==null&&b.after!==null);assert.equal(b.after-b.before,b.name===ezequiel.name?-14:-220);}
   const saved={mode:"applied",at:now.toISOString(),...summary,paymentsPreserved:movements.filter(m=>m.kind==="PAYMENT").length,balances:balances.map(b=>({...b,afterText:bankTime(b.after!)}))};
   await tx.timeBankEvent.create({data:{userId:mafalda.id,action:"Três exceções confirmadas corrigidas",reason:batch,actorId:actor.id,actorName:actor.name,before:json({previewHash:summary.beforeHash}),after:json(saved)}});
   return saved;
  },{timeout:60000});
  if(result.mode==="applied")writeFileSync(`${out}/confirmed-exceptions-applied.json`,JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
 }finally{await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
