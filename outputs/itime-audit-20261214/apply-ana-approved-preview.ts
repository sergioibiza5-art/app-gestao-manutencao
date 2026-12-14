import { loadEnvConfig } from "@next/env";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { getPrisma } from "@/lib/prisma";
import { bankManageScope } from "@/lib/time-bank-service";
import { assessBankDay, readIntervals, readWorkSchedules, workScheduleForDate, bankBalance, bankTime } from "@/lib/time-bank";

loadEnvConfig(process.cwd());
const directory="outputs/itime-audit-20261214";
const preview=JSON.parse(readFileSync(`${directory}/ana-confirmed-history-preview.json`,"utf8")) as {
  userId:string; name:string; profileRevision:number; approvedDays:number; current:number; proposed:number; difference:number; snapshotHash:string;
  schedules:{from:string;start:string;end:string}[];
  changes:{id:string;day:string;revision:number;before:number;after:number;difference:number}[];
};
const json=(v:unknown)=>JSON.parse(JSON.stringify(v));
const digest=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const requestId=(id:string)=>{const h=digest(`ana-approved-schedule:${preview.snapshotHash}:${id}`).slice(0,32);return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;};
const apply=process.argv.includes("--apply");
async function main(){
  assert.equal(preview.name,"Ana Maria Sousa");assert.equal(preview.current,1114);assert.equal(preview.proposed,740);assert.equal(preview.difference,-374);
  assert.equal(preview.changes.length,62);assert.equal(new Set(preview.changes.map(c=>c.id)).size,62);assert.equal(preview.changes.reduce((n,c)=>n+c.difference,0),-374);
  if(apply)assert(process.argv.includes("--confirmed-62-days-minus-374-minutes"),"Falta a confirmação explícita da diferença apresentada");
  const db=getPrisma();
  try{
    const result=await db.$transaction(async tx=>{
      if(!apply)await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('department-configuration'))`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('time-bank-person'),hashtext(${preview.userId}))`;
      const actor=await tx.user.findFirstOrThrow({where:{id:"cmq0q7etd0000usv3c8qps25y",role:"ADMIN",active:true,productionCoordinator:false},select:{id:true,name:true,role:true,productionCoordinator:true}});
      const person=await tx.user.findFirstOrThrow({where:{id:preview.userId,attendanceCode:"1001",...bankManageScope(actor)},select:{id:true,name:true}});assert.equal(person.name,preview.name);
      const profile=await tx.timeBankProfile.findUniqueOrThrow({where:{userId:person.id}});
      const approved=await tx.attendanceDay.findMany({where:{userId:person.id,status:"APPROVED",day:{gte:"2026-01-01",lte:"2026-11-30"}},orderBy:{day:"asc"}});
      const movements=await tx.timeBankMovement.findMany({where:{userId:person.id},orderBy:{id:"asc"}});
      const ids=preview.changes.map(c=>requestId(c.id));
      const repeated=movements.filter(m=>m.requestId && ids.includes(m.requestId));
      if(repeated.length){
        assert.equal(repeated.length,62,"Execução parcial inesperada: não repetir movimentos");
        for(const c of preview.changes){const m=repeated.find(m=>m.requestId===requestId(c.id))!;assert.equal(m.dayId,c.id);assert.equal(m.minutes,c.difference);assert.equal(m.kind,"DAY");assert.equal(m.actorId,actor.id);const row=approved.find(d=>d.id===c.id)!;assert(row);assert.equal(row.approvedMinutes,c.after);}
        return {mode:"already-applied",days:62,difference:-374,available:bankBalance(profile,movements).available};
      }
      assert.equal(profile.revision,preview.profileRevision,"O perfil mudou depois da pré-visualização");
      assert.equal(digest({profile,approved,movements}),preview.snapshotHash,"Os dados mudaram depois da pré-visualização. Não aplicar sem nova comparação");
      assert.deepEqual(readWorkSchedules(profile.workSchedules),preview.schedules);
      assert.equal(approved.length,preview.approvedDays);assert.equal(bankBalance(profile,movements).available,preview.current);
      const allBefore=await tx.attendanceDay.findMany({where:{userId:person.id},orderBy:{id:"asc"}});
      const plan=preview.changes.map(c=>{
        const row=approved.find(d=>d.id===c.id);assert(row);assert.equal(row.revision,c.revision);assert.equal(row.day,c.day);assert.equal(row.approvedMinutes,c.before);assert(!row.scheduleOverride);
        const schedule=workScheduleForDate(readWorkSchedules(profile.workSchedules),row.day);assert(schedule);
        if(row.day<="2026-01-31")assert.equal(row.lunchMinutes,60);
        const assessment=assessBankDay({...row,intervals:readIntervals(row.intervals),scheduleStart:schedule.start,scheduleEnd:schedule.end});
        assert(!("error" in assessment.calculation));assert(!assessment.calculation.reviewReason);assert.equal(assessment.proposedMinutes,c.after);assert.equal(c.after-c.before,c.difference);
        assert(!profile.openingThrough || row.day>profile.openingThrough,"O dia já está incluído no saldo anterior");
        assert.equal(movements.filter(m=>m.dayId===row.id && m.kind==="DAY").reduce((n,m)=>n+m.minutes,0),c.before);
        return {row,schedule,assessment,c};
      });
      if(!apply)return {mode:"checked-no-changes",days:plan.length,difference:preview.difference,before:preview.current,proposed:preview.proposed};
      const now=new Date(),reason=`Retificação dos horários históricos da Ana Maria, confirmada expressamente pelo responsável: 62 dias, diferença total -6h14; saldo 18h34 para 12h20. Janeiro 08:30-17:30; fevereiro-maio 09:00-17:30; junho-novembro 08:30-17:00. Picagens, almoço, pagamentos e saldo anterior preservados. Pré-visualização ${preview.snapshotHash}.`;
      const saved=[];
      for(const {row,schedule,assessment,c} of plan){
        const updated=await tx.attendanceDay.update({where:{id:row.id,revision:c.revision},data:{scheduleStart:schedule.start,scheduleEnd:schedule.end,calculation:json(assessment.calculation),proposedMinutes:c.after,approvedMinutes:c.after,status:"APPROVED",approvedAt:now,approvedById:actor.id,approvedByName:actor.name,revision:{increment:1}}});
        saved.push({before:row,after:updated});
      }
      await tx.timeBankMovement.createMany({data:plan.map(({row,c})=>({requestId:requestId(row.id),userId:person.id,dayId:row.id,day:row.day,minutes:c.difference,kind:"DAY",reason,actorId:actor.id,actorName:actor.name}))});
      await tx.timeBankEvent.createMany({data:saved.map(s=>({userId:person.id,dayId:s.after.id,action:"Dia aprovado retificado por horário confirmado",reason,actorId:actor.id,actorName:actor.name,before:json(s.before),after:json(s.after)}))});
      const afterDays=await tx.attendanceDay.findMany({where:{userId:person.id},orderBy:{id:"asc"}});
      const afterMovements=await tx.timeBankMovement.findMany({where:{userId:person.id},orderBy:{id:"asc"}});
      const afterProfile=await tx.timeBankProfile.findUniqueOrThrow({where:{userId:person.id}});assert.deepEqual(afterProfile,profile);
      for(const old of movements)assert.deepEqual(afterMovements.find(m=>m.id===old.id),old,"Um movimento anterior foi alterado");
      assert.equal(afterMovements.length,movements.length+62);
      for(const old of allBefore){
        const current=afterDays.find(d=>d.id===old.id)!;assert(current);const changed=preview.changes.find(c=>c.id===old.id);
        if(!changed)assert.deepEqual(current,old,"Um dia fora da seleção foi alterado");
        else{assert.deepEqual(current.raw,old.raw);assert.deepEqual(current.intervals,old.intervals);assert.equal(current.notes,old.notes);assert.equal(current.lunchMinutes,old.lunchMinutes);assert.equal(current.lunchAfter,old.lunchAfter);assert.equal(current.kind,old.kind);assert.equal(current.morningOnly,old.morningOnly);assert.equal(current.justifiedMinutes,old.justifiedMinutes);assert.equal(current.rawHash,old.rawHash);assert.equal(current.approvedMinutes,changed.after);assert.equal(afterMovements.filter(m=>m.dayId===old.id&&m.kind==="DAY").reduce((n,m)=>n+m.minutes,0),changed.after);}
      }
      const balance=bankBalance(profile,afterMovements);assert.equal(balance.available,preview.proposed);
      return {mode:"applied",days:62,difference:-374,before:preview.current,available:balance.available,dayAdjustments:62,protectedPayments:movements.filter(m=>m.kind==="PAYMENT").length,unchangedDays:allBefore.length-62,actor:actor.name,at:now.toISOString(),snapshotHash:preview.snapshotHash};
    },{timeout:60000});
    if(result.mode==="applied")writeFileSync(`${directory}/ana-approved-recalculation-applied.json`,JSON.stringify(result,null,2));
    console.log(JSON.stringify({...result,availableText:"available" in result && result.available!=null?bankTime(result.available):undefined},null,2));
  }finally{await db.$disconnect();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
